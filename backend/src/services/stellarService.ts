import {
  Account,
  Horizon,
  Networks,
  Keypair,
  TransactionBuilder,
  Operation,
  Asset,
  Transaction,
  FeeBumpTransaction,
  xdr,
  Memo,
  AuthClawbackEnabledFlag,
  AuthRevocableFlag,
  Signer,
  SignerKey,
  StrKey,
} from '@stellar/stellar-sdk';
import axios from 'axios';
import { context, trace, SpanStatusCode } from '@opentelemetry/api';
import { withRetry } from '../utils/retry.js';
import {
  stellarTransactionsTotal,
  stellarConfirmationTime,
  stellarFeeConsumed,
} from '../utils/metrics.js';
import { circuitBreakerService, CircuitOpenError } from './circuitBreakerService.js';

/**
 * Classifies whether a thrown error represents a Stellar infrastructure
 * failure (counts towards the circuit breaker threshold) or an
 * application-level rejection such as `tx_failed` / `tx_bad_seq` which the
 * circuit breaker must ignore (issue #1026).
 */
export function isStellarInfrastructureFailure(err: unknown): boolean {
  if (err instanceof CircuitOpenError) return false;
  const anyErr = err as { response?: { status?: number } };
  const status = anyErr?.response?.status;
  if (typeof status === 'number') {
    // Rate limiting and server-side errors are infrastructure problems;
    // 4xx rejections are valid Horizon responses about the transaction.
    return status === 429 || status >= 500;
  }
  // No HTTP response at all → network-level failure (DNS, connect, timeout…)
  return true;
}

export interface TransactionResult {
  hash: string;
  ledger: number;
  success: boolean;
  resultXdr?: string;
}

export interface SimulationResult {
  success: boolean;
  error?: string;
  errorCode?: string;
  errorMessage?: string;
  operationsResults?: Array<{
    code: string;
    message: string;
  }>;
  feeCharged?: string;
  minFeeRequired?: string;
  latestLedger?: number;
}

export class SimulationError extends Error {
  constructor(
    message: string,
    public readonly simulationResult?: SimulationResult
  ) {
    super(message);
    this.name = 'SimulationError';
  }
}

export class FeeBumpLimitError extends Error {
  constructor(
    message: string,
    public readonly requestedFeeStroops: number,
    public readonly maxFeeStroops: number
  ) {
    super(message);
    this.name = 'FeeBumpLimitError';
  }
}

export const DEFAULT_MAX_FEE_BUMP_STROOPS = 100_000;
export const DEFAULT_STUCK_THRESHOLD_MS = 60_000;
export const DEFAULT_FEE_BUMP_MULTIPLIER = 2;

export interface FeeBumpOptions {
  /** Explicit per-operation fee in stroops (must be > inner per-op fee and <= maxFeeStroops). */
  newFeeStroops?: number;
  /** Maximum allowed per-operation fee in stroops (defaults to STELLAR_FEE_BUMP_MAX_FEE_STROOPS or 100,000). */
  maxFeeStroops?: number;
  /** Multiplier applied to inner per-operation fee when newFeeStroops is omitted (default 2). */
  multiplier?: number;
  /** Optional network fee suggestion (e.g. Horizon fee_stats p90) in stroops. */
  suggestedNetworkFeeStroops?: number;
  /** Reason stored in the fee-bump audit record. */
  reason?: string;
  /** Optional organization id stored in audit metadata. */
  organizationId?: number;
  /** Optional audit callback linking originalTxHash to the submitted bump tx. */
  recordAudit?: (entry: FeeBumpAuditLink) => Promise<unknown>;
}

export interface FeeBumpAuditLink {
  originalTxHash: string;
  bumpTxHash: string;
  ledger: number;
  envelopeXdr: string;
  resultXdr: string;
  feeSource: string;
  originalFeeStroops: number;
  bumpedFeeStroops: number;
  operationCount: number;
  successful: boolean;
  reason?: string;
  organizationId?: number;
}

export interface BuiltFeeBump {
  feeBumpTx: FeeBumpTransaction;
  originalTxHash: string;
  bumpTxHash: string;
  originalFeeStroops: number;
  bumpedPerOpFeeStroops: number;
  bumpedTotalFeeStroops: number;
}

