import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { auditExpressApp, auditRouteFiles } from '../src/utils/routeAuthAudit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, '../src');
const baselinePath = path.join(__dirname, 'route-auth-baseline.json');

interface BaselineFile {
  description: string;
  routes: string[];
}

function loadBaseline(strict: boolean): Set<string> {
  if (strict || !fs.existsSync(baselinePath)) {
    return new Set<string>();
  }
  const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf-8')) as BaselineFile;
  return new Set(parsed.routes ?? []);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const strict = args.has('--strict');
  const jsonOutput = args.has('--json');
  const updateBaseline = args.has('--update-baseline');
  const runRuntime = args.has('--runtime');

  if (updateBaseline) {
    const strictReport = auditRouteFiles(srcDir, { baselineIds: new Set() });
    const legacyIds = Array.from(new Set(strictReport.violations.map((v) => v.id))).sort();
    const payload: BaselineFile = {
      description:
        'Pre-existing legacy routes lacking auth middleware or @public annotation. Do not add new routes here; add authenticateJWT or @public instead.',
      routes: legacyIds,
    };
    fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
    console.log(`Updated ${baselinePath} with ${legacyIds.length} legacy baseline route(s).`);
    process.exit(0);
  }

  const baselineIds = loadBaseline(strict);
  const report = auditRouteFiles(srcDir, { baselineIds });

  let runtimeViolations = 0;
  if (runRuntime) {
    const { default: app } = await import('../src/app.js');
    const runtimeReport = auditExpressApp(app);
    runtimeViolations = runtimeReport.violations.length;
    if (!jsonOutput) {
      console.log(
        `Runtime Express stack: ${runtimeReport.totalRoutes} routes (${runtimeReport.authenticatedRoutes} authenticated, ${runtimeReport.publicRoutes} public, ${runtimeReport.violations.length} violations)`
      );
    }
  }

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `Route Auth Audit: scanned ${report.filesScanned} file(s), ${report.totalRoutes} route(s) ` +
        `(${report.authenticatedRoutes} authenticated, ${report.publicRoutes} @public, ${report.baselinedRoutes} legacy baselined)`
    );

    if (report.violations.length === 0) {
      console.log('PASS: Every route is protected by auth middleware or explicitly annotated @public.');
    } else {
      console.error(
        `\nFAIL: Found ${report.violations.length} unauthenticated route(s) without an explicit @public annotation:\n`
      );
      for (const v of report.violations) {
        console.error(`  - ${v.file}:${v.line}  ${v.method} ${v.path}`);
      }
      console.error(
        '\nFix: add auth middleware (e.g. authenticateJWT) or mark intentionally public endpoints with // @public and publicRoute().'
      );
      console.error('See docs/ROUTE_AUTH_AUDIT.md for details.\n');
    }
  }

  process.exit(report.violations.length > 0 || runtimeViolations > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Route auth audit failed:', err);
  process.exit(1);
});
