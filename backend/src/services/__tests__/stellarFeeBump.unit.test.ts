import {
  Account,
  Asset,
  FeeBumpTransaction,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  FeeBumpLimitError,
  StellarService,
} from '../stellarService.js';
import { TransactionAuditService } from '../transactionAuditService.js';
import { pool } from '../../config/database.js';

jest.mock('../../utils/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('../../config/database.js', () => ({
  __esModule: true,
  pool: {
    query: jest.fn(),
  },
}));

jest.mock('../socketService.js', () => ({
  emitTransactionUpdate: jest.fn(),
}));

jest.mock('../../utils/metrics.js', () => ({
  stellarTransactionsTotal: { inc: jest.fn() },
  stellarConfirmationTime: { observe: jest.fn() },
  stellarFeeConsumed: { observe: jest.fn() },
}));

function buildSignedInnerTx(
  sourceKeypair: Keypair,
  destinationPublicKey: string,
  feeStroops = '100',
  sequence = '1000'
): Transaction {
  const account = new Account(sourceKeypair.publicKey(), sequence);
  const tx = new TransactionBuilder(account, {
    fee: feeStroops,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destinationPublicKey,
        asset: Asset.native(),
        amount: '10',
      })
    )
    .setTimeout(300)
    .build();
  tx.sign(sourceKeypair);
  return tx;
}

