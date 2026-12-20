import { Horizon, rpc } from '@stellar/stellar-sdk';
import { getNetworkConfig, NetworkConfig } from './network.js';

let cachedServer: Horizon.Server | null = null;
let cachedConfig: NetworkConfig | null = null;
let cachedSorobanServer: rpc.Server | null = null;

function isSameNetwork(a: NetworkConfig | null, b: NetworkConfig): boolean {
  if (!a) return false;
  return (
    a.horizonUrl === b.horizonUrl &&
    a.sorobanRpcUrl === b.sorobanRpcUrl &&
    a.networkPassphrase === b.networkPassphrase
  );
}

/**
 * Returns the resolved network configuration (network name, passphrase,
 * Horizon URL, and optional Soroban RPC URL) for the active environment.
 */
export function getActiveNetworkConfig(): NetworkConfig {
  const resolved = getNetworkConfig();
  if (!isSameNetwork(cachedConfig, resolved)) {
    // Drop stale client instances if the environment shifted under us.
    cachedServer = null;
    cachedSorobanServer = null;
    cachedConfig = resolved;
  }
  return cachedConfig!;
}

/**
 * Returns a cached Horizon server instance configured for the active
 * Stellar network. The instance is created once per config and reused.
 */
export function getStellarServer(): Horizon.Server {
  const config = getActiveNetworkConfig();
  if (!cachedServer) {
    cachedServer = new Horizon.Server(config.horizonUrl, {
      allowHttp: config.horizonUrl.startsWith('http://'),
    });
  }
  return cachedServer;
}

/**
 * Returns a cached Soroban RPC server instance for the active Stellar
 * network, or `null` if no Soroban RPC URL is configured (e.g. mainnet
 * without `STELLAR_SOROBAN_RPC_URL` set — see network.ts).
 */
export function getSorobanServer(): rpc.Server | null {
  const config = getActiveNetworkConfig();
  if (!config.sorobanRpcUrl) {
    cachedSorobanServer = null;
    return null;
  }
  if (!cachedSorobanServer) {
    cachedSorobanServer = new rpc.Server(config.sorobanRpcUrl, {
      allowHttp: config.sorobanRpcUrl.startsWith('http://'),
    });
  }
  return cachedSorobanServer;
}

/**
 * Clears the cached server and config so the next call re-reads
 * the environment. Useful for tests or explicit runtime network switching.
 */
export function resetClient(): void {
  cachedServer = null;
  cachedConfig = null;
  cachedSorobanServer = null;
}