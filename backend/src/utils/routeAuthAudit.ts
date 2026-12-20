import fs from 'fs';
import path from 'path';
import type { Application, NextFunction, Request, RequestHandler, Response, Router } from 'express';
import ts from 'typescript';

export const PUBLIC_ROUTE_SYMBOL = Symbol.for('payd.route.public');

export interface PublicRouteHandler extends RequestHandler {
  [PUBLIC_ROUTE_SYMBOL]?: { reason: string };
}

/**
 * Explicit runtime marker middleware declaring a route intentionally public
 * (e.g. health probes, login, OAuth callbacks, OpenAPI spec).
 */
export function publicRoute(reason = 'Explicitly marked public'): PublicRouteHandler {
  const middleware: PublicRouteHandler = (_req: Request, _res: Response, next: NextFunction) => {
    next();
  };
  middleware[PUBLIC_ROUTE_SYMBOL] = { reason };
  return middleware;
}

export const DEFAULT_AUTH_MIDDLEWARE_NAMES: ReadonlySet<string> = new Set([
  'authenticateJWT',
  'authenticate',
  'requireAuth',
  'authenticateApiKey',
  'verifyApiKey',
  'exportDownloadAuth',
  'requireRole',
  'authorizeRoles',
  'verifySendGridWebhook',
  'verifyResendWebhook',
  'verifyWebhookSignature',
  'webhookSignatureMiddleware',
]);

export interface ExpressRouteAuditEntry {
  method: string;
  path: string;
  handlers: string[];
  protectedByAuth: boolean;
  markedPublic: boolean;
  publicReason?: string;
}

export interface ExpressRouteAuditReport {
  totalRoutes: number;
  authenticatedRoutes: number;
  publicRoutes: number;
  violations: ExpressRouteAuditEntry[];
  routes: ExpressRouteAuditEntry[];
}

export interface AuditExpressOptions {
  authMiddlewareNames?: Iterable<string>;
  /** Optional set of `METHOD /path` strings explicitly permitted as public (e.g. from `@public` annotations). */
  allowedPublicRoutes?: ReadonlySet<string>;
}

interface ExpressLayer {
  name?: string;
  handle?: any;
  slash?: boolean;
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
    stack: Array<{ name?: string; handle?: any }>;
  };
  path?: string;
  regexp?: RegExp & { fast_slash?: boolean };
}

function joinPaths(base: string, segment: string): string {
  const normalizedBase = base === '/' ? '' : base.replace(/\/+$/, '');
  const normalizedSeg = segment.startsWith('/') ? segment : `/${segment}`;
  const combined = `${normalizedBase}${normalizedSeg}`.replace(/\/+/g, '/');
  return combined.length > 1 ? combined.replace(/\/+$/, '') : combined || '/';
}

function extractMountPrefix(layer: ExpressLayer): string {
  if (typeof layer.path === 'string' && layer.path.length > 0) {
    return layer.path;
  }
  if (!layer.regexp || layer.regexp.fast_slash) {
    return '';
  }
  const src = layer.regexp.source;
  const cleaned = src
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\(\?=\\\/\|\$\)$/, '')
    .replace(/\$$/, '')
    .replace(/\\\//g, '/');
  return cleaned.startsWith('/') ? cleaned : cleaned ? `/${cleaned}` : '';
}

function isAuthHandler(fn: any, name: string | undefined, authNames: Set<string>): boolean {
  const fnName = fn?.name || name || '';
  if (authNames.has(fnName)) return true;
  if (/^authenticate/i.test(fnName) || /^requireAuth/i.test(fnName)) return true;
  if (fnName === 'authenticate' || fnName.includes('passport')) return true;
  return false;
}

function getPublicMarker(fn: any): { reason: string } | null {
  if (fn && typeof fn === 'function' && fn[PUBLIC_ROUTE_SYMBOL]) {
    return fn[PUBLIC_ROUTE_SYMBOL] as { reason: string };
  }
  return null;
}

function getStack(appOrRouter: Application | Router | any): ExpressLayer[] {
  if (!appOrRouter) return [];
  if (Array.isArray(appOrRouter.stack)) return appOrRouter.stack;
  if (Array.isArray(appOrRouter.router?.stack)) return appOrRouter.router.stack;
  if (Array.isArray(appOrRouter._router?.stack)) return appOrRouter._router.stack;
  return [];
}

/**
 * Recursively walk an Express 4 or Express 5 Application/Router stack and flag
 * every registered route that lacks both auth middleware and an explicit public marker.
 */
