import { Account, Keypair, StrKey } from '@stellar/stellar-sdk';
import {
  ContractUpgradeService,
  type ContractRecord,
  type DryRunRpcClient,
} from '../contractUpgradeService.js';
import { ContractUpgradeController } from '../../controllers/contractUpgradeController.js';
import { pool } from '../../config/database.js';

jest.mock('../../config/database.js', () => ({
  __esModule: true,
  pool: {
    query: jest.fn(),
  },
}));

jest.mock('../../utils/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('../transactionVerificationQueueService.js', () => ({
  TransactionVerificationQueueService: {
    enqueue: jest.fn(),
  },
}));

const CURRENT_HASH = 'a'.repeat(64);
const NEW_HASH = 'b'.repeat(64);
const ADMIN_PUBLIC_KEY = Keypair.random().publicKey();
const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 7));

const baseContract: ContractRecord = {
  id: 1,
  name: 'payroll_escrow',
  description: 'Core payroll escrow contract',
  network: 'testnet',
  contract_id: CONTRACT_ID,
  current_wasm_hash: CURRENT_HASH,
  version: '1.2.0',
  last_upgraded_at: null,
  last_upgraded_by: null,
  created_at: '2026-01-01T00:00:00.000Z',
};

describe('ContractUpgradeService.dryRunSimulateUpgrade (#2010)', () => {
  const mockedQuery = pool.query as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedQuery.mockResolvedValue({ rows: [baseContract] });
  });

  function makeMockRpc(overrides: Partial<DryRunRpcClient> = {}): DryRunRpcClient {
    return {
      getLedgerEntries: jest.fn().mockResolvedValue({ entries: [{ key: 'wasm' }] }),
      getAccount: jest.fn().mockResolvedValue(new Account(ADMIN_PUBLIC_KEY, '100')),
      simulateTransaction: jest.fn().mockResolvedValue({
        id: 'sim-1',
        latestLedger: 450000,
        minResourceFee: '25000',
        cost: { cpuInsns: '120000', memBytes: '4096' },
        transactionData: {
          build: () => ({ toXDR: () => 'AAAA' }),
        },
        result: { retval: {} },
      }),
      sendTransaction: jest.fn(),
      ...overrides,
    };
  }

  it('validates WASM hash, minor version, and migration entrypoints with zero DB writes and zero on-chain submissions', async () => {
    const rpc = makeMockRpc();

    const result = await ContractUpgradeService.dryRunSimulateUpgrade(
      1,
      {
        newWasmHash: NEW_HASH,
        initiatedBy: ADMIN_PUBLIC_KEY,
        targetVersion: '1.3.0',
        migrationEntrypoints: ['migrate'],
      },
      rpc
    );

    expect(result.dryRun).toBe(true);
    expect(result.stateChanged).toBe(false);
    expect(result.compatible).toBe(true);
    expect(result.wasmValidation).toMatchObject({
      valid: true,
      formatValid: true,
      differsFromCurrent: true,
      uploadedOnChain: true,
    });
    expect(result.versionCheck).toEqual({
      currentVersion: '1.2.0',
      targetVersion: '1.3.0',
      changeType: 'minor',
    });
    expect(result.migrationEntrypoints).toEqual([{ name: 'migrate', status: 'verified' }]);
    expect(result.simulation.success).toBe(true);
    expect(result.simulation.estimatedFee).toBe('25000');
    expect(result.warnings).toHaveLength(0);

    // Strictly read-only: only 1 SELECT query, zero INSERT/UPDATE, zero sendTransaction
    expect(mockedQuery).toHaveBeenCalledTimes(1);
    expect(mockedQuery.mock.calls[0][0]).toMatch(/SELECT \* FROM contract_registry/i);
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(2); // upgrade + migrate
  });

  it('returns compatibility warnings on major version bumps, ledger restore requirements, and missing migration entrypoints', async () => {
    const rpc = makeMockRpc({
      simulateTransaction: jest
        .fn()
        // First call: upgrade simulation succeeds but requires ledger restore
        .mockResolvedValueOnce({
          id: 'sim-upgrade',
          latestLedger: 450001,
          minResourceFee: '50000',
          cost: { cpuInsns: '200000', memBytes: '8192' },
          restorePreamble: { minResourceFee: '10000', transactionData: {} },
          transactionData: { build: () => ({ toXDR: () => 'RESTORE' }) },
        })
        // Second call: auto-probed `migrate` entrypoint fails on contract
        .mockResolvedValueOnce({
          id: 'sim-migrate',
          latestLedger: 450001,
          error: 'HostError: MissingFunction(migrate)',
        }),
    });

    const result = await ContractUpgradeService.dryRunSimulateUpgrade(
      1,
      {
        newWasmHash: NEW_HASH,
        initiatedBy: ADMIN_PUBLIC_KEY,
        targetVersion: '2.0.0', // Major bump -> auto-probes `migrate`
      },
      rpc
    );

    expect(result.dryRun).toBe(true);
    expect(result.stateChanged).toBe(false);
    expect(result.versionCheck.changeType).toBe('major');
    expect(result.compatible).toBe(false);
    expect(result.migrationEntrypoints).toEqual([
      {
        name: 'migrate',
        status: 'missing_or_failed',
        error: 'HostError: MissingFunction(migrate)',
      },
    ]);
    expect(result.warnings.some((w) => /Major version upgrade/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Ledger entry restoration required/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Migration entrypoint "migrate" failed/i.test(w))).toBe(true);
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
    expect(mockedQuery).toHaveBeenCalledTimes(1);
  });

  it('flags version downgrades and missing on-chain WASM hashes as incompatible without state changes', async () => {
    const rpcMissingWasm = makeMockRpc({
      getLedgerEntries: jest.fn().mockResolvedValue({ entries: [] }),
    });

    const missingResult = await ContractUpgradeService.dryRunSimulateUpgrade(
      1,
      {
        newWasmHash: NEW_HASH,
        initiatedBy: ADMIN_PUBLIC_KEY,
        targetVersion: '1.1.0', // Downgrade
      },
      rpcMissingWasm
    );

    expect(missingResult.compatible).toBe(false);
    expect(missingResult.wasmValidation.uploadedOnChain).toBe(false);
    expect(missingResult.versionCheck.changeType).toBe('downgrade');
    expect(missingResult.warnings.some((w) => /lower than deployed version/i.test(w))).toBe(true);
    expect(rpcMissingWasm.simulateTransaction).not.toHaveBeenCalled();
    expect(rpcMissingWasm.sendTransaction).not.toHaveBeenCalled();
    expect(mockedQuery).toHaveBeenCalledTimes(1);
  });

  it('controller dryRunSimulate endpoint validates body and returns 200 with dryRun report', async () => {
    const spy = jest.spyOn(ContractUpgradeService, 'dryRunSimulateUpgrade').mockResolvedValue({
      dryRun: true,
      stateChanged: false,
      compatible: true,
      contract: {
        id: 1,
        name: 'payroll_escrow',
        contractId: CONTRACT_ID,
        network: 'testnet',
        currentVersion: '1.2.0',
        targetVersion: '1.3.0',
      },
      wasmValidation: {
        valid: true,
        formatValid: true,
        differsFromCurrent: true,
        uploadedOnChain: true,
        currentWasmHash: CURRENT_HASH,
        newWasmHash: NEW_HASH,
      },
      versionCheck: {
        currentVersion: '1.2.0',
        targetVersion: '1.3.0',
        changeType: 'minor',
      },
      migrationEntrypoints: [],
      simulation: {
        success: true,
        estimatedFee: '1000',
        estimatedFeeXlm: '0.0001000',
        cpuInstructions: '5000',
        memoryBytes: '1024',
        latestLedger: 123,
        transactionData: null,
        warnings: [],
        error: null,
      },
      warnings: [],
    });

    const req = {
      params: { registryId: '1' },
      body: {
        newWasmHash: NEW_HASH,
        initiatedBy: ADMIN_PUBLIC_KEY,
        targetVersion: '1.3.0',
      },
    } as any;

    const status = jest.fn().mockReturnThis();
    const json = jest.fn();
    const res = { status, json } as any;

    await ContractUpgradeController.dryRunSimulate(req, res);

    expect(spy).toHaveBeenCalledWith(1, {
      newWasmHash: NEW_HASH,
      initiatedBy: ADMIN_PUBLIC_KEY,
      targetVersion: '1.3.0',
    });
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        dryRun: true,
        stateChanged: false,
        compatible: true,
      })
    );
    spy.mockRestore();
  });
});
