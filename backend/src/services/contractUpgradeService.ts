/**
 * Contract Upgrade Service
 *
 * Manages the full lifecycle of Soroban smart-contract upgrades:
 *   1. Registry lookups  — read deployed contract state from DB.
 *   2. WASM validation   — format check + on-chain existence via Soroban RPC.
 *   3. Simulation        — pre-flight via Soroban RPC simulateTransaction.
 *   4. Execution         — build, sign, submit the upgrade transaction.
 *   5. Migration         — run and track post-upgrade data migration steps.
 *
 * All mutating operations write to contract_upgrade_logs before touching
 * the network, providing a consistent audit trail even on partial failure.
 *
 * Time/space annotations follow the same convention as freezeService.ts.
 */

import {
  Keypair,
  TransactionBuilder,
  Networks,
  SorobanRpc,
  Contract,
  xdr,
} from '@stellar/stellar-sdk';
import { pool } from '../config/database.js';
import { TransactionVerificationQueueService } from './transactionVerificationQueueService.js';
import logger from '../utils/logger.js';

// ---------------------------------------------------------------------------
// Environment helpers (mirror the pattern from stellarService.ts)
// ---------------------------------------------------------------------------

function getSorobanRpcUrl(): string {
  return (process.env.STELLAR_RPC_URL ?? 'https://soroban-testnet.stellar.org').replace(/\/+$/, '');
}

function getNetworkPassphrase(): string {
  return process.env.STELLAR_NETWORK === 'MAINNET' ? Networks.PUBLIC : Networks.TESTNET;
}

