# Route Authentication Audit (`audit:routes`)

PayD includes an automated route-auth auditor (`backend/scripts/audit-route-auth.ts` and `backend/src/utils/routeAuthAudit.ts`) to prevent accidentally shipping unauthenticated Express endpoints.

## Running Locally

From `backend/`:

```bash
# Default CI check (fails on any new unauthenticated route lacking @public)
npm run audit:routes

# Strict check (ignores legacy baseline and reports every unannotated route)
npm run audit:routes:strict

# Machine-readable JSON output
npx tsx scripts/audit-route-auth.ts --json

# Also walk the live mounted Express router stack at runtime
npx tsx scripts/audit-route-auth.ts --runtime
```

## How It Works

1. **Express Router Stack Walker (`auditExpressApp`)**:
   - Recursively walks Express 4 (`app._router.stack`) and Express 5 (`app.router.stack`) layers, including nested `express.Router()` mounts.
   - Tracks inherited router-level auth middleware (`router.use(authenticateJWT)`) as well as per-route middleware.
   - Flags any route handler chain that has neither a recognized auth middleware nor an explicit `publicRoute()` marker / `@public` entry.
2. **Static TypeScript AST Auditor (`auditRouteFiles`)**:
   - Parses `backend/src/app.ts` and every `backend/src/routes/**/*.ts` file using TypeScript's AST parser (`ts.createSourceFile`), requiring zero live database or Redis connections in CI.
   - Detects router-level `router.use(...)` auth middleware, per-route auth middleware (`authenticateJWT`, `requireAuth`, `requireRole`, `authorizeRoles`, `exportDownloadAuth`, `passport.authenticate`, `verifySendGridWebhook`, `verifyResendWebhook`), `publicRoute(...)` calls, and leading `// @public` or JSDoc `* @public` comments.

## Marking Intentionally Public Routes

When adding an endpoint that must remain accessible without a JWT (such as health probes, login/register flows, OAuth callbacks, or public discovery documents), explicitly document **why** it is public using both a `@public` comment and the zero-overhead `publicRoute()` marker middleware:

```ts
import { publicRoute } from '../utils/routeAuthAudit.js';

// @public Kubernetes readiness probe
app.get('/readyz', publicRoute('readiness probe'), HealthController.getReadiness);
```

For all protected endpoints, apply `authenticateJWT` (either per-route or via `router.use(authenticateJWT)` at the top of the router file).

## Legacy Baseline & CI Enforcement

- Pre-existing unauthenticated routes are tracked in `backend/scripts/route-auth-baseline.json` so existing branches are not broken while legacy routes are migrated.
- `.github/workflows/route-auth-audit.yml` runs `npm run audit:routes` on every pull request modifying `backend/src/app.ts` or `backend/src/routes/**`.
- **Any new route** added without auth middleware or `@public` fails CI immediately with exit code `1`. Never add new routes to `route-auth-baseline.json`; instead add `authenticateJWT` or `@public`.