describe('StellarService fee-bump support for stuck transactions (#2004)', () => {
  const mockedQuery = pool.query as jest.Mock;
  const sourceKeypair = Keypair.random();
  const feeSourceKeypair = Keypair.random();
  const destinationKeypair = Keypair.random();

  let mockHorizonServer: {
    submitTransaction: jest.Mock;
    feeStats: jest.Mock;
    transactions: jest.Mock;
  };
  let txLookupCallMock: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    StellarService.resetServer();
    process.env.STELLAR_NETWORK = 'testnet';
    delete process.env.STELLAR_FEE_BUMP_MAX_FEE_STROOPS;
    delete process.env.STELLAR_FEE_BUMP_PENDING_THRESHOLD_MS;

    txLookupCallMock = jest.fn();
    mockHorizonServer = {
      submitTransaction: jest.fn(),
      feeStats: jest.fn().mockResolvedValue({
        fee_charged: { p90: '500' },
      }),
      transactions: jest.fn(() => ({
        transaction: jest.fn(() => ({
          call: txLookupCallMock,
        })),
      })),
    };

    jest.spyOn(StellarService, 'getServer').mockReturnValue(mockHorizonServer as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('builds, signs, submits a FeeBumpTransaction to mocked Horizon and links originalTxHash in audit', async () => {
    const innerTx = buildSignedInnerTx(sourceKeypair, destinationKeypair.publicKey(), '100');
    const originalTxHash = innerTx.hash().toString('hex');

    mockHorizonServer.submitTransaction.mockImplementation(async (tx: FeeBumpTransaction) => ({
      hash: tx.hash().toString('hex'),
      ledger: 543210,
      result_xdr: 'AAAAAAAAAGQAAAAAAAAAAQAAAAAAAAABAAAAAAAAAAA=',
    }));

    mockedQuery.mockImplementation(async (_sql: string, params: unknown[]) => ({
      rows: [
        {
          id: 77,
          tx_hash: params[0],
          ledger_sequence: params[1],
          source_account: params[5],
          fee_charged: params[6],
          metadata: JSON.parse(params[10] as string),
        },
      ],
    }));

    const result = await StellarService.submitFeeBumpTransaction(
      innerTx.toXDR(),
      feeSourceKeypair,
      {
        newFeeStroops: 1500,
        maxFeeStroops: 5000,
        organizationId: 12,
        reason: 'network_congestion',
        recordAudit: (entry) => TransactionAuditService.recordFeeBumpAudit(entry),
      }
    );

    expect(result.success).toBe(true);
    expect(result.originalTxHash).toBe(originalTxHash);
    expect(result.bumpTxHash).not.toBe(originalTxHash);
    expect(result.bumpedPerOpFeeStroops).toBe(1500);
    expect(result.feeSource).toBe(feeSourceKeypair.publicKey());

    // Confirm mocked Horizon received a real signed FeeBumpTransaction wrapping the original inner tx
    expect(mockHorizonServer.submitTransaction).toHaveBeenCalledTimes(1);
    const submittedTx = mockHorizonServer.submitTransaction.mock.calls[0][0];
    expect(submittedTx).toBeInstanceOf(FeeBumpTransaction);
    expect(submittedTx.innerTransaction.hash().toString('hex')).toBe(originalTxHash);
    expect(submittedTx.signatures.length).toBe(1);

    // Confirm audit log persisted originalTxHash -> bumpTxHash linkage
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO transaction_audit_logs'),
      expect.arrayContaining([
        result.bumpTxHash,
        543210,
        feeSourceKeypair.publicKey(),
      ])
    );
    const persistedMetadata = JSON.parse(mockedQuery.mock.calls[0][1][10] as string);
    expect(persistedMetadata).toMatchObject({
      eventType: 'fee_bump',
      originalTxHash,
      bumpTxHash: result.bumpTxHash,
      originalFeeStroops: 100,
      feeSource: feeSourceKeypair.publicKey(),
      reason: 'network_congestion',
      organizationId: 12,
    });
  });

  it('strictly enforces maxFeeStroops for both explicit requests and automatic network congestion spikes', async () => {
    const innerTx = buildSignedInnerTx(sourceKeypair, destinationKeypair.publicKey(), '200');

    // Explicit fee above configured max is rejected before touching Horizon
    await expect(
      StellarService.submitFeeBumpTransaction(innerTx, feeSourceKeypair, {
        newFeeStroops: 25_000,
        maxFeeStroops: 10_000,
      })
    ).rejects.toThrow(FeeBumpLimitError);
    expect(mockHorizonServer.submitTransaction).not.toHaveBeenCalled();

    // Automatic fee suggestion higher than maxFeeStroops is capped cleanly to maxFeeStroops
    const cappedFee = StellarService.calculateBumpFeeStroops(innerTx, {
      maxFeeStroops: 4_000,
      suggestedNetworkFeeStroops: 99_000,
    });
    expect(cappedFee).toBe(4_000);

    // Already at or above maxFeeStroops refuses to bump
    const highInnerTx = buildSignedInnerTx(sourceKeypair, destinationKeypair.publicKey(), '5000');
    expect(() =>
      StellarService.calculateBumpFeeStroops(highInnerTx, { maxFeeStroops: 5_000 })
    ).toThrow(FeeBumpLimitError);
  });

  it('worker path bumps only transactions pending beyond threshold that are not already confirmed on Horizon', async () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const freshTx = buildSignedInnerTx(sourceKeypair, destinationKeypair.publicKey(), '100', '1001');
    const confirmedTx = buildSignedInnerTx(sourceKeypair, destinationKeypair.publicKey(), '100', '1002');
    const stuckTx = buildSignedInnerTx(sourceKeypair, destinationKeypair.publicKey(), '100', '1003');

    const freshHash = freshTx.hash().toString('hex');
    const confirmedHash = confirmedTx.hash().toString('hex');
    const stuckHash = stuckTx.hash().toString('hex');

    // Horizon confirms `confirmedTx` (200) and reports 404 for `stuckTx` (still pending)
    mockHorizonServer.transactions.mockImplementation(() => ({
      transaction: (hash: string) => ({
        call: async () => {
          if (hash === confirmedHash) {
            return { hash: confirmedHash, ledger_attr: 123, successful: true };
          }
          const err: any = new Error('Not Found');
          err.response = { status: 404 };
          throw err;
        },
      }),
    }));

    mockHorizonServer.submitTransaction.mockImplementation(async (tx: FeeBumpTransaction) => ({
      hash: tx.hash().toString('hex'),
      ledger: 999001,
      result_xdr: '',
    }));

    const recordedLinks: Array<{ originalTxHash: string; bumpTxHash: string }> = [];

    const report = await StellarService.bumpStuckTransactions(
      [
        {
          originalTxHash: freshHash,
          envelopeXdr: freshTx.toXDR(),
          submittedAt: now - 10_000, // only 10s old (< 60s threshold)
        },
        {
          originalTxHash: confirmedHash,
          envelopeXdr: confirmedTx.toXDR(),
          submittedAt: now - 120_000, // old enough, but already confirmed on Horizon
        },
        {
          originalTxHash: stuckHash,
          envelopeXdr: stuckTx.toXDR(),
          submittedAt: now - 120_000, // stuck > 60s and 404 on Horizon -> bump!
          organizationId: 5,
        },
      ],
      feeSourceKeypair,
      {
        pendingThresholdMs: 60_000,
        maxFeeStroops: 2_000,
        now,
        recordAudit: async (entry) => {
          recordedLinks.push({
            originalTxHash: entry.originalTxHash,
            bumpTxHash: entry.bumpTxHash,
          });
          return entry;
        },
      }
    );

    expect(report.skipped).toEqual([
      { originalTxHash: freshHash, reason: 'below_threshold' },
      { originalTxHash: confirmedHash, reason: 'already_confirmed' },
    ]);
    expect(report.failed).toHaveLength(0);
    expect(report.bumped).toHaveLength(1);
    expect(report.bumped[0].originalTxHash).toBe(stuckHash);
    // Horizon feeStats p90 was 500 stroops (within 2,000 max cap and > 2x 100)
    expect(report.bumped[0].bumpedPerOpFeeStroops).toBe(500);
    expect(recordedLinks).toEqual([
      { originalTxHash: stuckHash, bumpTxHash: report.bumped[0].bumpTxHash },
    ]);
  });
});