export function auditExpressApp(
  appOrRouter: Application | Router,
  options: AuditExpressOptions = {}
): ExpressRouteAuditReport {
  const authNames = new Set<string>(
    options.authMiddlewareNames ?? DEFAULT_AUTH_MIDDLEWARE_NAMES
  );
  const allowedPublic = options.allowedPublicRoutes ?? new Set<string>();
  const routes: ExpressRouteAuditEntry[] = [];

  function walk(
    stack: ExpressLayer[],
    prefix: string,
    inheritedAuth: boolean,
    inheritedPublicReason: string | undefined
  ): void {
    let currentAuth = inheritedAuth;
    let currentPublicReason = inheritedPublicReason;

    for (const layer of stack) {
      if (layer.route) {
        const routePaths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path];
        const routeStack = Array.isArray(layer.route.stack) ? layer.route.stack : [];
        const handlerNames: string[] = [];
        let hasAuth = currentAuth;
        let publicReason = currentPublicReason;

        for (const sub of routeStack) {
          const fn = sub.handle;
          const name = fn?.name || sub.name || '<anonymous>';
          handlerNames.push(name);
          if (isAuthHandler(fn, name, authNames)) {
            hasAuth = true;
          }
          const marker = getPublicMarker(fn);
          if (marker) {
            publicReason = marker.reason;
          }
        }

        const methods = Object.entries(layer.route.methods || {})
          .filter(([, enabled]) => Boolean(enabled))
          .map(([m]) => m.toUpperCase());

        for (const routePath of routePaths) {
          const fullPath = joinPaths(prefix, routePath);
          for (const method of methods) {
            const key = `${method} ${fullPath}`;
            const markedPublic = Boolean(publicReason) || allowedPublic.has(key);
            routes.push({
              method,
              path: fullPath,
              handlers: handlerNames,
              protectedByAuth: hasAuth,
              markedPublic,
              ...(publicReason ? { publicReason } : {}),
            });
          }
        }
        continue;
      }

      // Nested router
      if (layer.handle && Array.isArray(layer.handle.stack)) {
        const mountPrefix = extractMountPrefix(layer);
        const childPrefix = mountPrefix ? joinPaths(prefix, mountPrefix) : prefix;
        walk(layer.handle.stack, childPrefix, currentAuth, currentPublicReason);
        continue;
      }

      // Router-level middleware (`router.use(authenticateJWT)` or `router.use(publicRoute())`)
      if (typeof layer.handle === 'function') {
        const isRootMount =
          layer.slash === true ||
          layer.regexp?.fast_slash === true ||
          layer.path === '/';

        if (isRootMount) {
          if (isAuthHandler(layer.handle, layer.name, authNames)) {
            currentAuth = true;
          }
          const marker = getPublicMarker(layer.handle);
          if (marker) {
            currentPublicReason = marker.reason;
          }
        }
      }
    }
  }

  walk(getStack(appOrRouter), '', false, undefined);

  const violations = routes.filter((r) => !r.protectedByAuth && !r.markedPublic);
  return {
    totalRoutes: routes.length,
    authenticatedRoutes: routes.filter((r) => r.protectedByAuth).length,
    publicRoutes: routes.filter((r) => !r.protectedByAuth && r.markedPublic).length,
    violations,
    routes,
  };
}

// ── Static TypeScript AST Route Auditor ───────────────────────────────────────

export interface StaticRouteFinding {
  id: string; // e.g. "routes/authRoutes.ts:POST /login"
  file: string;
  line: number;
  method: string;
  path: string;
  protectedByAuth: boolean;
  markedPublic: boolean;
  baselined: boolean;
}

export interface StaticRouteAuditReport {
  filesScanned: number;
  totalRoutes: number;
  authenticatedRoutes: number;
  publicRoutes: number;
  baselinedRoutes: number;
  violations: StaticRouteFinding[];
  allFindings: StaticRouteFinding[];
}

export interface AuditRouteFilesOptions {
  authIdentifiers?: Iterable<string>;
  baselineIds?: ReadonlySet<string>;
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'options', 'head']);