export interface FeeBumpSubmissionResult extends TransactionResult {
  originalTxHash: string;
  bumpTxHash: string;
  originalFeeStroops: number;
  bumpedPerOpFeeStroops: number;
  bumpedTotalFeeStroops: number;
  feeSource: string;
  auditRecord?: unknown;
}

export interface PendingTransactionCandidate {
  originalTxHash?: string;
  envelopeXdr: string;
  submittedAt: Date | string | number;
  organizationId?: number;
  reason?: string;
}

export interface StuckTransactionBumpReport {
  bumped: FeeBumpSubmissionResult[];
  skipped: Array<{
    originalTxHash: string;
    reason: 'below_threshold' | 'already_confirmed';
  }>;
  failed: Array<{
    originalTxHash: string;
    error: string;
  }>;
}

export interface MultiSigConfig {
  signers: Array<{
    publicKey: string;
    weight: number;
  }>;
  threshold: number;
  lowThreshold?: number;
  medThreshold?: number;
  highThreshold?: number;
  masterWeight?: number;
}

export class StellarService {
  private static server: Horizon.Server | null = null;
  private static network: string | null = null;

  static getServer(): Horizon.Server {
    if (!this.server) {
      const url = process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org';
      this.server = new Horizon.Server(url);
    }
    return this.server;
  }

  static getNetworkPassphrase(): string {
    if (!this.network) {
      this.network = process.env.STELLAR_NETWORK === 'public' ? Networks.PUBLIC : Networks.TESTNET;
    }
    return this.network;
  }

  static resetServer(): void {
    this.server = null;
    this.network = null;
  }

  static async loadAccount(publicKey: string): Promise<Horizon.AccountResponse> {
    const server = this.getServer();
    return circuitBreakerService.execute(
      'stellar-api',
      () => withRetry(() => server.loadAccount(publicKey)),
      { isInfrastructureFailure: isStellarInfrastructureFailure },
    );
  }

  static async getSequenceNumber(publicKey: string): Promise<string> {
    const account = await this.loadAccount(publicKey);
    return account.sequenceNumber();
  }

  static async buildTransaction(
    sourcePublicKey: string,
    operations: xdr.Operation[],
    options: {
      fee?: string;
      timeout?: number;
      memo?: Memo;
    } = {}
  ): Promise<TransactionBuilder> {
    const server = this.getServer();
    const networkPassphrase = this.getNetworkPassphrase();
    const account = await server.loadAccount(sourcePublicKey);

    const builder = new TransactionBuilder(account, {
      fee: options.fee || '100',
      networkPassphrase,
    });

    operations.forEach((op) => builder.addOperation(op));

    if (options.memo) {
      builder.addMemo(options.memo);
    }

    builder.setTimeout(options.timeout || 30);

    return builder;
  }

  static async createPaymentTransaction(
    sourceKeypair: Keypair,
    destinationPublicKey: string,
    amount: string,
    asset: Asset = Asset.native(),
    options: {
      fee?: string;
      timeout?: number;
      memo?: Memo;
    } = {}
  ): Promise<Transaction> {
    const builder = await this.buildTransaction(
      sourceKeypair.publicKey(),
      [
        Operation.payment({
          destination: destinationPublicKey,
          asset,
          amount,
        }),
      ],
      options
    );

    return builder.build();
  }

  static signTransaction(transaction: Transaction, ...signers: Keypair[]): Transaction {
    signers.forEach((signer) => transaction.sign(signer));
    return transaction;
  }

