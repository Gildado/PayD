import { Account, Keypair, SorobanRpc, StrKey } from '@stellar/stellar-sdk';
import { jest } from '@jest/globals';

const mockedQuery = jest.fn();
jest.unstable_mockModule('../../config/database.js', () => ({
  pool: { query: mockedQuery },
}));

const { ContractUpgradeService } = await import('../contractUpgradeService.js');

describe('ContractUpgradeService.simulateUpgrade', () => {
  const contract = {
    id: 7,
    name: 'Test contract',
    description: null,
    network: 'testnet',
    contract_id: StrKey.encodeContract(Buffer.alloc(32)),
    current_wasm_hash: 'b'.repeat(64),
    version: '1.2.0',
    last_upgraded_at: null,
    last_upgraded_by: null,
    created_at: new Date().toISOString(),
  };

  beforeEach(() => {
    jest.restoreAllMocks();
    mockedQuery.mockReset();
    mockedQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM contract_registry WHERE id = $1')) {
        return { rows: [contract] };
      }
      if (sql.includes('INSERT INTO contract_upgrade_logs')) {
        return { rows: [{ id: 19 }] };
      }
      return { rows: [] };
    });

    jest.spyOn(SorobanRpc.Server.prototype, 'getLedgerEntries').mockResolvedValue({
      entries: [{}],
    } as never);
    jest.spyOn(SorobanRpc.Server.prototype, 'getAccount').mockResolvedValue(
      new Account(Keypair.random().publicKey(), '1')
    );
    jest.spyOn(SorobanRpc.Server.prototype, 'simulateTransaction').mockResolvedValue({
      error: 'upgrade entrypoint unavailable',
      latestLedger: 120,
    } as never);
  });

  afterEach(() => jest.restoreAllMocks());

  it('checks hash, version, and migration entrypoints before simulating without submission', async () => {
    const simulated = jest.spyOn(SorobanRpc.Server.prototype, 'simulateTransaction');
    const submitted = jest.spyOn(SorobanRpc.Server.prototype, 'sendTransaction');

    const result = await ContractUpgradeService.simulateUpgrade(
      7,
      'a'.repeat(64),
      Keypair.random().publicKey(),
      undefined,
      { targetVersion: '1.3.0', migrationEntrypoints: ['step-0', 'step-3'] }
    );

    expect(result.upgradeLogId).toBe(19);
    expect(simulated).toHaveBeenCalledTimes(1);
    expect(submitted).not.toHaveBeenCalled();
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringContaining('target_version'),
      expect.arrayContaining(['1.3.0'])
    );
  });

  it('rejects incompatible metadata and returns warnings without calling the simulation RPC', async () => {
    const simulated = jest.spyOn(SorobanRpc.Server.prototype, 'simulateTransaction');

    const result = await ContractUpgradeService.simulateUpgrade(
      7,
      'a'.repeat(64),
      Keypair.random().publicKey(),
      undefined,
      { targetVersion: '1.0.0', migrationEntrypoints: ['unknown-step'] }
    );

    expect(result.simulation.success).toBe(false);
    expect(result.simulation.error).toContain('Target version must be newer');
    expect(result.simulation.error).toContain('Unsupported migration entrypoints');
    expect(simulated).not.toHaveBeenCalled();
    expect(result.simulation.warnings).toEqual(
      expect.arrayContaining([
        'Target version must be newer than the currently registered version.',
        'Unsupported migration entrypoints: unknown-step.',
      ])
    );
  });

  it('rejects an unavailable WASM hash rather than showing a successful simulation', async () => {
    jest.spyOn(SorobanRpc.Server.prototype, 'getLedgerEntries').mockResolvedValue({
      entries: [],
    } as never);
    const simulated = jest.spyOn(SorobanRpc.Server.prototype, 'simulateTransaction');

    const result = await ContractUpgradeService.simulateUpgrade(
      7,
      'a'.repeat(64),
      Keypair.random().publicKey(),
      undefined,
      { targetVersion: '1.3.0' }
    );

    expect(result.simulation.success).toBe(false);
    expect(result.simulation.warnings).toContain(
      'WASM hash not found on the network. Upload the WASM bytecode first via `stellar contract upload`.'
    );
    expect(simulated).not.toHaveBeenCalled();
  });

  it('does not report success when the source account cannot be loaded', async () => {
    jest
      .spyOn(SorobanRpc.Server.prototype, 'getAccount')
      .mockRejectedValue(new Error('account not found'));
    const simulated = jest.spyOn(SorobanRpc.Server.prototype, 'simulateTransaction');

    const result = await ContractUpgradeService.simulateUpgrade(
      7,
      'a'.repeat(64),
      Keypair.random().publicKey(),
      undefined,
      { targetVersion: '1.3.0' }
    );

    expect(result.simulation.success).toBe(false);
    expect(result.simulation.error).toContain('funded source account is required');
    expect(simulated).not.toHaveBeenCalled();
  });
});