function expressionContainsAuth(node: ts.Node, authIds: Set<string>): boolean {
  let found = false;
  function visit(n: ts.Node): void {
    if (found) return;
    if (ts.isIdentifier(n) && authIds.has(n.text)) {
      found = true;
      return;
    }
    if (
      ts.isPropertyAccessExpression(n) &&
      n.name.text === 'authenticate' &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === 'passport'
    ) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
  return found;
}

function expressionContainsPublicMarker(node: ts.Node): boolean {
  let found = false;
  function visit(n: ts.Node): void {
    if (found) return;
    if (ts.isIdentifier(n) && n.text === 'publicRoute') {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
  return found;
}

function hasPublicAnnotation(sourceText: string, statementStart: number): boolean {
  const ranges = ts.getLeadingCommentRanges(sourceText, statementStart) ?? [];
  for (const range of ranges) {
    const comment = sourceText.slice(range.pos, range.end);
    if (/@public\b/i.test(comment)) {
      return true;
    }
  }
  return false;
}

function extractStringLiteral(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return null;
}

function collectRouteSourceFiles(srcDir: string): string[] {
  const files: string[] = [];
  const appFile = path.join(srcDir, 'app.ts');
  if (fs.existsSync(appFile)) {
    files.push(appFile);
  }

  const routesDir = path.join(srcDir, 'routes');
  function walkDir(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        if (entry === '__tests__' || entry === 'node_modules') continue;
        walkDir(full);
      } else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts') && !entry.endsWith('.d.ts')) {
        files.push(full);
      }
    }
  }
  walkDir(routesDir);
  return files.sort();
}

/**
 * Audit `src/app.ts` and every route file under `src/routes/**\/*.ts` using
 * TypeScript's AST parser, checking for auth middleware or explicit `@public` /
 * `publicRoute()` annotations.
 */
export function auditRouteFiles(
  srcDir: string,
  options: AuditRouteFilesOptions = {}
): StaticRouteAuditReport {
  const authIds = new Set<string>(options.authIdentifiers ?? DEFAULT_AUTH_MIDDLEWARE_NAMES);
  const baselineIds = options.baselineIds ?? new Set<string>();
  const files = collectRouteSourceFiles(srcDir);
  const allFindings: StaticRouteFinding[] = [];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf-8');
    const relFile = path.relative(srcDir, filePath).split(path.sep).join('/');
    const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
    const fileMarkedPublic = /@public-router\b/i.test(content.slice(0, 600));

    // Track router-level `router.use(authenticateJWT)` declarations per variable name
    const routerHasGlobalAuth = new Set<string>();
    const routerHasGlobalPublic = new Set<string>();

    for (const stmt of sourceFile.statements) {
      if (!ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression)) {
        continue;
      }

      const call = stmt.expression;
      if (!ts.isPropertyAccessExpression(call.expression)) {
        continue;
      }

      const targetObj = ts.isIdentifier(call.expression.expression)
        ? call.expression.expression.text
        : null;
      const methodName = call.expression.name.text;

      if (!targetObj) continue;

      if (methodName === 'use') {
        const firstArg = call.arguments[0];
        const isUnscopedUse = !firstArg || extractStringLiteral(firstArg) === null;
        if (isUnscopedUse) {
          if (call.arguments.some((arg) => expressionContainsAuth(arg, authIds))) {
            routerHasGlobalAuth.add(targetObj);
          }
          if (
            call.arguments.some((arg) => expressionContainsPublicMarker(arg)) ||
            hasPublicAnnotation(content, stmt.getFullStart())
          ) {
            routerHasGlobalPublic.add(targetObj);
          }
        }
        continue;
      }

      if (!HTTP_METHODS.has(methodName) || call.arguments.length < 2) {
        continue;
      }

      const routePath = extractStringLiteral(call.arguments[0]);
      if (routePath === null) {
        continue;
      }

      const middlewareAndHandlers = call.arguments.slice(1);
      const protectedByAuth =
        routerHasGlobalAuth.has(targetObj) ||
        middlewareAndHandlers.some((arg) => expressionContainsAuth(arg, authIds));

      const markedPublic =
        fileMarkedPublic ||
        routerHasGlobalPublic.has(targetObj) ||
        hasPublicAnnotation(content, stmt.getFullStart()) ||
        middlewareAndHandlers.some((arg) => expressionContainsPublicMarker(arg));

      const { line } = sourceFile.getLineAndCharacterOfPosition(call.getStart(sourceFile));
      const methodUpper = methodName.toUpperCase();
      const id = `${relFile}:${methodUpper} ${routePath}`;
      const baselined = !protectedByAuth && !markedPublic && baselineIds.has(id);

      allFindings.push({
        id,
        file: relFile,
        line: line + 1,
        method: methodUpper,
        path: routePath,
        protectedByAuth,
        markedPublic,
        baselined,
      });
    }
  }

  const violations = allFindings.filter(
    (f) => !f.protectedByAuth && !f.markedPublic && !f.baselined
  );

  return {
    filesScanned: files.length,
    totalRoutes: allFindings.length,
    authenticatedRoutes: allFindings.filter((f) => f.protectedByAuth).length,
    publicRoutes: allFindings.filter((f) => !f.protectedByAuth && f.markedPublic).length,
    baselinedRoutes: allFindings.filter((f) => f.baselined).length,
    violations,
    allFindings,
  };
}