  static async submitTransaction(
    transaction: Transaction | FeeBumpTransaction
  ): Promise<TransactionResult> {
    const server = this.getServer();
    const tracer = trace.getTracer('payd-backend');

    const opCount =
      transaction instanceof FeeBumpTransaction
        ? transaction.innerTransaction.operations.length
        : transaction.operations.length;

    const span = tracer.startSpan('stellar.submitTransaction', {
      attributes: {
        'stellar.operation_count': opCount,
        'stellar.fee': transaction.fee,
        'stellar.is_fee_bump': transaction instanceof FeeBumpTransaction,
      },
    });

    const startTime = Date.now();

    try {
      const result = await context.with(trace.setSpan(context.active(), span), async () => {
        return circuitBreakerService.execute(
          'stellar-api',
          () => withRetry(() => server.submitTransaction(transaction)),
          { isInfrastructureFailure: isStellarInfrastructureFailure },
        );
      });

      const confirmationSec = (Date.now() - startTime) / 1000;

      span.setStatus({ code: SpanStatusCode.OK });
      span.setAttributes({
        'stellar.tx_hash': result.hash,
        'stellar.ledger': result.ledger,
        'stellar.confirmation_time_ms': Date.now() - startTime,
      });

      stellarTransactionsTotal.inc({
        type: 'payment',
        outcome: 'success',
        tenant: '',
        payment_type: '',
        asset_type: '',
      });
      stellarConfirmationTime.observe(
        { type: 'payment', tenant: '', payment_type: '', asset_type: '' },
        confirmationSec
      );
      stellarFeeConsumed.observe(
        { type: 'payment', tenant: '', payment_type: '', asset_type: '' },
        parseInt(transaction.fee || '100', 10)
      );

      return {
        hash: result.hash,
        ledger: result.ledger,
        success: true,
        resultXdr: result.result_xdr,
      };
    } catch (error: any) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
      span.recordException(error);

      stellarTransactionsTotal.inc({
        type: 'payment',
        outcome: error.message?.includes('timeout') ? 'timeout' : 'failed',
        tenant: '',
        payment_type: '',
        asset_type: '',
      });

      const resultXdr = error.response?.data?.extras?.result_xdr;

      // Surface circuit-open rejections untouched so callers can map them to
      // a 503 with Retry-After instead of an opaque transaction failure.
      if (error instanceof CircuitOpenError) {
        throw error;
      }

      throw new Error(
        `Transaction submission failed: ${error.message}${resultXdr ? ` - Result XDR: ${resultXdr}` : ''}`
      );
    } finally {
      span.end();
    }
  }

  static async simulateTransaction(transaction: Transaction): Promise<SimulationResult> {
    const horizonUrl = process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org';
    const tracer = trace.getTracer('payd-backend');

    const span = tracer.startSpan('stellar.simulateTransaction', {
      attributes: {
        'stellar.operation_count': transaction.operations.length,
      },
    });

    try {
      const txXdr = transaction.toXDR();

      const response = await circuitBreakerService.execute(
        'stellar-api',
        () =>
          axios.post(`${horizonUrl}/transactions`, { tx: txXdr }, {
            headers: { 'Content-Type': 'application/json' },
          }),
        { isInfrastructureFailure: isStellarInfrastructureFailure },
      );

      const data = response.data;
      const latestLedger = data.latest_ledger;

      span.setAttributes({ 'stellar.latest_ledger': latestLedger ?? 0 });

      if (data.error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: data.error });
        return {
          success: false,
          error: data.error,
          errorCode: 'tx_sim_failed',
          errorMessage: data.error,
          latestLedger,
        };
      }

      if (data.result) {
        const resultXdr = data.result;
        const txResult = xdr.TransactionResult.fromXDR(resultXdr, 'base64');
        const operations = txResult.result().results();

        const operationResults: Array<{ code: string; message: string }> = [];
        let hasFailedOp = false;

        for (const opResult of operations) {
          const opValue = opResult.value();
          if (opValue) {
            const switchValue = (opValue as any).switch?.();
            const code = switchValue?.name || 'op_success';
            const message = switchValue?.name || 'Success';
            operationResults.push({ code, message });

            if (code !== 'op_success') {
              hasFailedOp = true;
            }
          }
        }

        if (hasFailedOp) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: 'One or more operations failed' });
          return {
            success: false,
            errorCode: 'ops_failed',
            errorMessage: 'One or more operations failed during simulation',
            operationsResults: operationResults,
            latestLedger,
          };
        }

        span.setStatus({ code: SpanStatusCode.OK });
        return {
          success: true,
          operationsResults: operationResults,
          feeCharged: data.fee_charged || '100',
          latestLedger,
        };
      }

      span.setStatus({ code: SpanStatusCode.OK });
      return {
        success: true,
        latestLedger,
      };
    } catch (error: any) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
      span.recordException(error);

      const errorMessage = error.response?.data?.error || error.message;

      if (error.response?.data?.extras?.result_codes) {
        const resultCodes = error.response.data.extras.result_codes;
        return {
          success: false,
          error: resultCodes.operations?.join(', ') || resultCodes.transaction || 'Unknown error',
          errorCode: resultCodes.transaction || 'tx_sim_failed',
          errorMessage: `Simulation failed: ${resultCodes.operations?.join(', ') || resultCodes.transaction || errorMessage}`,
        };
      }

      return {
        success: false,
        error: errorMessage,
        errorCode: 'simulation_error',
        errorMessage: `Simulation error: ${errorMessage}`,
      };
    } finally {
      span.end();
    }
  }

  static async simulateAndSubmit(transaction: Transaction): Promise<TransactionResult> {
    const simulation = await this.simulateTransaction(transaction);

    if (!simulation.success) {
      throw new SimulationError(
        `Transaction simulation failed: ${simulation.errorMessage}`,
        simulation
      );
    }

    return this.submitTransaction(transaction);
  }

  static async setupMultiSig(
    sourceKeypair: Keypair,
    config: MultiSigConfig,
    options: {
      fee?: string;
      timeout?: number;
    } = {}
  ): Promise<Transaction> {
    const lowT = config.lowThreshold ?? config.threshold;
    const medT = config.medThreshold ?? config.threshold;
    const highT = config.highThreshold ?? config.threshold;
    const mw =
      config.masterWeight ??
      config.signers.find((s) => s.publicKey === sourceKeypair.publicKey())?.weight ??
      1;

    const builder = await this.buildTransaction(
      sourceKeypair.publicKey(),
      [
        Operation.setOptions({
          masterWeight: mw,
          lowThreshold: lowT,
          medThreshold: medT,
          highThreshold: highT,
          signer: undefined,
        }),
        ...config.signers
          .filter((s) => s.publicKey !== sourceKeypair.publicKey())
          .map((signer) =>
            Operation.setOptions({
              signer: {
                ed25519PublicKey: signer.publicKey,
                weight: signer.weight,
              },
            })
          ),
      ],
      options
    );

    return builder.build();
  }

  static async removeSigner(
    sourceKeypair: Keypair,
    signerPublicKey: string,
    options: {
      fee?: string;
      timeout?: number;
    } = {}
  ): Promise<Transaction> {
    return this.addSigner(sourceKeypair, signerPublicKey, 0, options);
  }

  static async getAccountThresholds(publicKey: string): Promise<{
    lowThreshold: number;
    medThreshold: number;
    highThreshold: number;
    masterWeight: number;
  }> {
    const account = await this.loadAccount(publicKey);
    const masterSigner = account.signers.find((s: any) => s.key === publicKey);
    return {
      lowThreshold: account.thresholds.low_threshold,
      medThreshold: account.thresholds.med_threshold,
      highThreshold: account.thresholds.high_threshold,
      masterWeight: masterSigner?.weight ?? 0,
    };
  }

  static async addSigner(
    sourceKeypair: Keypair,
    signerPublicKey: string,
    weight: number,
    options: {
      fee?: string;
      timeout?: number;
    } = {}
  ): Promise<Transaction> {
    const builder = await this.buildTransaction(
      sourceKeypair.publicKey(),
      [
        Operation.setOptions({
          signer: {
            ed25519PublicKey: signerPublicKey,
            weight,
          },
        }),
      ],
      options
    );

    return builder.build();
  }

  static async setAccountThresholds(
    sourceKeypair: Keypair,
    thresholds: {
      low?: number;
      med?: number;
      high?: number;
      masterWeight?: number;
    },
    options: {
      fee?: string;
      timeout?: number;
    } = {}
  ): Promise<Transaction> {
    const builder = await this.buildTransaction(
      sourceKeypair.publicKey(),
      [
        Operation.setOptions({
          lowThreshold: thresholds.low,
          medThreshold: thresholds.med,
          highThreshold: thresholds.high,
          masterWeight: thresholds.masterWeight,
        }),
      ],
      options
    );

    return builder.build();
  }

  static async buildTransactionWithCustomSequence(
    sourcePublicKey: string,
    sequenceNumber: string,
    operations: xdr.Operation[],
    options: {
      fee?: string;
      timeout?: number;
      memo?: Memo;
    } = {}
  ): Promise<Transaction> {
    const server = this.getServer();
    const networkPassphrase = this.getNetworkPassphrase();

    const account = await server.loadAccount(sourcePublicKey);
    const customAccount = new Account(sourcePublicKey, sequenceNumber);

    const builder = new TransactionBuilder(customAccount, {
      fee: options.fee || '100',
      networkPassphrase,
    });

    operations.forEach((op) => builder.addOperation(op));

    if (options.memo) {
      builder.addMemo(options.memo);
    }

    builder.setTimeout(options.timeout || 30);

    return builder.build();
  }

  static verifySignature(transaction: Transaction, publicKey: string): boolean {
    const rawSig = transaction.signatures.find((sig) => {
      const keypair = Keypair.fromPublicKey(publicKey);
      return sig.hint().toString('base64') === keypair.signatureHint().toString('base64');
    });
    return !!rawSig;
  }

  static getTransactionHash(transaction: Transaction): string {
    return transaction.hash().toString('hex');
  }

  static transactionFromXDR(xdrBase64: string): Transaction {
    return new Transaction(xdrBase64, this.getNetworkPassphrase());
  }

  static async getAccountSigners(publicKey: string): Promise<any[]> {
    const server = this.getServer();
    const account = await server.loadAccount(publicKey);
    return account.signers;
  }

  static async checkAccountExists(publicKey: string): Promise<boolean> {
    try {
      await this.loadAccount(publicKey);
      return true;
    } catch (error) {
      return false;
    }
  }

  static generateTestnetKeypair(): Keypair {
    return Keypair.random();
  }

  static parseError(error: any): {
    type: string;
    code?: string;
    message: string;
    resultXdr?: string;
  } {
    if (error.response?.data) {
      const data = error.response.data;
      return {
        type: data.type || 'HorizonError',
        code: data.status,
        message: data.title || error.message,
        resultXdr: data.extras?.result_xdr,
      };
    }
    return {
      type: 'UnknownError',
      message: error.message || 'Unknown error occurred',
    };
  }

  /**
   * Resolve configured max fee per operation (stroops) for fee-bump transactions.
   */
  static getMaxFeeBumpStroops(override?: number): number {
    if (override !== undefined) {
      if (!Number.isInteger(override) || override <= 0) {
        throw new Error('maxFeeStroops must be a positive integer');
      }
      return override;
    }
    const envVal = parseInt(process.env.STELLAR_FEE_BUMP_MAX_FEE_STROOPS || '', 10);
    return Number.isInteger(envVal) && envVal > 0 ? envVal : DEFAULT_MAX_FEE_BUMP_STROOPS;
  }

  /**
   * Resolve configured stuck-transaction pending threshold (ms).
   */
  static getStuckPendingThresholdMs(override?: number): number {
    if (override !== undefined) {
      if (!Number.isFinite(override) || override < 0) {
        throw new Error('pendingThresholdMs must be a non-negative finite number');
      }
      return override;
    }
    const envVal = parseInt(process.env.STELLAR_FEE_BUMP_PENDING_THRESHOLD_MS || '', 10);
    return Number.isInteger(envVal) && envVal >= 0 ? envVal : DEFAULT_STUCK_THRESHOLD_MS;
  }

  /**
   * Compute a valid per-operation fee for a fee-bump wrapping `innerTx`,
   * strictly enforcing `maxFeeStroops`.
   */
  static calculateBumpFeeStroops(
    innerTx: Transaction,
    options: Pick<
      FeeBumpOptions,
      'newFeeStroops' | 'maxFeeStroops' | 'multiplier' | 'suggestedNetworkFeeStroops'
    > = {}
  ): number {
    const maxFee = this.getMaxFeeBumpStroops(options.maxFeeStroops);
    const opCount = Math.max(1, innerTx.operations.length);
    const innerTotalFee = parseInt(innerTx.fee || '100', 10);
    const innerPerOpFee = Math.ceil(innerTotalFee / opCount);

    if (options.newFeeStroops !== undefined) {
      if (!Number.isInteger(options.newFeeStroops) || options.newFeeStroops <= 0) {
        throw new Error('newFeeStroops must be a positive integer');
      }
      if (options.newFeeStroops > maxFee) {
        throw new FeeBumpLimitError(
          `Requested fee-bump fee (${options.newFeeStroops} stroops/op) exceeds max configured fee (${maxFee} stroops/op)`,
          options.newFeeStroops,
          maxFee
        );
      }
      if (options.newFeeStroops <= innerPerOpFee) {
        throw new Error(
          `Requested fee-bump fee (${options.newFeeStroops} stroops/op) must exceed inner transaction fee (${innerPerOpFee} stroops/op)`
        );
      }
      return options.newFeeStroops;
    }

    if (innerPerOpFee >= maxFee) {
      throw new FeeBumpLimitError(
        `Inner transaction fee (${innerPerOpFee} stroops/op) is already at or above max fee-bump cap (${maxFee} stroops/op)`,
        innerPerOpFee,
        maxFee
      );
    }

    const envMultiplier = parseFloat(process.env.STELLAR_FEE_BUMP_MULTIPLIER || '');
    const multiplier =
      options.multiplier ??
      (Number.isFinite(envMultiplier) && envMultiplier > 1
        ? envMultiplier
        : DEFAULT_FEE_BUMP_MULTIPLIER);

    const multiplied = Math.ceil(innerPerOpFee * multiplier);
    const networkSuggested =
      options.suggestedNetworkFeeStroops !== undefined &&
      Number.isFinite(options.suggestedNetworkFeeStroops) &&
      options.suggestedNetworkFeeStroops > 0
        ? Math.ceil(options.suggestedNetworkFeeStroops)
        : 0;

    const target = Math.max(multiplied, networkSuggested, innerPerOpFee + 1);
    return Math.min(target, maxFee);
  }

  /**
   * Build and sign a Stellar FeeBumpTransaction wrapping an existing inner Transaction.
   */
  static buildFeeBumpTransaction(
    innerTxOrXdr: Transaction | string,
    feeSourceKeypair: Keypair,
    options: FeeBumpOptions = {}
  ): BuiltFeeBump {
    const networkPassphrase = this.getNetworkPassphrase();
    let innerTx: Transaction;

    if (typeof innerTxOrXdr === 'string') {
      const parsed = TransactionBuilder.fromXDR(innerTxOrXdr, networkPassphrase);
      if (parsed instanceof FeeBumpTransaction) {
        throw new Error('Cannot wrap an existing FeeBumpTransaction inside another FeeBumpTransaction');
      }
      innerTx = parsed;
    } else {
      innerTx = innerTxOrXdr;
    }

    const bumpedPerOpFeeStroops = this.calculateBumpFeeStroops(innerTx, options);
    const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
      feeSourceKeypair,
      String(bumpedPerOpFeeStroops),
      innerTx,
      networkPassphrase
    );
    feeBumpTx.sign(feeSourceKeypair);

    return {
      feeBumpTx,
      originalTxHash: innerTx.hash().toString('hex'),
      bumpTxHash: feeBumpTx.hash().toString('hex'),
      originalFeeStroops: parseInt(innerTx.fee || '0', 10),
      bumpedPerOpFeeStroops,
      bumpedTotalFeeStroops: parseInt(feeBumpTx.fee || '0', 10),
    };
  }

  /**
   * Build, sign, submit a fee-bump transaction to Horizon, and link the original
   * transaction hash to the bump transaction in the audit log.
   */
  static async submitFeeBumpTransaction(
    innerTxOrXdr: Transaction | string,
    feeSourceKeypair: Keypair,
    options: FeeBumpOptions = {}
  ): Promise<FeeBumpSubmissionResult> {
    const built = this.buildFeeBumpTransaction(innerTxOrXdr, feeSourceKeypair, options);
    const submission = await this.submitTransaction(built.feeBumpTx);

    const auditLink: FeeBumpAuditLink = {
      originalTxHash: built.originalTxHash,
      bumpTxHash: submission.hash || built.bumpTxHash,
      ledger: submission.ledger,
      envelopeXdr: built.feeBumpTx.toXDR(),
      resultXdr: submission.resultXdr || '',
      feeSource: feeSourceKeypair.publicKey(),
      originalFeeStroops: built.originalFeeStroops,
      bumpedFeeStroops: built.bumpedTotalFeeStroops,
      operationCount: built.feeBumpTx.innerTransaction.operations.length,
      successful: submission.success,
      reason: options.reason ?? 'stuck_transaction_fee_bump',
      organizationId: options.organizationId,
    };

    let auditRecord: unknown;
    if (options.recordAudit) {
      auditRecord = await options.recordAudit(auditLink);
    }

    return {
      ...submission,
      originalTxHash: built.originalTxHash,
      bumpTxHash: auditLink.bumpTxHash,
      originalFeeStroops: built.originalFeeStroops,
      bumpedPerOpFeeStroops: built.bumpedPerOpFeeStroops,
      bumpedTotalFeeStroops: built.bumpedTotalFeeStroops,
      feeSource: feeSourceKeypair.publicKey(),
      auditRecord,
    };
  }

  /**
   * Worker/admin path: inspect pending transactions, skip those still within the
   * pending threshold or already confirmed on Horizon, and fee-bump stuck ones.
   */
  static async bumpStuckTransactions(
    candidates: PendingTransactionCandidate[],
    feeSourceKeypair: Keypair,
    options: FeeBumpOptions & {
      pendingThresholdMs?: number;
      now?: number;
    } = {}
  ): Promise<StuckTransactionBumpReport> {
    const thresholdMs = this.getStuckPendingThresholdMs(options.pendingThresholdMs);
    const now = options.now ?? Date.now();
    const server = this.getServer();

    // Best-effort network fee lookup from Horizon fee_stats
    let suggestedNetworkFeeStroops = options.suggestedNetworkFeeStroops;
    if (suggestedNetworkFeeStroops === undefined && typeof (server as any).feeStats === 'function') {
      try {
        const stats = await (server as any).feeStats();
        const p90 = parseInt(stats?.fee_charged?.p90 ?? stats?.max_fee?.p90 ?? '', 10);
        if (Number.isInteger(p90) && p90 > 0) {
          suggestedNetworkFeeStroops = p90;
        }
      } catch {
        // Fall back to multiplier-based bump when feeStats is unavailable
      }
    }

    const report: StuckTransactionBumpReport = {
      bumped: [],
      skipped: [],
      failed: [],
    };

    for (const candidate of candidates) {
      let innerTx: Transaction;
      try {
        const parsed = TransactionBuilder.fromXDR(
          candidate.envelopeXdr,
          this.getNetworkPassphrase()
        );
        if (parsed instanceof FeeBumpTransaction) {
          throw new Error('Candidate XDR is already a FeeBumpTransaction');
        }
        innerTx = parsed;
      } catch (err) {
        report.failed.push({
          originalTxHash: candidate.originalTxHash ?? 'unknown',
          error: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      const originalTxHash = candidate.originalTxHash ?? innerTx.hash().toString('hex');
      const submittedAtMs =
        candidate.submittedAt instanceof Date
          ? candidate.submittedAt.getTime()
          : typeof candidate.submittedAt === 'number'
            ? candidate.submittedAt
            : Date.parse(candidate.submittedAt);

      if (!Number.isFinite(submittedAtMs) || now - submittedAtMs < thresholdMs) {
        report.skipped.push({ originalTxHash, reason: 'below_threshold' });
        continue;
      }

      // Check Horizon: if the original tx is already on-chain, skip bumping
      let alreadyConfirmed = false;
      try {
        await server.transactions().transaction(originalTxHash).call();
        alreadyConfirmed = true;
      } catch (err: any) {
        const status = err?.response?.status ?? err?.status;
        if (status !== undefined && status !== 404) {
          report.failed.push({
            originalTxHash,
            error: `Horizon lookup failed: ${err instanceof Error ? err.message : String(err)}`,
          });
          continue;
        }
      }

      if (alreadyConfirmed) {
        report.skipped.push({ originalTxHash, reason: 'already_confirmed' });
        continue;
      }

      try {
        const bumped = await this.submitFeeBumpTransaction(innerTx, feeSourceKeypair, {
          ...options,
          suggestedNetworkFeeStroops,
          reason: candidate.reason ?? options.reason ?? 'stuck_transaction_worker_bump',
          organizationId: candidate.organizationId ?? options.organizationId,
        });
        report.bumped.push(bumped);
      } catch (err) {
        report.failed.push({
          originalTxHash,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return report;
  }
}
