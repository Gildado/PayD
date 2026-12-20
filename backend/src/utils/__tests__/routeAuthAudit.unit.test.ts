import fs from 'fs';
import os from 'os';
import path from 'path';
import express, { NextFunction, Request, Response } from 'express';
import {
  auditExpressApp,
  auditRouteFiles,
  publicRoute,
} from '../routeAuthAudit.js';

function authenticateJWT(_req: Request, _res: Response, next: NextFunction) {
  next();
}

describe('routeAuthAudit (#1994)', () => {
  describe('auditExpressApp (Express router stack walker)', () => {
    it('passes when every route has auth middleware (per-route or router-level) or publicRoute()', () => {
      const app = express();

      app.get('/health', publicRoute('liveness probe'), (_req, res) => res.json({ ok: true }));
      app.post('/auth/login', publicRoute('login'), (_req, res) => res.json({ token: 'x' }));

      const secureRouter = express.Router();
      secureRouter.use(authenticateJWT);
      secureRouter.get('/employees', (_req, res) => res.json([]));
      secureRouter.post('/payroll/run', (_req, res) => res.json({ ok: true }));
      app.use('/api/v1', secureRouter);

      const mixedRouter = express.Router();
      mixedRouter.get('/status', publicRoute('public status'), (_req, res) => res.json({ ok: true }));
      mixedRouter.delete('/secret', authenticateJWT, (_req, res) => res.json({ deleted: true }));
      app.use('/api/v1/mixed', mixedRouter);

      const report = auditExpressApp(app);

      expect(report.totalRoutes).toBe(6);
      expect(report.authenticatedRoutes).toBe(3);
      expect(report.publicRoutes).toBe(3);
      expect(report.violations).toHaveLength(0);
    });

    it('flags a new unannotated route lacking auth middleware on both root app and nested routers', () => {
      const app = express();
      app.get('/health', publicRoute('health'), (_req, res) => res.json({ ok: true }));
      app.get('/accidental-leak', (_req, res) => res.json({ secrets: true }));

      const nested = express.Router();
      nested.post('/unprotected-payout', (_req, res) => res.json({ paid: true }));
      app.use('/api/v1/payouts', nested);

      const report = auditExpressApp(app);

      expect(report.violations).toHaveLength(2);
      expect(report.violations[0]).toMatchObject({ method: 'GET', path: '/accidental-leak' });
      expect(report.violations[1].method).toBe('POST');
      expect(report.violations[1].path).toMatch(/\/unprotected-payout$/);
    });

    it('does not let path-scoped auth middleware mask a sibling unprotected route', () => {
      const app = express();
      app.use('/admin-only', authenticateJWT);
      app.get('/sibling-unprotected', (_req, res) => res.json({ leaked: true }));

      const report = auditExpressApp(app);
      expect(report.violations).toHaveLength(1);
      expect(report.violations[0]).toMatchObject({
        method: 'GET',
        path: '/sibling-unprotected',
      });
    });
  });

  describe('auditRouteFiles (static AST auditor)', () => {
    let tmpDir: string;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'payd-route-audit-'));
      fs.mkdirSync(path.join(tmpDir, 'routes'), { recursive: true });
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('passes for routes with authenticateJWT or @public annotations and fails on an unannotated new route', () => {
      fs.writeFileSync(
        path.join(tmpDir, 'app.ts'),
        `
        import express from 'express';
        const app = express();
        // @public health check
        app.get('/health', (_req, res) => res.json({ ok: true }));
        export default app;
        `,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(tmpDir, 'routes', 'sampleRoutes.ts'),
        `
        import { Router } from 'express';
        const router = Router();
        /** @public login endpoint */
        router.post('/login', (_req, res) => res.json({}));
        router.get('/me', authenticateJWT, (_req, res) => res.json({}));
        router.post('/new-unprotected', (_req, res) => res.json({}));
        export default router;
        `,
        'utf-8'
      );

      const report = auditRouteFiles(tmpDir);

      expect(report.filesScanned).toBe(2);
      expect(report.totalRoutes).toBe(4);
      expect(report.authenticatedRoutes).toBe(1);
      expect(report.publicRoutes).toBe(2);
      expect(report.violations).toHaveLength(1);
      expect(report.violations[0]).toMatchObject({
        file: 'routes/sampleRoutes.ts',
        method: 'POST',
        path: '/new-unprotected',
      });
    });

    it('recognizes router.use(authenticateJWT) as protecting all subsequent routes in a router file', () => {
      fs.writeFileSync(
        path.join(tmpDir, 'routes', 'protectedRoutes.ts'),
        `
        import { Router } from 'express';
        const router = Router();
        router.use(authenticateJWT);
        router.get('/items', (_req, res) => res.json([]));
        router.post('/items', (_req, res) => res.json({}));
        export default router;
        `,
        'utf-8'
      );

      const report = auditRouteFiles(tmpDir);
      expect(report.totalRoutes).toBe(2);
      expect(report.authenticatedRoutes).toBe(2);
      expect(report.violations).toHaveLength(0);
    });

    it('passes against the real PayD backend/src route tree with the committed baseline', () => {
      const backendDir = path.resolve(__dirname, '../../..');
      const srcDir = path.join(backendDir, 'src');
      const baselinePath = path.join(backendDir, 'scripts', 'route-auth-baseline.json');
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf-8')) as { routes: string[] };

      const report = auditRouteFiles(srcDir, { baselineIds: new Set(baseline.routes) });

      expect(report.violations).toHaveLength(0);
      expect(report.publicRoutes).toBeGreaterThanOrEqual(20);
      expect(report.authenticatedRoutes).toBeGreaterThan(50);
    });
  });
});