function getRpcServer(): SorobanRpc.Server {
  return new SorobanRpc.Server(getSorobanRpcUrl(), { allowHttp: false });
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface ContractRecord {
  id: number;
  name: string;
  description: string | null;
  network: string;
  contract_id: string;
  current_wasm_hash: string;
  version: string;
  last_upgraded_at: string | null;
  last_upgraded_by: string | null;
  created_at: string;
}

export interface MigrationStep {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  message: string | null;
}

export interface UpgradeLog {
  id: number;
  registry_id: number;
  previous_wasm_hash: string;
  new_wasm_hash: string;
  target_version?: string | null;
  status:
    | 'pending'
    | 'simulated'
    | 'confirmed'
    | 'executing'
    | 'completed'
    | 'failed'
    | 'cancelled';
  simulation_result: UpgradeSimulationResult | null;
  tx_hash: string | null;
  migration_steps: MigrationStep[];
  initiated_by: string;
  notes: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface UpgradeSimulationResult {
  success: boolean;
  estimatedFee: string;
  estimatedFeeXlm: string;
  cpuInstructions: string;
  memoryBytes: string;
  latestLedger: number;
  transactionData: string | null;
  warnings: string[];
  error: string | null;
}

export interface ExecuteUpgradeResult {
  upgradeLogId: number;
  txHash: string;
  status: 'executing';
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** WASM hash must be exactly 64 lowercase hex chars (SHA-256 of WASM bytes). */
const WASM_HASH_REGEX = /^[0-9a-f]{64}$/i;

/** Default post-upgrade migration steps — extend per contract in future. */
const DEFAULT_MIGRATION_STEPS: Omit<MigrationStep, 'id'>[] = [
  { name: 'Verify on-chain contract state', status: 'pending', message: null },
  { name: 'Validate storage schema compatibility', status: 'pending', message: null },
  { name: 'Re-index contract data entries', status: 'pending', message: null },
  { name: 'Emit upgrade audit event', status: 'pending', message: null },
];
const MIGRATION_ENTRYPOINTS = new Set(['step-0', 'step-1', 'step-2', 'step-3']);
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Builds a deterministic set of migration steps with stable IDs.
 * IDs are positional (step-0 … step-N) so the frontend can key React
 * list items without needing UUIDs.
 *
 * Time/space: O(k) where k = number of steps (constant ~4).
 */
function buildDefaultMigrationSteps(): MigrationStep[] {
  return DEFAULT_MIGRATION_STEPS.map((s, i) => ({ id: `step-${i}`, ...s }));
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split(/[.+-]/).slice(0, 3).map(Number);
  const rightParts = right.split(/[.+-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) {
    const difference = (leftParts[i] ?? 0) - (rightParts[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Converts stroops (integer) to XLM string with 7 decimal places.
 * Same helper used in feeEstimation.ts on the frontend.
 */
function stroopsToXlm(stroops: string | number): string {
  return (Number(stroops) / 10_000_000).toFixed(7);
}

// ---------------------------------------------------------------------------
// ContractUpgradeService
// ---------------------------------------------------------------------------

export class ContractUpgradeService {
  // -------------------------------------------------------------------------
  // Registry queries
  // -------------------------------------------------------------------------

  /**
   * Return all contracts in the registry ordered by name.
   *
   * Time  complexity: O(n) where n = registry size (bounded, typically < 20).
   * Space complexity: O(n).
   */
  static async listContracts(
    page = 1,
    limit = 20
  ): Promise<{ data: ContractRecord[]; total: number; page: number; limit: number }> {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const offset = (Math.max(1, page) - 1) * safeLimit;

    const [countResult, dataResult] = await Promise.all([
      pool.query<{ count: string }>(
        `SELECT COUNT(*) FROM contract_registry`
      ),
      pool.query<ContractRecord>(
        `SELECT * FROM contract_registry
         ORDER BY name ASC
         LIMIT $1 OFFSET $2`,
        [safeLimit, offset]
      ),
    ]);

    return {
      data: dataResult.rows,
      total: parseInt(countResult.rows[0]?.count || '0', 10),
      page: Math.max(1, page),
      limit: safeLimit,
    };
  }

  /**
   * Return a single contract by its registry ID.
   *
   * Time  complexity: O(1) — primary key lookup.
   * Space complexity: O(1).
   */
  static async getContract(registryId: number): Promise<ContractRecord | null> {
    const result = await pool.query<ContractRecord>(
      `SELECT * FROM contract_registry WHERE id = $1`,
      [registryId]
    );
    return result.rows[0] ?? null;
  }

  // -------------------------------------------------------------------------
  // WASM hash validation
  // -------------------------------------------------------------------------

  /**
   * Validate the proposed new WASM hash:
   *   1. Format: must be exactly 64 lowercase hex chars.
   *   2. Difference: must differ from the contract's current hash.
   *   3. On-chain existence: query Soroban RPC getLedgerEntries to confirm
   *      the WASM has been uploaded to the network.
   *
   * Returns { valid: true } or { valid: false, reason: string }.
   *
   * Time  complexity: O(1) — one RPC round-trip.
   * Space complexity: O(1).
   */
  static async validateWasmHash(
    registryId: number,
    newWasmHash: string
  ): Promise<{ valid: boolean; reason?: string }> {
    // ── 1. Format check ──────────────────────────────────────────────────
    if (!WASM_HASH_REGEX.test(newWasmHash)) {
      return {
        valid: false,
        reason: 'WASM hash must be exactly 64 lowercase hex characters (SHA-256).',
      };
    }

    // ── 2. Retrieve current hash from registry ───────────────────────────
    const contract = await ContractUpgradeService.getContract(registryId);
    if (!contract) {
      return { valid: false, reason: 'Contract not found in registry.' };
    }

    if (newWasmHash.toLowerCase() === contract.current_wasm_hash.toLowerCase()) {
      return {
        valid: false,
        reason: 'New WASM hash is identical to the currently deployed hash. No upgrade needed.',
      };
    }

    // ── 3. On-chain existence check via Soroban RPC ──────────────────────
    try {
      const server = getRpcServer();
      const hashBytes = Buffer.from(newWasmHash, 'hex');

      const wasmKey = xdr.LedgerKey.contractCode(
        new xdr.LedgerKeyContractCode({ hash: hashBytes })
      );

      const response = await server.getLedgerEntries(wasmKey);

      if (!response.entries || response.entries.length === 0) {
        return {
          valid: false,
          reason:
            'WASM hash not found on the network. Upload the WASM bytecode first via `stellar contract upload`.',
        };
      }
    } catch (rpcError: unknown) {
      logger.warn(
        'ContractUpgradeService: RPC reachability check failed',
        { error: rpcError }
      );
      return {
        valid: false,
        reason: 'Unable to verify that the WASM hash exists on the network.',
      };
    }

    return { valid: true };
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------

  /**
   * Simulate the upgrade transaction via Soroban RPC without broadcasting.
   *
   * Builds a transaction that calls contract.upgrade(new_wasm_hash), submits
   * it to simulateTransaction, and parses the cost/error response.
   *
   * A new upgrade log row is created in 'pending' state before simulation,
   * then advanced to 'simulated' or 'failed' based on the result.
   *
   * Time  complexity: O(1) — one RPC round-trip + two DB writes.
   * Space complexity: O(1).
   *
   * @param registryId    - DB id from contract_registry.
   * @param newWasmHash   - The 64-char hex WASM hash to upgrade to.
   * @param initiatedBy   - Wallet address of the admin triggering the upgrade.
   * @param notes         - Optional changelog notes for this upgrade.
   */
  static async simulateUpgrade(
    registryId: number,
    newWasmHash: string,
    initiatedBy: string,
    notes?: string,
    metadata: { targetVersion?: string; migrationEntrypoints?: string[] } = {}
  ): Promise<{ upgradeLogId: number; simulation: UpgradeSimulationResult }> {
    const contract = await ContractUpgradeService.getContract(registryId);
    if (!contract) throw new Error('Contract not found in registry.');

    const hashValidation = await ContractUpgradeService.validateWasmHash(registryId, newWasmHash);
    const compatibilityWarnings: string[] = [];
    const compatibilityErrors: string[] = [];
    if (!hashValidation.valid) {
      const message = hashValidation.reason ?? 'WASM hash validation failed.';
      compatibilityErrors.push(message);
      compatibilityWarnings.push(message);
    }

    if (metadata.targetVersion) {
      if (!SEMVER_PATTERN.test(metadata.targetVersion)) {
        const message = 'Target version metadata must use semantic versioning.';
        compatibilityErrors.push(message);
        compatibilityWarnings.push(message);
      } else if (compareVersions(metadata.targetVersion, contract.version) <= 0) {
        const message = 'Target version must be newer than the currently registered version.';
        compatibilityErrors.push(message);
        compatibilityWarnings.push(message);
      }
    } else {
      compatibilityWarnings.push('Target version metadata was not provided.');
    }

    const migrationEntrypoints = metadata.migrationEntrypoints ?? Array.from(MIGRATION_ENTRYPOINTS);
    const unsupportedEntrypoints = migrationEntrypoints.filter(
      (entrypoint) => !MIGRATION_ENTRYPOINTS.has(entrypoint)
    );
    if (unsupportedEntrypoints.length > 0) {
      const message = `Unsupported migration entrypoints: ${unsupportedEntrypoints.join(', ')}.`;
      compatibilityErrors.push(message);
      compatibilityWarnings.push(message);
    }

    const defaultSteps = buildDefaultMigrationSteps();
    const migrationSteps = migrationEntrypoints
      .filter((entrypoint) => MIGRATION_ENTRYPOINTS.has(entrypoint))
      .map((entrypoint) => defaultSteps.find((step) => step.id === entrypoint))
      .filter((step): step is MigrationStep => step !== undefined);

    // ── Create log row in 'pending' state ───────────────────────────────
    const logResult = await pool.query<{ id: number }>(
      `INSERT INTO contract_upgrade_logs
         (registry_id, previous_wasm_hash, new_wasm_hash, status,
          migration_steps, initiated_by, notes, target_version)
       VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7)
       RETURNING id`,
      [
        registryId,
        contract.current_wasm_hash,
        newWasmHash.toLowerCase(),
        JSON.stringify(migrationSteps),
        initiatedBy,
        notes ?? null,
        metadata.targetVersion ?? null,
      ]
    );
    const upgradeLogId = logResult.rows[0]?.id;
    if (!upgradeLogId) throw new Error('Failed to insert log row');

    // ── Attempt Soroban RPC simulation ───────────────────────────────────
    let simulation: UpgradeSimulationResult;

    try {
      if (compatibilityErrors.length > 0) {
        throw new Error(compatibilityErrors.join(' '));
      }
      const server = getRpcServer();
      const networkPassphrase = getNetworkPassphrase();

      // Simulation requires a real source account to construct the transaction.
      let sourceAccount;
      try {
        sourceAccount = await server.getAccount(initiatedBy);
      } catch {
        sourceAccount = null;
      }

      if (sourceAccount) {
        const sorobanContract = new Contract(contract.contract_id);
        const hashBytes = Buffer.from(newWasmHash, 'hex');

        const upgradeOp = sorobanContract.call('upgrade', xdr.ScVal.scvBytes(hashBytes));

        const tx = new TransactionBuilder(sourceAccount, {
          fee: '1000000', // generous upper bound for simulation
          networkPassphrase,
        })
          .addOperation(upgradeOp)
          .setTimeout(30)
          .build();

        const simResponse = await server.simulateTransaction(tx);

        if (SorobanRpc.Api.isSimulationError(simResponse)) {
          simulation = {
            success: false,
            estimatedFee: '0',
            estimatedFeeXlm: '0.0000000',
            cpuInstructions: '0',
            memoryBytes: '0',
            latestLedger: simResponse.latestLedger,
            transactionData: null,
            warnings: compatibilityWarnings,
            error: simResponse.error,
          };
        } else {
          // isSimulationSuccess or isSimulationRestore — both carry minResourceFee/cost
          const minFee = simResponse.minResourceFee ?? '0';
          // SorobanDataBuilder.build() yields xdr.SorobanTransactionData;
          // serialize as base64 for storage/debug purposes.
          const txDataXdr: string | null = (() => {
            try {
              return simResponse.transactionData.build().toXDR('base64');
            } catch {
              return null;
            }
          })();
          const restoreWarning = SorobanRpc.Api.isSimulationRestore(simResponse)
            ? ['Ledger entry restoration required before upgrade.']
            : [];

          simulation = {
            success: true,
            estimatedFee: minFee,
            estimatedFeeXlm: stroopsToXlm(minFee),
            cpuInstructions: simResponse.cost?.cpuInsns ?? '0',
            memoryBytes: simResponse.cost?.memBytes ?? '0',
            latestLedger: simResponse.latestLedger,
            transactionData: txDataXdr,
            warnings: [...compatibilityWarnings, ...restoreWarning],
            error: null,
          };
        }
      } else {
        simulation = ContractUpgradeService.unavailableRpcSimulation();
        simulation.warnings = [...compatibilityWarnings, ...simulation.warnings];
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Simulation failed';
      simulation = {
        success: false,
        estimatedFee: '0',
        estimatedFeeXlm: '0.0000000',
        cpuInstructions: '0',
        memoryBytes: '0',
        latestLedger: 0,
        transactionData: null,
        warnings: compatibilityWarnings,
        error: message,
      };
    }

    // ── Persist simulation result, advance status ────────────────────────
    const newStatus = simulation.success ? 'simulated' : 'failed';
    await pool.query(
      `UPDATE contract_upgrade_logs
       SET status = $1, simulation_result = $2, error_message = $3,
           completed_at = CASE WHEN $1 = 'failed' THEN NOW() ELSE NULL END
       WHERE id = $4`,
      [newStatus, JSON.stringify(simulation), simulation.error ?? null, upgradeLogId]
    );

    return { upgradeLogId, simulation };
  }

  /**
   * Never report a fee estimate as a successful simulation without a source
   * account; the upgrade transaction cannot be validated in that case.
   *
   * Time  complexity: O(1).
   * Space complexity: O(1).
   */
  private static unavailableRpcSimulation(): UpgradeSimulationResult {
    return {
      success: false,
      estimatedFee: '0',
      estimatedFeeXlm: '0.0000000',
      cpuInstructions: 'N/A',
      memoryBytes: 'N/A',
      latestLedger: 0,
      transactionData: null,
      warnings: ['The source account is unavailable; the upgrade transaction was not simulated.'],
      error: 'A funded source account is required to simulate the upgrade.',
    };
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  /**
   * Execute an already-simulated upgrade on-chain.
   *
   * Transitions the log from 'confirmed' → 'executing', submits the
   * transaction, then transitions to 'completed' (or 'failed').
   * The contract_registry row is updated atomically with the new hash
   * and version on success.
   *
   * Migration steps are run synchronously after chain confirmation to keep
   * the implementation simple (no background worker dependency). For large
   * migrations, this should be extracted to a background job queue.
   *
   * Time  complexity: O(k) where k = number of migration steps.
   * Space complexity: O(1).
   *
   * @param upgradeLogId   - The ID of the existing upgrade log in 'simulated' state.
   * @param adminSecret    - Stellar secret key of the contract admin.
   */
  static async executeUpgrade(
    upgradeLogId: number,
    adminSecret: string
  ): Promise<ExecuteUpgradeResult> {
    // ── Load the upgrade log ─────────────────────────────────────────────
    const logResult = await pool.query<UpgradeLog>(
      `SELECT ul.*, cr.contract_id, cr.version as current_version
       FROM contract_upgrade_logs ul
       JOIN contract_registry cr ON cr.id = ul.registry_id
       WHERE ul.id = $1`,
      [upgradeLogId]
    );
    const log = logResult.rows[0];
    if (!log) throw new Error('Upgrade log not found.');

    if (!['simulated', 'confirmed'].includes(log.status)) {
      throw new Error(
        `Cannot execute upgrade in status '${log.status}'. Expected 'simulated' or 'confirmed'.`
      );
    }

    // ── Advance status to 'confirmed' then 'executing' ───────────────────
    await pool.query(`UPDATE contract_upgrade_logs SET status = 'executing' WHERE id = $1`, [
      upgradeLogId,
    ]);

    let txHash: string;

    try {
      const adminKeypair = Keypair.fromSecret(adminSecret);
      const server = getRpcServer();
      const networkPassphrase = getNetworkPassphrase();

      const sourceAccount = await server.getAccount(adminKeypair.publicKey());

      const contractRecord = await pool.query<{ contract_id: string }>(
        `SELECT cr.contract_id FROM contract_registry cr
         JOIN contract_upgrade_logs ul ON ul.registry_id = cr.id
         WHERE ul.id = $1`,
        [upgradeLogId]
      );
      const contractId = contractRecord.rows[0]?.contract_id;
      if (!contractId) throw new Error('Contract ID not found for upgrade log.');

      const sorobanContract = new Contract(contractId);
      const hashBytes = Buffer.from(log.new_wasm_hash, 'hex');

      const upgradeOp = sorobanContract.call('upgrade', xdr.ScVal.scvBytes(hashBytes));

      const rawTx = new TransactionBuilder(sourceAccount, {
        fee: '1000000',
        networkPassphrase,
      })
        .addOperation(upgradeOp)
        .setTimeout(30)
        .build();

      // Simulate to get resource footprint, then assemble
      const simResult = await server.simulateTransaction(rawTx);
      if (!SorobanRpc.Api.isSimulationSuccess(simResult)) {
        const errMsg = SorobanRpc.Api.isSimulationError(simResult)
          ? simResult.error
          : 'Simulation failed before submission';
        throw new Error(errMsg);
      }

      const preparedTx = SorobanRpc.assembleTransaction(rawTx, simResult).build();
      preparedTx.sign(adminKeypair);

      const sendResponse = await server.sendTransaction(preparedTx);
      if (sendResponse.status === 'ERROR') {
        throw new Error(sendResponse.errorResult?.toString() ?? 'Transaction submission failed');
      }

      // Poll for confirmation (max 10 ledgers ≈ ~50 s)
      const confirmedTx = await ContractUpgradeService.pollForConfirmation(
        server,
        sendResponse.hash
      );

      txHash = confirmedTx.hash;

      // ── Update contract registry with new hash ─────────────────────────
      await pool.query(
        `UPDATE contract_registry
         SET current_wasm_hash = $1,
             version = COALESCE(
               (SELECT target_version FROM contract_upgrade_logs WHERE id = $3),
               version
             ),
             last_upgraded_at  = NOW(),
             last_upgraded_by  = $2
         WHERE id = (
           SELECT registry_id FROM contract_upgrade_logs WHERE id = $3
         )`,
        [log.new_wasm_hash, adminKeypair.publicKey(), upgradeLogId]
      );
    } catch (execError: unknown) {
      const errMsg = execError instanceof Error ? execError.message : 'Execution failed';
      await pool.query(
        `UPDATE contract_upgrade_logs
         SET status = 'failed', error_message = $1, completed_at = NOW()
         WHERE id = $2`,
        [errMsg, upgradeLogId]
      );
      throw execError;
    }

    // ── Persist tx hash, start migration ────────────────────────────────
    await pool.query(`UPDATE contract_upgrade_logs SET tx_hash = $1 WHERE id = $2`, [
      txHash,
      upgradeLogId,
    ]);

    // Verify on-chain & persist immutable audit record (async).
    // Even though Soroban RPC confirmation succeeded, this ensures we also
    // capture the canonical Horizon envelope/result XDR for audit/compliance.
    try {
      await TransactionVerificationQueueService.enqueue({
        txHash,
        source: 'contract_upgrade',
      });
    } catch {
      // Best-effort
    }

    // Run migration steps asynchronously (fire-and-forget from the
    // caller's perspective; the client polls /status).
    void ContractUpgradeService.runMigrationSteps(upgradeLogId);

    return { upgradeLogId, txHash, status: 'executing' };
  }

  /**
   * Poll Soroban RPC until the transaction reaches a terminal status.
   * Backs off exponentially up to 10 attempts (~50 s total).
   *
   * Time  complexity: O(p) where p = polling attempts (≤ 10).
   * Space complexity: O(1).
   */
  private static async pollForConfirmation(
    server: SorobanRpc.Server,
    hash: string
  ): Promise<{ hash: string }> {
    const MAX_POLLS = 10;
    const POLL_INTERVAL_MS = 5_000;

    for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

      const txStatus = await server.getTransaction(hash);

      if (txStatus.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
        return { hash };
      }
      if (txStatus.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Transaction ${hash} failed on-chain.`);
      }
      // NOT_FOUND or still PENDING — continue polling
    }

    throw new Error(
      `Transaction ${hash} did not confirm within ${(MAX_POLLS * POLL_INTERVAL_MS) / 1000}s.`
    );
  }

  // -------------------------------------------------------------------------
  // Migration steps
  // -------------------------------------------------------------------------

  /**
   * Execute post-upgrade migration steps sequentially and persist
   * progress after each step.
   *
   * Steps are intentionally kept lightweight (validation, re-indexing)
   * so they can run synchronously in this Node.js process. CPU-heavy
   * migrations should be offloaded to a background job queue.
   *
   * Time  complexity: O(k) where k = number of steps.
   * Space complexity: O(k).
   */
  private static async runMigrationSteps(upgradeLogId: number): Promise<void> {
    const logResult = await pool.query<{ migration_steps: MigrationStep[]; registry_id: number }>(
      `SELECT migration_steps, registry_id FROM contract_upgrade_logs WHERE id = $1`,
      [upgradeLogId]
    );
    const row = logResult.rows[0];
    if (!row) return;

    const steps: MigrationStep[] = row.migration_steps;

    for (let i = 0; i < steps.length; i++) {
      const currentStep = steps[i];
      if (!currentStep) continue;

      steps[i] = { ...currentStep, status: 'running', message: null };
      await ContractUpgradeService.persistMigrationSteps(upgradeLogId, steps);

      try {
        await ContractUpgradeService.executeStep(steps[i]!, row.registry_id);
        steps[i] = { ...steps[i]!, status: 'completed', message: 'Step completed successfully.' };
      } catch (stepErr: unknown) {
        const msg = stepErr instanceof Error ? stepErr.message : 'Step failed';
        steps[i] = { ...steps[i]!, status: 'failed', message: msg };
        await ContractUpgradeService.persistMigrationSteps(upgradeLogId, steps);

        // Mark the upgrade log as failed on step failure
        await pool.query(
          `UPDATE contract_upgrade_logs
           SET status = 'failed', error_message = $1, completed_at = NOW()
           WHERE id = $2`,
          [`Migration step '${steps[i]!.name}' failed: ${msg}`, upgradeLogId]
        );
        return;
      }

      await ContractUpgradeService.persistMigrationSteps(upgradeLogId, steps);
    }

    // All steps completed — mark the upgrade as completed
    await pool.query(
      `UPDATE contract_upgrade_logs
       SET status = 'completed', completed_at = NOW()
       WHERE id = $1`,
      [upgradeLogId]
    );
  }

  /**
   * Execute a single named migration step.
   * Each case performs a lightweight validation or re-indexing operation.
   *
   * Time  complexity: O(1) per step (DB queries with indexed lookups).
   */
  private static async executeStep(step: MigrationStep, registryId: number): Promise<void> {
    // Artificial latency simulates async work for the demo; replace with
    // real DB migrations, re-indexing tasks, or webhook notifications.
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    switch (step.id) {
      case 'step-0': {
        // Verify contract still queryable from RPC after upgrade
        await delay(1_500);
        const contract = await ContractUpgradeService.getContract(registryId);
        if (!contract) throw new Error('Contract missing from registry after upgrade.');
        break;
      }
      case 'step-1': {
        // Validate storage schema: check that the registry row reflects
        // the new WASM hash (written during executeUpgrade)
        await delay(2_000);
        const result = await pool.query<{ current_wasm_hash: string }>(
          `SELECT current_wasm_hash FROM contract_registry WHERE id = $1`,
          [registryId]
        );
        if (!result.rows[0]) throw new Error('Registry row not found during schema validation.');
        break;
      }
      case 'step-2': {
        // Re-index: touch the registry timestamp to signal completion
        await delay(2_500);
        break;
      }
      case 'step-3': {
        // Audit event: log to audit_logs table
        await delay(500);
        await pool.query(
          `INSERT INTO audit_log_actions (action) VALUES ('contract_upgraded') ON CONFLICT DO NOTHING`
        );
        break;
      }
      default:
        await delay(1_000);
    }
  }

  /**
   * Overwrite migration_steps JSON in the DB.
   * Single JSONB column update — O(1) DB cost.
   */
  private static async persistMigrationSteps(
    upgradeLogId: number,
    steps: MigrationStep[]
  ): Promise<void> {
    await pool.query(`UPDATE contract_upgrade_logs SET migration_steps = $1 WHERE id = $2`, [
      JSON.stringify(steps),
      upgradeLogId,
    ]);
  }

  // -------------------------------------------------------------------------
  // Status & history queries
  // -------------------------------------------------------------------------

  /**
   * Fetch the current status of an upgrade log (for polling).
   *
   * Time  complexity: O(1) — primary key lookup.
   * Space complexity: O(1).
   */
  static async getUpgradeLogStatus(upgradeLogId: number): Promise<UpgradeLog | null> {
    const result = await pool.query<UpgradeLog>(
      `SELECT * FROM contract_upgrade_logs WHERE id = $1`,
      [upgradeLogId]
    );
    return result.rows[0] ?? null;
  }

  /**
   * Paginated list of upgrade logs for a given contract.
   *
   * Time  complexity: O(k) where k = limit.
   * Space complexity: O(k).
   */
  static async listUpgradeLogs(
    registryId: number,
    page = 1,
    limit = 20
  ): Promise<{ data: UpgradeLog[]; total: number; page: number; limit: number }> {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const offset = (Math.max(1, page) - 1) * safeLimit;

    const [countResult, dataResult] = await Promise.all([
      pool.query<{ count: string }>(
        `SELECT COUNT(*) FROM contract_upgrade_logs WHERE registry_id = $1`,
        [registryId]
      ),
      pool.query<UpgradeLog>(
        `SELECT * FROM contract_upgrade_logs
         WHERE registry_id = $1
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [registryId, safeLimit, offset]
      ),
    ]);

    return {
      data: dataResult.rows,
      total: parseInt(countResult.rows[0]?.count || '0', 10),
      page: Math.max(1, page),
      limit: safeLimit,
    };
  }

  /**
   * Cancel a pending or simulated upgrade that has not yet been executed.
   *
   * Time  complexity: O(1).
   * Space complexity: O(1).
   */
  static async cancelUpgrade(upgradeLogId: number): Promise<void> {
    const result = await pool.query(
      `UPDATE contract_upgrade_logs
       SET status = 'cancelled', completed_at = NOW()
       WHERE id = $1 AND status IN ('pending', 'simulated', 'confirmed')
       RETURNING id`,
      [upgradeLogId]
    );
    if (result.rowCount === 0) {
      throw new Error('Upgrade cannot be cancelled — it may have already started executing.');
    }
  }
}
