import { getActiveNetworkConfig, getSorobanServer, getStellarServer } from './client.js';

export interface ConnectionTestResult {
  connected: boolean;
  network: string;
  horizonUrl: string;
  latencyMs: number;
  ledgerSequence?: number;
  error?: string;
}

export interface SorobanConnectionTestResult {
  configured: boolean;
  connected: boolean;
  network: string;
  rpcUrl: string;
  latencyMs: number;
  latestLedger?: number;
  error?: string;
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return 'Connection failed';
}

function parseLedgerSequence(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * Performs a basic connectivity check against the configured Horizon
 * server by fetching fee stats. Returns network info and latency on
 * success, or an error description on failure.
 */
export async function testConnection(): Promise<ConnectionTestResult> {
  const config = getActiveNetworkConfig();
  const server = getStellarServer();
  const start = performance.now();

  try {
    const feeStats = await server.feeStats();
    const latencyMs = Math.max(0, Math.round(performance.now() - start));
    const ledgerSequence = parseLedgerSequence(feeStats.last_ledger);

    return {
      connected: true,
      network: config.network,
      horizonUrl: config.horizonUrl,
      latencyMs,
      ...(ledgerSequence !== undefined ? { ledgerSequence } : {}),
    };
  } catch (err) {
    return {
      connected: false,
      network: config.network,
      horizonUrl: config.horizonUrl,
      latencyMs: Math.max(0, Math.round(performance.now() - start)),
      error: formatError(err),
    };
  }
}

/**
 * Performs a basic connectivity check against the configured Soroban RPC
 * server via its `getHealth()` method. Returns `configured: false` (rather
 * than attempting a request) when no Soroban RPC URL is resolved for the
 * active network — e.g. mainnet without `STELLAR_SOROBAN_RPC_URL` set.
 */
export async function testSorobanConnection(): Promise<SorobanConnectionTestResult> {
  const config = getActiveNetworkConfig();
  const rpcUrl = config.sorobanRpcUrl ?? '';
  const server = getSorobanServer();

  if (!server || !rpcUrl) {
    return {
      configured: false,
      connected: false,
      network: config.network,
      rpcUrl: '',
      latencyMs: 0,
    };
  }

  const start = performance.now();
  try {
    const health = await server.getHealth();
    const latencyMs = Math.max(0, Math.round(performance.now() - start));
    const healthy = health.status === 'healthy';
    const rawLatestLedger =
      typeof health === 'object' && health !== null && 'latestLedger' in health
        ? (health as { latestLedger?: unknown }).latestLedger
        : undefined;
    const latestLedger = parseLedgerSequence(rawLatestLedger);

    return {
      configured: true,
      connected: healthy,
      network: config.network,
      rpcUrl,
      latencyMs,
      ...(latestLedger !== undefined ? { latestLedger } : {}),
      ...(!healthy ? { error: `RPC health status: ${String(health.status)}` } : {}),
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      network: config.network,
      rpcUrl,
      latencyMs: Math.max(0, Math.round(performance.now() - start)),
      error: formatError(err),
    };
  }
}