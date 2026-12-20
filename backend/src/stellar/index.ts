export {
  StellarNetwork,
  getNetworkConfig,
  type NetworkConfig,
} from './network.js';

export {
  getStellarServer,
  getSorobanServer,
  getActiveNetworkConfig,
  resetClient,
} from './client.js';

export {
  SorobanRpcClientWithFailover,
  type SorobanRpcFailoverConfig,
  initializeSorobanRpcWithFailover,
  getSorobanRpcClientWithFailover,
  resetSorobanRpcWithFailover,
} from './sorobanRpcWithFailover.js';

export {
  testConnection,
  type ConnectionTestResult,
  testSorobanConnection,
  type SorobanConnectionTestResult,
} from './connectionTest.js';

import { resetClient } from './client.js';
import { resetSorobanRpcWithFailover } from './sorobanRpcWithFailover.js';

/**
 * Resets all cached Horizon, Soroban RPC, and failover client singletons.
 * Intended for test teardown (`afterEach`) and runtime network switches.
 */
export function resetAllStellarClients(): void {
  resetClient();
  resetSorobanRpcWithFailover();
}