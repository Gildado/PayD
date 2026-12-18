import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}




export const ContractError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"NotInitialized"},
  3: {message:"Unauthorized"},
  4: {message:"EmptyBatch"},
  5: {message:"BatchTooLarge"},
  6: {message:"InvalidAmount"},
  7: {message:"AmountOverflow"},
  8: {message:"SequenceMismatch"},
  9: {message:"BatchNotFound"},
  10: {message:"DailyLimitExceeded"},
  11: {message:"WeeklyLimitExceeded"},
  12: {message:"MonthlyLimitExceeded"},
  13: {message:"InvalidLimitConfig"},
  /**
   * Payment is not in a Failed state, so no refund is available.
   */
  14: {message:"RefundNotAvailable"},
  /**
   * Payment has already been refunded; cannot refund twice.
   */
  15: {message:"AlreadyRefunded"},
  /**
   * No PaymentEntry found for the given (batch_id, payment_index).
   */
  16: {message:"PaymentNotFound"},
  /**
   * Contract is paused — all payment operations are suspended.
   */
  17: {message:"ContractPaused"},
  /**
   * Sender already executed a batch in this ledger sequence.
   */
  18: {message:"LedgerReplayDetected"},
  /**
   * Scheduled batch does not exist or has expired.
   */
  19: {message:"ScheduledBatchNotFound"},
  /**
   * Scheduled batch cannot be executed yet — target ledger not reached.
   */
  20: {message:"ScheduledBatchNotReady"},
  /**
   * Scheduled batch has already been executed or cancelled.
   */
  21: {message:"ScheduledBatchConsumed"},
  /**
   * Only the original sender may cancel a scheduled batch.
   */
  22: {message:"ScheduledBatchUnauthorized"},
  /**
   * Throttle configuration is outside supported contract bounds.
   */
  23: {message:"InvalidThrottleConfig"},
  /**
   * Sender submitted another batch before the configured throttle gap elapsed.
   */
  24: {message:"ThrottleLimitExceeded"},
  /**
   * Fee estimation inputs are invalid.
   */
  25: {message:"InvalidFeeConfig"},
  /**
   * Auto-refund transfer failed or configuration is invalid.
   */
  26: {message:"AutoRefundFailed"},
  /**
   * Refund threshold or amount is invalid (zero or negative).
   */
  27: {message:"RefundThresholdInvalid"},
  /**
   * Auto-refund is not configured yet.
   */
  28: {message:"RefundConfigNotSet"},
  /**
   * Balance is above threshold — no refund needed.
   */
  29: {message:"RefundNotNeeded"},
  /**
   * Caller is not the proposed admin for the transfer.
   */
  30: {message:"NotProposedAdmin"},
  /**
   * No pending admin transfer to cancel.
   */
  31: {message:"NoPendingAdminTransfer"},
  32: {message:"UpgradeVersionUnchanged"},
  33: {message:"AdminTransferExpired"}
}





























export interface PaymentOp {
  amount: i128;
  category: string;
  recipient: string;
}


export interface BatchRecord {
  fail_count: u32;
  sender: string;
  status: string;
  success_count: u32;
  token: string;
  /**
 * Exact sum of positive amounts for failed payments that were actually
 * pulled from the sender into the contract.  Payments with amount ≤ 0
 * contribute 0 (no funds were ever pulled for them).
 */
total_failed_amount: i128;
  /**
 * Cumulative amount refunded to the sender so far.  After batch execution
 * this equals `total_failed_amount` (immediate refund).  `refund_failed_payment`
 * increments this further for any deferred refunds.
 */
total_refunded: i128;
  total_sent: i128;
}


/**
 * Configurable limit tiers per account.
 * A cap value of 0 means "no limit" for that tier.
 */
export interface AccountLimits {
  daily_limit: i128;
  monthly_limit: i128;
  weekly_limit: i128;
}


/**
 * Tracks cumulative spending within each rolling window.
 */
export interface AccountUsage {
  daily_reset_ledger: u32;
  daily_spent: i128;
  monthly_reset_ledger: u32;
  monthly_spent: i128;
  weekly_reset_ledger: u32;
  weekly_spent: i128;
}


/**
 * Network throughput controls applied to every batch submission path.
 */
export interface ThrottleConfig {
  max_batch_size: u32;
  min_ledger_gap: u32;
}


/**
 * Deterministic fee estimate for a payroll batch.
 */
export interface FeeEstimate {
  base_fee_stroops: i128;
  budget_fee_stroops: i128;
  fee_bump_required: boolean;
  operation_count: u32;
  payment_count: u32;
  recommended_fee_stroops: i128;
}

/**
 * Tier identifier used in events.
 */
export enum LimitTier {
  Daily = 0,
  Weekly = 1,
  Monthly = 2,
}

/**
 * Per-payment lifecycle status used by `execute_batch_v2`.
 * 
 * ### State Machine
 * 1. **Pending**: Initial state before any execution (internal to input).
 * 2. **Sent**: Successfully executed payment where funds moved from sender to recipient.
 * 3. **Failed**: Payment skipped due to invalid amount or insufficient funds.
 * The proportional funds are held in the contract account.
 * 4. **Refunded**: A previously `Failed` payment whose funds have been returned
 * to the original sender via `refund_failed_payment`.
 */
export enum PaymentStatus {
  Pending = 0,
  Sent = 1,
  Failed = 2,
  Refunded = 3,
}


/**
 * Individual payment record stored per `(batch_id, payment_index)`.
 * Enables per-payment status queries and targeted manual refunds.
 */
export interface PaymentEntry {
  amount: i128;
  category: string;
  recipient: string;
  status: PaymentStatus;
}

/**
 * Status of a scheduled batch.
 */
export enum ScheduledBatchStatus {
  Pending = 0,
  Executed = 1,
  Cancelled = 2,
}


/**
 * A batch queued for future execution.
 */
export interface ScheduledBatch {
  execute_after_ledger: u32;
  payments: Array<PaymentOp>;
  sender: string;
  status: ScheduledBatchStatus;
  token: string;
}


/**
 * Compressed batch status map: packs payment statuses (2 bits each) into u32 words.
 * Each u32 holds statuses for 16 payments. This reduces storage footprint from
 * O(N) individual keys to a single key per batch for status tracking.
 */
export interface BatchStatusMap {
  payment_count: u32;
  status_words: Array<u32>;
}


/**
 * A single skipped/failed entry reported by `execute_batch_partial`.
 */
export interface FailureEntry {
  amount: i128;
  index: u32;
  reason: string;
}


/**
 * Extended result returned by `execute_batch_partial`.
 */
export interface BatchPartialResult {
  batch_id: u64;
  failures: Array<FailureEntry>;
}


/**
 * Configuration for automatic distribution account re-funding.
 */
export interface RefundConfig {
  distribution_account: string;
  funding_source: string;
  refund_amount: i128;
  threshold: i128;
  token: string;
}


export interface UpgradeRecord {
  admin: string;
  ledger_sequence: u32;
  new_version: string;
  previous_version: string;
  timestamp: u64;
}


export interface PendingAdminTransfer {
  expires_after_ledger: u32;
  proposed: string;
}

export type DataKey = {tag: "Admin", values: void} | {tag: "BatchCount", values: void} | {tag: "Batch", values: readonly [u64]} | {tag: "Sequence", values: void} | {tag: "AcctLimits", values: readonly [string]} | {tag: "AcctUsage", values: readonly [string]} | {tag: "DefaultLimits", values: void} | {tag: "TotalBonusesPaid", values: void} | {tag: "PaymentEntry", values: readonly [u64, u32]} | {tag: "Paused", values: void} | {tag: "LastBatchLedger", values: readonly [string]} | {tag: "ScheduledBatch", values: readonly [u64]} | {tag: "ScheduledBatchCount", values: void} | {tag: "ThrottleConfig", values: void} | {tag: "BatchStatusMap", values: readonly [u64]} | {tag: "RefundConfig", values: void} | {tag: "StateVersion", values: void} | {tag: "PendingAdmin", values: void} | {tag: "ContractVersion", values: void} | {tag: "UpgradeHistory", values: void};

export interface Client {
  /**
   * Construct and simulate a name transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the human-readable contract name (SEP-0034).
   */
  name: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the contract version string (SEP-0034).
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a author transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the contract author / organization (SEP-0034).
   */
  author: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a initialize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initializes the contract with an admin and default maintenance settings.
   */
  initialize: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a deployed_version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  deployed_version: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a upgrade_history transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  upgrade_history: (options?: MethodOptions) => Promise<AssembledTransaction<Array<UpgradeRecord>>>

  /**
   * Construct and simulate a mark_upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  mark_upgrade: ({new_version}: {new_version: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Transfers the admin role to `new_admin`.
   */
  set_admin: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a propose_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Proposes a new admin for the two-step admin transfer.
   * Stores `new_admin` as `PendingAdmin`. Only the current admin may call this.
   */
  propose_admin_transfer: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a accept_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Accepts a pending admin transfer. Only the proposed admin may call this.
   * Updates the `Admin` to the caller, removes `PendingAdmin`, and extends core TTL.
   */
  accept_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a pending admin transfer. Only the current admin may call this.
   * Removes `PendingAdmin` from storage.
   */
  cancel_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pending_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the currently proposed admin, if any.
   */
  get_pending_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_pending_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the full pending admin transfer record including expiry sequence.
   */
  get_pending_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Option<PendingAdminTransfer>>>

  /**
   * Construct and simulate a bump_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Extends TTL for critical contract state to reduce archival risk.
   */
  bump_ttl: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pause or unpause the contract. When paused, all `execute_batch*`
   * operations are rejected with `ContractPaused`. Administrative
   * functions (set_admin, set_limits, bump_ttl) remain available.
   * 
   * Only the current admin (multi-sig administrator) may call this.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns `true` if the contract is currently paused.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a set_default_limits transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set default limits applied to all accounts that don't have overrides.
   * A cap of 0 means "unlimited" for that tier.
   */
  set_default_limits: ({daily, weekly, monthly}: {daily: i128, weekly: i128, monthly: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_account_limits transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Override limits for a specific trusted account.
   * A cap of 0 means "unlimited" for that tier.
   */
  set_account_limits: ({account, daily, weekly, monthly}: {account: string, daily: i128, weekly: i128, monthly: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a remove_account_limits transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Remove per-account overrides so the account falls back to default limits.
   */
  remove_account_limits: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_account_limits transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Query the effective limits for an account (per-account override or defaults).
   */
  get_account_limits: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<AccountLimits>>

  /**
   * Construct and simulate a get_account_usage transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Query the current usage counters for an account.
   */
  get_account_usage: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<AccountUsage>>

  /**
   * Construct and simulate a set_throttle_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets global on-chain throttling for batch submissions.
   * 
   * `max_batch_size` caps the number of payments per batch and may not exceed
   * the protocol safety ceiling of 100. `min_ledger_gap` controls how many
   * ledgers must separate two batches from the same sender.
   */
  set_throttle_config: ({max_batch_size, min_ledger_gap}: {max_batch_size: u32, min_ledger_gap: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_throttle_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the active throttling configuration.
   */
  get_throttle_config: (options?: MethodOptions) => Promise<AssembledTransaction<ThrottleConfig>>

  /**
   * Construct and simulate a set_refund_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configures automatic re-funding for a distribution account.
   * When the distribution account's token balance drops below `threshold`,
   * `check_and_refund` will transfer `refund_amount` from `funding_source`.
   */
  set_refund_config: ({distribution_account, funding_source, token, threshold, refund_amount}: {distribution_account: string, funding_source: string, token: string, threshold: i128, refund_amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_refund_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current auto-refund configuration, if set.
   */
  get_refund_config: (options?: MethodOptions) => Promise<AssembledTransaction<Result<RefundConfig>>>

  /**
   * Construct and simulate a remove_refund_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes the auto-refund configuration.
   */
  remove_refund_config: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a check_and_refund transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Checks the distribution account balance and transfers `refund_amount`
   * from the funding source if the balance is below the configured threshold.
   * The funding source must authorize the transfer.
   * 
   * Returns the amount transferred (0 if no refund was needed).
   */
  check_and_refund: (options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a archive_batch_statuses transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Archives a batch's individual PaymentEntry records into a compressed
   * status map. This reduces the storage footprint from N individual keys
   * to a single key holding a bit-packed status vector.
   * 
   * Call this after a batch is fully processed and all refunds are complete.
   * Individual PaymentEntry keys are removed after archival.
   */
  archive_batch_statuses: ({batch_id}: {batch_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<BatchStatusMap>>>

  /**
   * Construct and simulate a get_archived_status transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Reads a payment status from a compressed batch status map.
   * Returns the PaymentStatus for the given payment index.
   */
  get_archived_status: ({batch_id, payment_index}: {batch_id: u64, payment_index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<PaymentStatus>>>

  /**
   * Construct and simulate a get_batch_status_map transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the compressed batch status map for a given batch.
   */
  get_batch_status_map: ({batch_id}: {batch_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<BatchStatusMap>>>

  /**
   * Construct and simulate a reduce_batch_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Reduces TTL on old batch records to free storage sooner.
   * Call periodically for batches older than the active window.
   */
  reduce_batch_ttl: ({batch_id}: {batch_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a estimate_batch_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Estimates the fee budget for a batch using an externally supplied
   * current base fee from Horizon or transaction simulation.
   * 
   * The contract cannot fetch Horizon data on-chain, so callers pass the
   * observed base fee in stroops. The estimate includes one batch overhead
   * operation plus one operation per payment.
   */
  estimate_batch_fee: ({payment_count, base_fee_stroops, fee_bump_required}: {payment_count: u32, base_fee_stroops: i128, fee_bump_required: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<FeeEstimate>>>

  /**
   * Construct and simulate a execute_batch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Gas-optimized all-or-nothing batch payment.
   */
  execute_batch: ({sender, token, payments, expected_sequence}: {sender: string, token: string, payments: Array<PaymentOp>, expected_sequence: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a execute_batch_partial transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Gas-optimized best-effort batch payment (legacy — no per-payment entries).
   */
  execute_batch_partial: ({sender, token, payments, expected_sequence}: {sender: string, token: string, payments: Array<PaymentOp>, expected_sequence: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<BatchPartialResult>>>

  /**
   * Construct and simulate a execute_batch_v2 transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Unified batch entry point with a runtime `all_or_nothing` flag.
   * 
   * This function serves as the primary entry point for batch payments, supporting
   * two distinct modes of execution to balance strict atomicity with resilience.
   * 
   * ### `all_or_nothing = true` (Strict Mode)
   * - **Atomicity**: The entire batch succeeds or the entire call reverts.
   * - **Validation**: Every payment amount is validated (must be > 0) before
   * any funds move.
   * - **Transfer**: Funds move directly from `sender` to each `recipient`.
   * - **Auditability**: On success, each payment is recorded as `Sent`.
   * 
   * ### `all_or_nothing = false` (Resilient/Partial Mode)
   * - **Best-effort**: Valid payments execute immediately; invalid ones are skipped.
   * - **Escrow Mechanism**: Funds for the entire batch (sum of positive amounts)
   * are first pulled into the contract.
   * - **State Tracking**:
   * - Successful transfers are marked `Sent`.
   * - Failed transfers (e.g. invalid amount) are marked `Failed`.
   * - **Manual Recovery**: Funds associated with `Failed` entries remain in the
   * contract a
   */
  execute_batch_v2: ({sender, token, payments, expected_sequence, all_or_nothing}: {sender: string, token: string, payments: Array<PaymentOp>, expected_sequence: u64, all_or_nothing: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a refund_failed_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Refund a single `Failed` payment from an `execute_batch_v2` partial
   * batch back to the original batch sender.
   * 
   * This function implements a secure recovery path for funds that were
   * earmarked for a payment that failed validation.
   * 
   * ### Security Model
   * - **Fixed Destination**: Funds are *always* returned to `BatchRecord.sender`.
   * - **No Authorization Required**: Since the destination is fixed to the
   * original funder, anyone can trigger the refund (e.g. a maintenance bot)
   * without risking fund diversion.
   * 
   * ### State Transition
   * `Failed` → `Refunded` (Prevents double-refunding).
   * 
   * ### Refund Accounting
   * - If `entry.amount > 0`, the held funds are transferred back to the sender
   * and `batch.total_refunded` is incremented.
   * - If `entry.amount <= 0`, no transfer occurs (no funds were ever pulled),
   * but the status is still transitioned to `Refunded` for audit consistency.
   * - **Guard**: `total_refunded` must not exceed `total_failed_amount` after
   * the operation — this prevents over-refunding.
   * 
   * ### Errors
   * | Code | Meaning |
   * |------|
   */
  refund_failed_payment: ({batch_id, payment_index}: {batch_id: u64, payment_index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a schedule_batch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Schedules a batch payment to be executed no earlier than
   * `execute_after_ledger`. Funds are pulled from the sender at schedule
   * time and held by the contract until execution or cancellation.
   * 
   * ### Security
   * - Only the sender can cancel the scheduled batch and reclaim held funds.
   * - Execution is open to anyone once the ledger condition is met (e.g. a
   * keeper or the sender themselves), ensuring liveness.
   */
  schedule_batch: ({sender, token, payments, execute_after_ledger}: {sender: string, token: string, payments: Array<PaymentOp>, execute_after_ledger: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a execute_scheduled_batch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Executes a previously scheduled batch once the target ledger has been
   * reached. Funds were already pulled at schedule time and are distributed
   * from the contract's balance. Open to any caller once the ledger condition
   * is satisfied.
   */
  execute_scheduled_batch: ({scheduled_id}: {scheduled_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a cancel_scheduled_batch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a pending scheduled batch and returns held funds to the original
   * sender. Only the original sender may cancel.
   */
  cancel_scheduled_batch: ({sender, scheduled_id}: {sender: string, scheduled_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_scheduled_batch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns a scheduled batch record by ID.
   */
  get_scheduled_batch: ({scheduled_id}: {scheduled_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<ScheduledBatch>>>

  /**
   * Construct and simulate a get_payment_entry transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Query the status and details of a single payment within a batch.
   */
  get_payment_entry: ({batch_id, payment_index}: {batch_id: u64, payment_index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<PaymentEntry>>>

  /**
   * Construct and simulate a get_sequence transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_sequence: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_batch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_batch: ({batch_id}: {batch_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<BatchRecord>>>

  /**
   * Construct and simulate a get_batch_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_batch_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_last_batch_ledger transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the ledger sequence of the last batch executed by a given sender.
   */
  get_last_batch_ledger: ({sender}: {sender: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only state migration entrypoint (Issue #1755).
   * 
   * Advances `StateVersion` in persistent storage to `to_version` so that
   * future `check_state_version` calls do not re-apply already-applied
   * schema transforms.
   * 
   * # Rules
   * - `to_version` must be greater than the current stored version (no
   * downgrades, no no-ops).
   * - `to_version` must not exceed the compile-time `STATE_VERSION`
   * constant (panics: indicates a stale WASM).
   * - Only the current admin may call this function.
   */
  migrate: ({to_version}: {to_version: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAADUNvbnRyYWN0RXJyb3IAAAAAAAAhAAAAAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAAAAEAAAAAAAAADk5vdEluaXRpYWxpemVkAAAAAAACAAAAAAAAAAxVbmF1dGhvcml6ZWQAAAADAAAAAAAAAApFbXB0eUJhdGNoAAAAAAAEAAAAAAAAAA1CYXRjaFRvb0xhcmdlAAAAAAAABQAAAAAAAAANSW52YWxpZEFtb3VudAAAAAAAAAYAAAAAAAAADkFtb3VudE92ZXJmbG93AAAAAAAHAAAAAAAAABBTZXF1ZW5jZU1pc21hdGNoAAAACAAAAAAAAAANQmF0Y2hOb3RGb3VuZAAAAAAAAAkAAAAAAAAAEkRhaWx5TGltaXRFeGNlZWRlZAAAAAAACgAAAAAAAAATV2Vla2x5TGltaXRFeGNlZWRlZAAAAAALAAAAAAAAABRNb250aGx5TGltaXRFeGNlZWRlZAAAAAwAAAAAAAAAEkludmFsaWRMaW1pdENvbmZpZwAAAAAADQAAADxQYXltZW50IGlzIG5vdCBpbiBhIEZhaWxlZCBzdGF0ZSwgc28gbm8gcmVmdW5kIGlzIGF2YWlsYWJsZS4AAAASUmVmdW5kTm90QXZhaWxhYmxlAAAAAAAOAAAAN1BheW1lbnQgaGFzIGFscmVhZHkgYmVlbiByZWZ1bmRlZDsgY2Fubm90IHJlZnVuZCB0d2ljZS4AAAAAD0FscmVhZHlSZWZ1bmRlZAAAAAAPAAAAPk5vIFBheW1lbnRFbnRyeSBmb3VuZCBmb3IgdGhlIGdpdmVuIChiYXRjaF9pZCwgcGF5bWVudF9pbmRleCkuAAAAAAAPUGF5bWVudE5vdEZvdW5kAAAAABAAAAA8Q29udHJhY3QgaXMgcGF1c2VkIOKAlCBhbGwgcGF5bWVudCBvcGVyYXRpb25zIGFyZSBzdXNwZW5kZWQuAAAADkNvbnRyYWN0UGF1c2VkAAAAAAARAAAAOFNlbmRlciBhbHJlYWR5IGV4ZWN1dGVkIGEgYmF0Y2ggaW4gdGhpcyBsZWRnZXIgc2VxdWVuY2UuAAAAFExlZGdlclJlcGxheURldGVjdGVkAAAAEgAAAC5TY2hlZHVsZWQgYmF0Y2ggZG9lcyBub3QgZXhpc3Qgb3IgaGFzIGV4cGlyZWQuAAAAAAAWU2NoZWR1bGVkQmF0Y2hOb3RGb3VuZAAAAAAAEwAAAEVTY2hlZHVsZWQgYmF0Y2ggY2Fubm90IGJlIGV4ZWN1dGVkIHlldCDigJQgdGFyZ2V0IGxlZGdlciBub3QgcmVhY2hlZC4AAAAAAAAWU2NoZWR1bGVkQmF0Y2hOb3RSZWFkeQAAAAAAFAAAADdTY2hlZHVsZWQgYmF0Y2ggaGFzIGFscmVhZHkgYmVlbiBleGVjdXRlZCBvciBjYW5jZWxsZWQuAAAAABZTY2hlZHVsZWRCYXRjaENvbnN1bWVkAAAAAAAVAAAANk9ubHkgdGhlIG9yaWdpbmFsIHNlbmRlciBtYXkgY2FuY2VsIGEgc2NoZWR1bGVkIGJhdGNoLgAAAAAAGlNjaGVkdWxlZEJhdGNoVW5hdXRob3JpemVkAAAAAAAWAAAAPFRocm90dGxlIGNvbmZpZ3VyYXRpb24gaXMgb3V0c2lkZSBzdXBwb3J0ZWQgY29udHJhY3QgYm91bmRzLgAAABVJbnZhbGlkVGhyb3R0bGVDb25maWcAAAAAAAAXAAAASlNlbmRlciBzdWJtaXR0ZWQgYW5vdGhlciBiYXRjaCBiZWZvcmUgdGhlIGNvbmZpZ3VyZWQgdGhyb3R0bGUgZ2FwIGVsYXBzZWQuAAAAAAAVVGhyb3R0bGVMaW1pdEV4Y2VlZGVkAAAAAAAAGAAAACJGZWUgZXN0aW1hdGlvbiBpbnB1dHMgYXJlIGludmFsaWQuAAAAAAAQSW52YWxpZEZlZUNvbmZpZwAAABkAAAA4QXV0by1yZWZ1bmQgdHJhbnNmZXIgZmFpbGVkIG9yIGNvbmZpZ3VyYXRpb24gaXMgaW52YWxpZC4AAAAQQXV0b1JlZnVuZEZhaWxlZAAAABoAAAA5UmVmdW5kIHRocmVzaG9sZCBvciBhbW91bnQgaXMgaW52YWxpZCAoemVybyBvciBuZWdhdGl2ZSkuAAAAAAAAFlJlZnVuZFRocmVzaG9sZEludmFsaWQAAAAAABsAAAAiQXV0by1yZWZ1bmQgaXMgbm90IGNvbmZpZ3VyZWQgeWV0LgAAAAAAElJlZnVuZENvbmZpZ05vdFNldAAAAAAAHAAAADBCYWxhbmNlIGlzIGFib3ZlIHRocmVzaG9sZCDigJQgbm8gcmVmdW5kIG5lZWRlZC4AAAAPUmVmdW5kTm90TmVlZGVkAAAAAB0AAAAyQ2FsbGVyIGlzIG5vdCB0aGUgcHJvcG9zZWQgYWRtaW4gZm9yIHRoZSB0cmFuc2Zlci4AAAAAABBOb3RQcm9wb3NlZEFkbWluAAAAHgAAACRObyBwZW5kaW5nIGFkbWluIHRyYW5zZmVyIHRvIGNhbmNlbC4AAAAWTm9QZW5kaW5nQWRtaW5UcmFuc2ZlcgAAAAAAHwAAAAAAAAAXVXBncmFkZVZlcnNpb25VbmNoYW5nZWQAAAAAIAAAAAAAAAAUQWRtaW5UcmFuc2ZlckV4cGlyZWQAAAAh",
        "AAAABQAAAAAAAAAAAAAAEUJvbnVzUGF5bWVudEV2ZW50AAAAAAAAAQAAABNib251c19wYXltZW50X2V2ZW50AAAAAAQAAAAAAAAACGJhdGNoX2lkAAAABgAAAAAAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAAhjYXRlZ29yeQAAABEAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAEFBheW1lbnRTZW50RXZlbnQAAAABAAAAEnBheW1lbnRfc2VudF9ldmVudAAAAAAABQAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAQAAAAAAAAANcGF5bWVudF9pbmRleAAAAAAAAAQAAAAAAAAAAAAAAAlyZWNpcGllbnQAAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAAIY2F0ZWdvcnkAAAARAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAE1BheW1lbnRTa2lwcGVkRXZlbnQAAAAAAQAAABVwYXltZW50X3NraXBwZWRfZXZlbnQAAAAAAAAFAAAAAAAAAAhiYXRjaF9pZAAAAAYAAAABAAAAAAAAAA1wYXltZW50X2luZGV4AAAAAAAABAAAAAAAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAAhjYXRlZ29yeQAAABEAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAF1RyYW5zYWN0aW9uQmxvY2tlZEV2ZW50AAAAAAEAAAAZdHJhbnNhY3Rpb25fYmxvY2tlZF9ldmVudAAAAAAAAAUAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAAAAAAAEGF0dGVtcHRlZF9hbW91bnQAAAALAAAAAAAAAAAAAAAKbGltaXRfdHlwZQAAAAAH0AAAAAlMaW1pdFRpZXIAAAAAAAAAAAAAAAAAAA1jdXJyZW50X3VzYWdlAAAAAAAACwAAAAAAAAAAAAAAA2NhcAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAEkxpbWl0c1VwZGF0ZWRFdmVudAAAAAAAAQAAABRsaW1pdHNfdXBkYXRlZF9ldmVudAAAAAQAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAAAAAAAC2RhaWx5X2xpbWl0AAAAAAsAAAAAAAAAAAAAAAx3ZWVrbHlfbGltaXQAAAALAAAAAAAAAAAAAAANbW9udGhseV9saW1pdAAAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAExFbWl0dGVkIHdoZW4gYSBmYWlsZWQgcGF5bWVudCdzIGhlbGQgZnVuZHMgYXJlIHJldHVybmVkIHRvIHRoZSBiYXRjaCBzZW5kZXIuAAAAAAAAABFSZWZ1bmRJc3N1ZWRFdmVudAAAAAAAAAEAAAATcmVmdW5kX2lzc3VlZF9ldmVudAAAAAAEAAAAAAAAAAhiYXRjaF9pZAAAAAYAAAABAAAAAAAAAA1wYXltZW50X2luZGV4AAAAAAAABAAAAAEAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gdGhlIGNvbnRyYWN0IGlzIHBhdXNlZCBvciB1bnBhdXNlZCAoY2lyY3VpdCBicmVha2VyKS4AAAAAAAAAAAAaQ29udHJhY3RTdGF0dXNDaGFuZ2VkRXZlbnQAAAAAAAEAAAAdY29udHJhY3Rfc3RhdHVzX2NoYW5nZWRfZXZlbnQAAAAAAAACAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAAAAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAADdFbWl0dGVkIHdoZW4gYSBiYXRjaCBpcyBzY2hlZHVsZWQgZm9yIGZ1dHVyZSBleGVjdXRpb24uAAAAAAAAAAATQmF0Y2hTY2hlZHVsZWRFdmVudAAAAAABAAAAFWJhdGNoX3NjaGVkdWxlZF9ldmVudAAAAAAAAAMAAAAAAAAADHNjaGVkdWxlZF9pZAAAAAYAAAABAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAAAAAAABRleGVjdXRlX2FmdGVyX2xlZGdlcgAAAAQAAAAAAAAAAg==",
        "AAAABQAAACtFbWl0dGVkIHdoZW4gYSBzY2hlZHVsZWQgYmF0Y2ggaXMgZXhlY3V0ZWQuAAAAAAAAAAAbU2NoZWR1bGVkQmF0Y2hFeGVjdXRlZEV2ZW50AAAAAAEAAAAec2NoZWR1bGVkX2JhdGNoX2V4ZWN1dGVkX2V2ZW50AAAAAAADAAAAAAAAAAxzY2hlZHVsZWRfaWQAAAAGAAAAAQAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAAAAAAAAAAAKdG90YWxfc2VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAADpFbWl0dGVkIHdoZW4gYSBzY2hlZHVsZWQgYmF0Y2ggaXMgY2FuY2VsbGVkIGJ5IGl0cyBzZW5kZXIuAAAAAAAAAAAAHFNjaGVkdWxlZEJhdGNoQ2FuY2VsbGVkRXZlbnQAAAABAAAAH3NjaGVkdWxlZF9iYXRjaF9jYW5jZWxsZWRfZXZlbnQAAAAAAgAAAAAAAAAMc2NoZWR1bGVkX2lkAAAABgAAAAEAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAC",
        "AAAABQAAADxFbWl0dGVkIHdoZW4gYW4gYWxsLW9yLW5vdGhpbmcgYmF0Y2ggY29tcGxldGVzIHN1Y2Nlc3NmdWxseS4AAAAAAAAAEkJhdGNoRXhlY3V0ZWRFdmVudAAAAAAAAQAAABRiYXRjaF9leGVjdXRlZF9ldmVudAAAAAIAAAAAAAAACGJhdGNoX2lkAAAABgAAAAEAAAAAAAAACnRvdGFsX3NlbnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAHhFbWl0dGVkIHdoZW4gYSBiYXRjaCBpcyBmaXJzdCBjcmVhdGVkIGFuZCByZWdpc3RlcmVkIG9uLWNoYWluLgpQcm92aWRlcyBpbmRleGVycyBhbiBhbmNob3IgZXZlbnQgYXQgYmF0Y2ggY3JlYXRpb24gdGltZS4AAAAAAAAAEUJhdGNoQ3JlYXRlZEV2ZW50AAAAAAAAAQAAABNiYXRjaF9jcmVhdGVkX2V2ZW50AAAAAAYAAAAAAAAACGJhdGNoX2lkAAAABgAAAAEAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAAAAAADXBheW1lbnRfY291bnQAAAAAAAAEAAAAAAAAAAAAAAAMdG90YWxfYW1vdW50AAAACwAAAAAAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAE1FbWl0dGVkIHdoZW4gYSBwYXJ0aWFsIGJhdGNoIGNvbXBsZXRlcyAoc29tZSBwYXltZW50cyBtYXkgaGF2ZSBiZWVuIHNraXBwZWQpLgAAAAAAAAAAAAARQmF0Y2hQYXJ0aWFsRXZlbnQAAAAAAAABAAAAE2JhdGNoX3BhcnRpYWxfZXZlbnQAAAAAAwAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAQAAAAAAAAANc3VjY2Vzc19jb3VudAAAAAAAAAQAAAAAAAAAAAAAAApmYWlsX2NvdW50AAAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAERFbWl0dGVkIGZvciByZWFsLXRpbWUgYW5hbHl0aWNzIGluZGV4aW5nIG9uIGNvbnRyYWN0IGluaXRpYWxpemF0aW9uLgAAAAAAAAAYQ29udHJhY3RJbml0aWFsaXplZEV2ZW50AAAAAQAAABpjb250cmFjdF9pbml0aWFsaXplZF9ldmVudAAAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAJdGltZXN0YW1wAAAAAAAABgAAAAAAAAAC",
        "AAAABQAAAD9FbWl0dGVkIHdoZW4gYSBib251cyBpcyBkaXN0cmlidXRlZCBkdXJpbmcgdjIgc3RyaWN0IGV4ZWN1dGlvbi4AAAAAAAAAABVCb251c0Rpc3RyaWJ1dGVkRXZlbnQAAAAAAAABAAAAF2JvbnVzX2Rpc3RyaWJ1dGVkX2V2ZW50AAAAAAQAAAAAAAAACGJhdGNoX2lkAAAABgAAAAEAAAAAAAAACGNhdGVnb3J5AAAAEQAAAAAAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gYSBwYXltZW50IGlzIHNlbnQgZHVyaW5nIHYyIGV4ZWN1dGlvbi4AAAAAAAAAABJWMlBheW1lbnRTZW50RXZlbnQAAAAAAAEAAAAVdjJfcGF5bWVudF9zZW50X2V2ZW50AAAAAAAAAwAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAQAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAD5FbWl0dGVkIHdoZW4gYSBwYXltZW50IGlzIHNraXBwZWQgZHVyaW5nIHYyIHBhcnRpYWwgZXhlY3V0aW9uLgAAAAAAAAAAABVWMlBheW1lbnRTa2lwcGVkRXZlbnQAAAAAAAABAAAAGHYyX3BheW1lbnRfc2tpcHBlZF9ldmVudAAAAAMAAAAAAAAACGJhdGNoX2lkAAAABgAAAAEAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAADRFbWl0dGVkIHdoZW4gYSB2MiBwYXJ0aWFsIGJhdGNoIGNvbXBsZXRlcyBleGVjdXRpb24uAAAAAAAAABVWMkJhdGNoQ29tcGxldGVkRXZlbnQAAAAAAAABAAAAGHYyX2JhdGNoX2NvbXBsZXRlZF9ldmVudAAAAAMAAAAAAAAACGJhdGNoX2lkAAAABgAAAAEAAAAAAAAADXN1Y2Nlc3NfY291bnQAAAAAAAAEAAAAAAAAAAAAAAAKZmFpbF9jb3VudAAAAAAABAAAAAAAAAAC",
        "AAAABQAAAEVFbWl0dGVkIGZvciByZWFsLXRpbWUgYW5hbHl0aWNzIHRyYWNraW5nIG9mIGJhdGNoIHByb2Nlc3NpbmcgbWV0cmljcy4AAAAAAAAAAAAAE0JhdGNoQW5hbHl0aWNzRXZlbnQAAAAAAQAAABViYXRjaF9hbmFseXRpY3NfZXZlbnQAAAAAAAAGAAAAAAAAAAhiYXRjaF9pZAAAAAYAAAABAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAAAAAAp0b3RhbF9zZW50AAAAAAALAAAAAAAAAAAAAAANcGF5bWVudF9jb3VudAAAAAAAAAQAAAAAAAAAAAAAAAl0aW1lc3RhbXAAAAAAAAAGAAAAAAAAAAI=",
        "AAAABQAAAEFFbWl0dGVkIHdoZW4gdGhlIGRpc3RyaWJ1dGlvbiBhY2NvdW50IGlzIGF1dG9tYXRpY2FsbHkgcmUtZnVuZGVkLgAAAAAAAAAAAAAUQWNjb3VudFJlZnVuZGVkRXZlbnQAAAABAAAAFmFjY291bnRfcmVmdW5kZWRfZXZlbnQAAAAAAAYAAAAAAAAAFGRpc3RyaWJ1dGlvbl9hY2NvdW50AAAAEwAAAAAAAAAAAAAADmZ1bmRpbmdfc291cmNlAAAAAAATAAAAAAAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAAOYmFsYW5jZV9iZWZvcmUAAAAAAAsAAAAAAAAAAAAAAA1iYWxhbmNlX2FmdGVyAAAAAAAACwAAAAAAAAAC",
        "AAAABQAAADJFbWl0dGVkIHdoZW4gYXV0by1yZWZ1bmQgY29uZmlndXJhdGlvbiBpcyB1cGRhdGVkLgAAAAAAAAAAABhSZWZ1bmRDb25maWdVcGRhdGVkRXZlbnQAAAABAAAAG3JlZnVuZF9jb25maWdfdXBkYXRlZF9ldmVudAAAAAAFAAAAAAAAABRkaXN0cmlidXRpb25fYWNjb3VudAAAABMAAAAAAAAAAAAAAA5mdW5kaW5nX3NvdXJjZQAAAAAAEwAAAAAAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAAAAAAAAAAAAA1yZWZ1bmRfYW1vdW50AAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gYSBiYXRjaCBzdGF0dXMgbWFwIGlzIGFyY2hpdmVkIHRvIGNvbXByZXNzZWQgc3RvcmFnZS4AAAAAAAAAAAASQmF0Y2hBcmNoaXZlZEV2ZW50AAAAAAABAAAAFGJhdGNoX2FyY2hpdmVkX2V2ZW50AAAAAgAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAQAAAAAAAAANcGF5bWVudF9jb3VudAAAAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gYSB0d28tc3RlcCBhZG1pbiB0cmFuc2ZlciBpcyBwcm9wb3NlZC4AAAAAAAAAABpBZG1pblRyYW5zZmVyUHJvcG9zZWRFdmVudAAAAAAAAQAAAB1hZG1pbl90cmFuc2Zlcl9wcm9wb3NlZF9ldmVudAAAAAAAAAIAAAAAAAAADWN1cnJlbnRfYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAOcHJvcG9zZWRfYWRtaW4AAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAElFbWl0dGVkIHdoZW4gYSB0d28tc3RlcCBhZG1pbiB0cmFuc2ZlciBpcyBhY2NlcHRlZCBieSB0aGUgcHJvcG9zZWQgYWRtaW4uAAAAAAAAAAAAABpBZG1pblRyYW5zZmVyQWNjZXB0ZWRFdmVudAAAAAAAAQAAAB1hZG1pbl90cmFuc2Zlcl9hY2NlcHRlZF9ldmVudAAAAAAAAAIAAAAAAAAACW9sZF9hZG1pbgAAAAAAABMAAAAAAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAAAAAAI=",
        "AAAABQAAAEhFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIGFkbWluIHRyYW5zZmVyIGlzIGNhbmNlbGxlZCBieSB0aGUgY3VycmVudCBhZG1pbi4AAAAAAAAAG0FkbWluVHJhbnNmZXJDYW5jZWxsZWRFdmVudAAAAAABAAAAHmFkbWluX3RyYW5zZmVyX2NhbmNlbGxlZF9ldmVudAAAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAPY2FuY2VsbGVkX2FkbWluAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAF1ZlcnNpb25Jbml0aWFsaXplZEV2ZW50AAAAAAEAAAAZdmVyc2lvbl9pbml0aWFsaXplZF9ldmVudAAAAAAAAAIAAAAAAAAAB3ZlcnNpb24AAAAAEAAAAAAAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAFUNvbnRyYWN0VXBncmFkZWRFdmVudAAAAAAAAAEAAAAXY29udHJhY3RfdXBncmFkZWRfZXZlbnQAAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAQcHJldmlvdXNfdmVyc2lvbgAAABAAAAAAAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAAAAAAAAPbGVkZ2VyX3NlcXVlbmNlAAAAAAQAAAAAAAAAAg==",
        "AAAAAQAAAAAAAAAAAAAACVBheW1lbnRPcAAAAAAAAAMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAIY2F0ZWdvcnkAAAARAAAAAAAAAAlyZWNpcGllbnQAAAAAAAAT",
        "AAAAAQAAAAAAAAAAAAAAC0JhdGNoUmVjb3JkAAAAAAgAAAAAAAAACmZhaWxfY291bnQAAAAAAAQAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAGc3RhdHVzAAAAAAARAAAAAAAAAA1zdWNjZXNzX2NvdW50AAAAAAAABAAAAAAAAAAFdG9rZW4AAAAAAAATAAAAvUV4YWN0IHN1bSBvZiBwb3NpdGl2ZSBhbW91bnRzIGZvciBmYWlsZWQgcGF5bWVudHMgdGhhdCB3ZXJlIGFjdHVhbGx5CnB1bGxlZCBmcm9tIHRoZSBzZW5kZXIgaW50byB0aGUgY29udHJhY3QuICBQYXltZW50cyB3aXRoIGFtb3VudCDiiaQgMApjb250cmlidXRlIDAgKG5vIGZ1bmRzIHdlcmUgZXZlciBwdWxsZWQgZm9yIHRoZW0pLgAAAAAAABN0b3RhbF9mYWlsZWRfYW1vdW50AAAAAAsAAADIQ3VtdWxhdGl2ZSBhbW91bnQgcmVmdW5kZWQgdG8gdGhlIHNlbmRlciBzbyBmYXIuICBBZnRlciBiYXRjaCBleGVjdXRpb24KdGhpcyBlcXVhbHMgYHRvdGFsX2ZhaWxlZF9hbW91bnRgIChpbW1lZGlhdGUgcmVmdW5kKS4gIGByZWZ1bmRfZmFpbGVkX3BheW1lbnRgCmluY3JlbWVudHMgdGhpcyBmdXJ0aGVyIGZvciBhbnkgZGVmZXJyZWQgcmVmdW5kcy4AAAAOdG90YWxfcmVmdW5kZWQAAAAAAAsAAAAAAAAACnRvdGFsX3NlbnQAAAAAAAs=",
        "AAAAAQAAAFZDb25maWd1cmFibGUgbGltaXQgdGllcnMgcGVyIGFjY291bnQuCkEgY2FwIHZhbHVlIG9mIDAgbWVhbnMgIm5vIGxpbWl0IiBmb3IgdGhhdCB0aWVyLgAAAAAAAAAAAA1BY2NvdW50TGltaXRzAAAAAAAAAwAAAAAAAAALZGFpbHlfbGltaXQAAAAACwAAAAAAAAANbW9udGhseV9saW1pdAAAAAAAAAsAAAAAAAAADHdlZWtseV9saW1pdAAAAAs=",
        "AAAAAQAAADZUcmFja3MgY3VtdWxhdGl2ZSBzcGVuZGluZyB3aXRoaW4gZWFjaCByb2xsaW5nIHdpbmRvdy4AAAAAAAAAAAAMQWNjb3VudFVzYWdlAAAABgAAAAAAAAASZGFpbHlfcmVzZXRfbGVkZ2VyAAAAAAAEAAAAAAAAAAtkYWlseV9zcGVudAAAAAALAAAAAAAAABRtb250aGx5X3Jlc2V0X2xlZGdlcgAAAAQAAAAAAAAADW1vbnRobHlfc3BlbnQAAAAAAAALAAAAAAAAABN3ZWVrbHlfcmVzZXRfbGVkZ2VyAAAAAAQAAAAAAAAADHdlZWtseV9zcGVudAAAAAs=",
        "AAAAAQAAAENOZXR3b3JrIHRocm91Z2hwdXQgY29udHJvbHMgYXBwbGllZCB0byBldmVyeSBiYXRjaCBzdWJtaXNzaW9uIHBhdGguAAAAAAAAAAAOVGhyb3R0bGVDb25maWcAAAAAAAIAAAAAAAAADm1heF9iYXRjaF9zaXplAAAAAAAEAAAAAAAAAA5taW5fbGVkZ2VyX2dhcAAAAAAABA==",
        "AAAAAQAAAC9EZXRlcm1pbmlzdGljIGZlZSBlc3RpbWF0ZSBmb3IgYSBwYXlyb2xsIGJhdGNoLgAAAAAAAAAAC0ZlZUVzdGltYXRlAAAAAAYAAAAAAAAAEGJhc2VfZmVlX3N0cm9vcHMAAAALAAAAAAAAABJidWRnZXRfZmVlX3N0cm9vcHMAAAAAAAsAAAAAAAAAEWZlZV9idW1wX3JlcXVpcmVkAAAAAAAAAQAAAAAAAAAPb3BlcmF0aW9uX2NvdW50AAAAAAQAAAAAAAAADXBheW1lbnRfY291bnQAAAAAAAAEAAAAAAAAABdyZWNvbW1lbmRlZF9mZWVfc3Ryb29wcwAAAAAL",
        "AAAAAwAAAB9UaWVyIGlkZW50aWZpZXIgdXNlZCBpbiBldmVudHMuAAAAAAAAAAAJTGltaXRUaWVyAAAAAAAAAwAAAAAAAAAFRGFpbHkAAAAAAAAAAAAAAAAAAAZXZWVrbHkAAAAAAAEAAAAAAAAAB01vbnRobHkAAAAAAg==",
        "AAAAAwAAAfFQZXItcGF5bWVudCBsaWZlY3ljbGUgc3RhdHVzIHVzZWQgYnkgYGV4ZWN1dGVfYmF0Y2hfdjJgLgoKIyMjIFN0YXRlIE1hY2hpbmUKMS4gKipQZW5kaW5nKio6IEluaXRpYWwgc3RhdGUgYmVmb3JlIGFueSBleGVjdXRpb24gKGludGVybmFsIHRvIGlucHV0KS4KMi4gKipTZW50Kio6IFN1Y2Nlc3NmdWxseSBleGVjdXRlZCBwYXltZW50IHdoZXJlIGZ1bmRzIG1vdmVkIGZyb20gc2VuZGVyIHRvIHJlY2lwaWVudC4KMy4gKipGYWlsZWQqKjogUGF5bWVudCBza2lwcGVkIGR1ZSB0byBpbnZhbGlkIGFtb3VudCBvciBpbnN1ZmZpY2llbnQgZnVuZHMuClRoZSBwcm9wb3J0aW9uYWwgZnVuZHMgYXJlIGhlbGQgaW4gdGhlIGNvbnRyYWN0IGFjY291bnQuCjQuICoqUmVmdW5kZWQqKjogQSBwcmV2aW91c2x5IGBGYWlsZWRgIHBheW1lbnQgd2hvc2UgZnVuZHMgaGF2ZSBiZWVuIHJldHVybmVkCnRvIHRoZSBvcmlnaW5hbCBzZW5kZXIgdmlhIGByZWZ1bmRfZmFpbGVkX3BheW1lbnRgLgAAAAAAAAAAAAANUGF5bWVudFN0YXR1cwAAAAAAAAQAAAAAAAAAB1BlbmRpbmcAAAAAAAAAAAAAAAAEU2VudAAAAAEAAAAAAAAABkZhaWxlZAAAAAAAAgAAAAAAAAAIUmVmdW5kZWQAAAAD",
        "AAAAAQAAAIFJbmRpdmlkdWFsIHBheW1lbnQgcmVjb3JkIHN0b3JlZCBwZXIgYChiYXRjaF9pZCwgcGF5bWVudF9pbmRleClgLgpFbmFibGVzIHBlci1wYXltZW50IHN0YXR1cyBxdWVyaWVzIGFuZCB0YXJnZXRlZCBtYW51YWwgcmVmdW5kcy4AAAAAAAAAAAAADFBheW1lbnRFbnRyeQAAAAQAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAIY2F0ZWdvcnkAAAARAAAAAAAAAAlyZWNpcGllbnQAAAAAAAATAAAAAAAAAAZzdGF0dXMAAAAAB9AAAAANUGF5bWVudFN0YXR1cwAAAA==",
        "AAAAAwAAABxTdGF0dXMgb2YgYSBzY2hlZHVsZWQgYmF0Y2guAAAAAAAAABRTY2hlZHVsZWRCYXRjaFN0YXR1cwAAAAMAAAAAAAAAB1BlbmRpbmcAAAAAAAAAAAAAAAAIRXhlY3V0ZWQAAAABAAAAAAAAAAlDYW5jZWxsZWQAAAAAAAAC",
        "AAAAAQAAACRBIGJhdGNoIHF1ZXVlZCBmb3IgZnV0dXJlIGV4ZWN1dGlvbi4AAAAAAAAADlNjaGVkdWxlZEJhdGNoAAAAAAAFAAAAAAAAABRleGVjdXRlX2FmdGVyX2xlZGdlcgAAAAQAAAAAAAAACHBheW1lbnRzAAAD6gAAB9AAAAAJUGF5bWVudE9wAAAAAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAABnN0YXR1cwAAAAAH0AAAABRTY2hlZHVsZWRCYXRjaFN0YXR1cwAAAAAAAAAFdG9rZW4AAAAAAAAT",
        "AAAAAQAAAOJDb21wcmVzc2VkIGJhdGNoIHN0YXR1cyBtYXA6IHBhY2tzIHBheW1lbnQgc3RhdHVzZXMgKDIgYml0cyBlYWNoKSBpbnRvIHUzMiB3b3Jkcy4KRWFjaCB1MzIgaG9sZHMgc3RhdHVzZXMgZm9yIDE2IHBheW1lbnRzLiBUaGlzIHJlZHVjZXMgc3RvcmFnZSBmb290cHJpbnQgZnJvbQpPKE4pIGluZGl2aWR1YWwga2V5cyB0byBhIHNpbmdsZSBrZXkgcGVyIGJhdGNoIGZvciBzdGF0dXMgdHJhY2tpbmcuAAAAAAAAAAAADkJhdGNoU3RhdHVzTWFwAAAAAAACAAAAAAAAAA1wYXltZW50X2NvdW50AAAAAAAABAAAAAAAAAAMc3RhdHVzX3dvcmRzAAAD6gAAAAQ=",
        "AAAAAQAAAEJBIHNpbmdsZSBza2lwcGVkL2ZhaWxlZCBlbnRyeSByZXBvcnRlZCBieSBgZXhlY3V0ZV9iYXRjaF9wYXJ0aWFsYC4AAAAAAAAAAAAMRmFpbHVyZUVudHJ5AAAAAwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAVpbmRleAAAAAAAAAQAAAAAAAAABnJlYXNvbgAAAAAAEQ==",
        "AAAAAQAAADRFeHRlbmRlZCByZXN1bHQgcmV0dXJuZWQgYnkgYGV4ZWN1dGVfYmF0Y2hfcGFydGlhbGAuAAAAAAAAABJCYXRjaFBhcnRpYWxSZXN1bHQAAAAAAAIAAAAAAAAACGJhdGNoX2lkAAAABgAAAAAAAAAIZmFpbHVyZXMAAAPqAAAH0AAAAAxGYWlsdXJlRW50cnk=",
        "AAAAAQAAADxDb25maWd1cmF0aW9uIGZvciBhdXRvbWF0aWMgZGlzdHJpYnV0aW9uIGFjY291bnQgcmUtZnVuZGluZy4AAAAAAAAADFJlZnVuZENvbmZpZwAAAAUAAAAAAAAAFGRpc3RyaWJ1dGlvbl9hY2NvdW50AAAAEwAAAAAAAAAOZnVuZGluZ19zb3VyY2UAAAAAABMAAAAAAAAADXJlZnVuZF9hbW91bnQAAAAAAAALAAAAAAAAAAl0aHJlc2hvbGQAAAAAAAALAAAAAAAAAAV0b2tlbgAAAAAAABM=",
        "AAAAAQAAAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAAFAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAD2xlZGdlcl9zZXF1ZW5jZQAAAAAEAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAABBwcmV2aW91c192ZXJzaW9uAAAAEAAAAAAAAAAJdGltZXN0YW1wAAAAAAAABg==",
        "AAAAAQAAAAAAAAAAAAAAFFBlbmRpbmdBZG1pblRyYW5zZmVyAAAAAgAAAAAAAAAUZXhwaXJlc19hZnRlcl9sZWRnZXIAAAAEAAAAAAAAAAhwcm9wb3NlZAAAABM=",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAAFAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAKQmF0Y2hDb3VudAAAAAAAAQAAAAAAAAAFQmF0Y2gAAAAAAAABAAAABgAAAAAAAAAAAAAACFNlcXVlbmNlAAAAAQAAAB9QZXItYWNjb3VudCBjb25maWd1cmFibGUgbGltaXRzAAAAAApBY2N0TGltaXRzAAAAAAABAAAAEwAAAAEAAAAhUGVyLWFjY291bnQgcm9sbGluZyB1c2FnZSB0cmFja2VyAAAAAAAACUFjY3RVc2FnZQAAAAAAAAEAAAATAAAAAAAAADhEZWZhdWx0IGxpbWl0cyBhcHBsaWVkIHRvIGFsbCBhY2NvdW50cyB3aXRob3V0IG92ZXJyaWRlcwAAAA1EZWZhdWx0TGltaXRzAAAAAAAAAAAAAAAAAAAQVG90YWxCb251c2VzUGFpZAAAAAEAAAAzSW5kaXZpZHVhbCBwYXltZW50IGVudHJ5OiAoYmF0Y2hfaWQsIHBheW1lbnRfaW5kZXgpAAAAAAxQYXltZW50RW50cnkAAAACAAAABgAAAAQAAAAAAAAAJkVtZXJnZW5jeSBwYXVzZSBmbGFnIChjaXJjdWl0IGJyZWFrZXIpAAAAAAAGUGF1c2VkAAAAAAABAAAAS1RyYWNrcyB0aGUgbGFzdCBsZWRnZXIgc2VxdWVuY2UgaW4gd2hpY2ggYSBiYXRjaCB3YXMgZXhlY3V0ZWQgKHBlciBzZW5kZXIpLgAAAAAPTGFzdEJhdGNoTGVkZ2VyAAAAAAEAAAATAAAAAQAAABZTY2hlZHVsZWQgYmF0Y2ggcmVjb3JkAAAAAAAOU2NoZWR1bGVkQmF0Y2gAAAAAAAEAAAAGAAAAAAAAAB1Db3VudGVyIGZvciBzY2hlZHVsZWQgYmF0Y2hlcwAAAAAAABNTY2hlZHVsZWRCYXRjaENvdW50AAAAAAAAAAAmQ29uZmlndXJhYmxlIG5ldHdvcmsgdGhyb3R0bGluZyBsaW1pdHMAAAAAAA5UaHJvdHRsZUNvbmZpZwAAAAAAAQAAAEFDb21wcmVzc2VkIGJhdGNoIHN0YXR1cyBtYXAgZm9yIHN0b3JhZ2Ugb3B0aW1pemF0aW9uIChJc3N1ZSAjNTk5KQAAAAAAAA5CYXRjaFN0YXR1c01hcAAAAAAAAQAAAAYAAAAAAAAAQEF1dG8tcmVmdW5kIGNvbmZpZ3VyYXRpb24gZm9yIGRpc3RyaWJ1dGlvbiBhY2NvdW50cyAoSXNzdWUgIzYwMCkAAAAMUmVmdW5kQ29uZmlnAAAAAAAAADBTdG9yYWdlIGZvcm1hdCB2ZXJzaW9uIGZvciB1cGdyYWRlIGNvbXBhdGliaWxpdHkAAAAMU3RhdGVWZXJzaW9uAAAAAAAAAChQcm9wb3NlZCBuZXcgYWRtaW4gZm9yIHR3by1zdGVwIHRyYW5zZmVyAAAADFBlbmRpbmdBZG1pbgAAAAAAAAAAAAAAD0NvbnRyYWN0VmVyc2lvbgAAAAAAAAAAAAAAAA5VcGdyYWRlSGlzdG9yeQAA",
        "AAAAAAAAADRSZXR1cm5zIHRoZSBodW1hbi1yZWFkYWJsZSBjb250cmFjdCBuYW1lIChTRVAtMDAzNCkuAAAABG5hbWUAAAAAAAAAAQAAABA=",
        "AAAAAAAAAC9SZXR1cm5zIHRoZSBjb250cmFjdCB2ZXJzaW9uIHN0cmluZyAoU0VQLTAwMzQpLgAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjb250cmFjdCBhdXRob3IgLyBvcmdhbml6YXRpb24gKFNFUC0wMDM0KS4AAAAAAAZhdXRob3IAAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAEhJbml0aWFsaXplcyB0aGUgY29udHJhY3Qgd2l0aCBhbiBhZG1pbiBhbmQgZGVmYXVsdCBtYWludGVuYW5jZSBzZXR0aW5ncy4AAAAKaW5pdGlhbGl6ZQAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAQZGVwbG95ZWRfdmVyc2lvbgAAAAAAAAABAAAAEA==",
        "AAAAAAAAAAAAAAAPdXBncmFkZV9oaXN0b3J5AAAAAAAAAAABAAAD6gAAB9AAAAANVXBncmFkZVJlY29yZAAAAA==",
        "AAAAAAAAAAAAAAAMbWFya191cGdyYWRlAAAAAQAAAAAAAAALbmV3X3ZlcnNpb24AAAAAEAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAChUcmFuc2ZlcnMgdGhlIGFkbWluIHJvbGUgdG8gYG5ld19hZG1pbmAuAAAACXNldF9hZG1pbgAAAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAIFQcm9wb3NlcyBhIG5ldyBhZG1pbiBmb3IgdGhlIHR3by1zdGVwIGFkbWluIHRyYW5zZmVyLgpTdG9yZXMgYG5ld19hZG1pbmAgYXMgYFBlbmRpbmdBZG1pbmAuIE9ubHkgdGhlIGN1cnJlbnQgYWRtaW4gbWF5IGNhbGwgdGhpcy4AAAAAAAAWcHJvcG9zZV9hZG1pbl90cmFuc2ZlcgAAAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAJlBY2NlcHRzIGEgcGVuZGluZyBhZG1pbiB0cmFuc2Zlci4gT25seSB0aGUgcHJvcG9zZWQgYWRtaW4gbWF5IGNhbGwgdGhpcy4KVXBkYXRlcyB0aGUgYEFkbWluYCB0byB0aGUgY2FsbGVyLCByZW1vdmVzIGBQZW5kaW5nQWRtaW5gLCBhbmQgZXh0ZW5kcyBjb3JlIFRUTC4AAAAAAAAVYWNjZXB0X2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAGxDYW5jZWxzIGEgcGVuZGluZyBhZG1pbiB0cmFuc2Zlci4gT25seSB0aGUgY3VycmVudCBhZG1pbiBtYXkgY2FsbCB0aGlzLgpSZW1vdmVzIGBQZW5kaW5nQWRtaW5gIGZyb20gc3RvcmFnZS4AAAAVY2FuY2VsX2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAC1SZXR1cm5zIHRoZSBjdXJyZW50bHkgcHJvcG9zZWQgYWRtaW4sIGlmIGFueS4AAAAAAAARZ2V0X3BlbmRpbmdfYWRtaW4AAAAAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAElSZXR1cm5zIHRoZSBmdWxsIHBlbmRpbmcgYWRtaW4gdHJhbnNmZXIgcmVjb3JkIGluY2x1ZGluZyBleHBpcnkgc2VxdWVuY2UuAAAAAAAAGmdldF9wZW5kaW5nX2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAQAAA+gAAAfQAAAAFFBlbmRpbmdBZG1pblRyYW5zZmVy",
        "AAAAAAAAAEBFeHRlbmRzIFRUTCBmb3IgY3JpdGljYWwgY29udHJhY3Qgc3RhdGUgdG8gcmVkdWNlIGFyY2hpdmFsIHJpc2suAAAACGJ1bXBfdHRsAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAP1QYXVzZSBvciB1bnBhdXNlIHRoZSBjb250cmFjdC4gV2hlbiBwYXVzZWQsIGFsbCBgZXhlY3V0ZV9iYXRjaCpgCm9wZXJhdGlvbnMgYXJlIHJlamVjdGVkIHdpdGggYENvbnRyYWN0UGF1c2VkYC4gQWRtaW5pc3RyYXRpdmUKZnVuY3Rpb25zIChzZXRfYWRtaW4sIHNldF9saW1pdHMsIGJ1bXBfdHRsKSByZW1haW4gYXZhaWxhYmxlLgoKT25seSB0aGUgY3VycmVudCBhZG1pbiAobXVsdGktc2lnIGFkbWluaXN0cmF0b3IpIG1heSBjYWxsIHRoaXMuAAAAAAAACnNldF9wYXVzZWQAAAAAAAEAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAADNSZXR1cm5zIGB0cnVlYCBpZiB0aGUgY29udHJhY3QgaXMgY3VycmVudGx5IHBhdXNlZC4AAAAACWlzX3BhdXNlZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAHFTZXQgZGVmYXVsdCBsaW1pdHMgYXBwbGllZCB0byBhbGwgYWNjb3VudHMgdGhhdCBkb24ndCBoYXZlIG92ZXJyaWRlcy4KQSBjYXAgb2YgMCBtZWFucyAidW5saW1pdGVkIiBmb3IgdGhhdCB0aWVyLgAAAAAAABJzZXRfZGVmYXVsdF9saW1pdHMAAAAAAAMAAAAAAAAABWRhaWx5AAAAAAAACwAAAAAAAAAGd2Vla2x5AAAAAAALAAAAAAAAAAdtb250aGx5AAAAAAsAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAFtPdmVycmlkZSBsaW1pdHMgZm9yIGEgc3BlY2lmaWMgdHJ1c3RlZCBhY2NvdW50LgpBIGNhcCBvZiAwIG1lYW5zICJ1bmxpbWl0ZWQiIGZvciB0aGF0IHRpZXIuAAAAABJzZXRfYWNjb3VudF9saW1pdHMAAAAAAAQAAAAAAAAAB2FjY291bnQAAAAAEwAAAAAAAAAFZGFpbHkAAAAAAAALAAAAAAAAAAZ3ZWVrbHkAAAAAAAsAAAAAAAAAB21vbnRobHkAAAAACwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAElSZW1vdmUgcGVyLWFjY291bnQgb3ZlcnJpZGVzIHNvIHRoZSBhY2NvdW50IGZhbGxzIGJhY2sgdG8gZGVmYXVsdCBsaW1pdHMuAAAAAAAAFXJlbW92ZV9hY2NvdW50X2xpbWl0cwAAAAAAAAEAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAE1RdWVyeSB0aGUgZWZmZWN0aXZlIGxpbWl0cyBmb3IgYW4gYWNjb3VudCAocGVyLWFjY291bnQgb3ZlcnJpZGUgb3IgZGVmYXVsdHMpLgAAAAAAABJnZXRfYWNjb3VudF9saW1pdHMAAAAAAAEAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAfQAAAADUFjY291bnRMaW1pdHMAAAA=",
        "AAAAAAAAADBRdWVyeSB0aGUgY3VycmVudCB1c2FnZSBjb3VudGVycyBmb3IgYW4gYWNjb3VudC4AAAARZ2V0X2FjY291bnRfdXNhZ2UAAAAAAAABAAAAAAAAAAdhY2NvdW50AAAAABMAAAABAAAH0AAAAAxBY2NvdW50VXNhZ2U=",
        "AAAAAAAAAQBTZXRzIGdsb2JhbCBvbi1jaGFpbiB0aHJvdHRsaW5nIGZvciBiYXRjaCBzdWJtaXNzaW9ucy4KCmBtYXhfYmF0Y2hfc2l6ZWAgY2FwcyB0aGUgbnVtYmVyIG9mIHBheW1lbnRzIHBlciBiYXRjaCBhbmQgbWF5IG5vdCBleGNlZWQKdGhlIHByb3RvY29sIHNhZmV0eSBjZWlsaW5nIG9mIDEwMC4gYG1pbl9sZWRnZXJfZ2FwYCBjb250cm9scyBob3cgbWFueQpsZWRnZXJzIG11c3Qgc2VwYXJhdGUgdHdvIGJhdGNoZXMgZnJvbSB0aGUgc2FtZSBzZW5kZXIuAAAAE3NldF90aHJvdHRsZV9jb25maWcAAAAAAgAAAAAAAAAObWF4X2JhdGNoX3NpemUAAAAAAAQAAAAAAAAADm1pbl9sZWRnZXJfZ2FwAAAAAAAEAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAACxSZXR1cm5zIHRoZSBhY3RpdmUgdGhyb3R0bGluZyBjb25maWd1cmF0aW9uLgAAABNnZXRfdGhyb3R0bGVfY29uZmlnAAAAAAAAAAABAAAH0AAAAA5UaHJvdHRsZUNvbmZpZwAA",
        "AAAAAAAAAMpDb25maWd1cmVzIGF1dG9tYXRpYyByZS1mdW5kaW5nIGZvciBhIGRpc3RyaWJ1dGlvbiBhY2NvdW50LgpXaGVuIHRoZSBkaXN0cmlidXRpb24gYWNjb3VudCdzIHRva2VuIGJhbGFuY2UgZHJvcHMgYmVsb3cgYHRocmVzaG9sZGAsCmBjaGVja19hbmRfcmVmdW5kYCB3aWxsIHRyYW5zZmVyIGByZWZ1bmRfYW1vdW50YCBmcm9tIGBmdW5kaW5nX3NvdXJjZWAuAAAAAAARc2V0X3JlZnVuZF9jb25maWcAAAAAAAAFAAAAAAAAABRkaXN0cmlidXRpb25fYWNjb3VudAAAABMAAAAAAAAADmZ1bmRpbmdfc291cmNlAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAAAAAAADXJlZnVuZF9hbW91bnQAAAAAAAALAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjdXJyZW50IGF1dG8tcmVmdW5kIGNvbmZpZ3VyYXRpb24sIGlmIHNldC4AAAAAABFnZXRfcmVmdW5kX2NvbmZpZwAAAAAAAAAAAAABAAAD6QAAB9AAAAAMUmVmdW5kQ29uZmlnAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAACZSZW1vdmVzIHRoZSBhdXRvLXJlZnVuZCBjb25maWd1cmF0aW9uLgAAAAAAFHJlbW92ZV9yZWZ1bmRfY29uZmlnAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAPxDaGVja3MgdGhlIGRpc3RyaWJ1dGlvbiBhY2NvdW50IGJhbGFuY2UgYW5kIHRyYW5zZmVycyBgcmVmdW5kX2Ftb3VudGAKZnJvbSB0aGUgZnVuZGluZyBzb3VyY2UgaWYgdGhlIGJhbGFuY2UgaXMgYmVsb3cgdGhlIGNvbmZpZ3VyZWQgdGhyZXNob2xkLgpUaGUgZnVuZGluZyBzb3VyY2UgbXVzdCBhdXRob3JpemUgdGhlIHRyYW5zZmVyLgoKUmV0dXJucyB0aGUgYW1vdW50IHRyYW5zZmVycmVkICgwIGlmIG5vIHJlZnVuZCB3YXMgbmVlZGVkKS4AAAAQY2hlY2tfYW5kX3JlZnVuZAAAAAAAAAABAAAD6QAAAAsAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAUFBcmNoaXZlcyBhIGJhdGNoJ3MgaW5kaXZpZHVhbCBQYXltZW50RW50cnkgcmVjb3JkcyBpbnRvIGEgY29tcHJlc3NlZApzdGF0dXMgbWFwLiBUaGlzIHJlZHVjZXMgdGhlIHN0b3JhZ2UgZm9vdHByaW50IGZyb20gTiBpbmRpdmlkdWFsIGtleXMKdG8gYSBzaW5nbGUga2V5IGhvbGRpbmcgYSBiaXQtcGFja2VkIHN0YXR1cyB2ZWN0b3IuCgpDYWxsIHRoaXMgYWZ0ZXIgYSBiYXRjaCBpcyBmdWxseSBwcm9jZXNzZWQgYW5kIGFsbCByZWZ1bmRzIGFyZSBjb21wbGV0ZS4KSW5kaXZpZHVhbCBQYXltZW50RW50cnkga2V5cyBhcmUgcmVtb3ZlZCBhZnRlciBhcmNoaXZhbC4AAAAAAAAWYXJjaGl2ZV9iYXRjaF9zdGF0dXNlcwAAAAAAAQAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAQAAA+kAAAfQAAAADkJhdGNoU3RhdHVzTWFwAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAHFSZWFkcyBhIHBheW1lbnQgc3RhdHVzIGZyb20gYSBjb21wcmVzc2VkIGJhdGNoIHN0YXR1cyBtYXAuClJldHVybnMgdGhlIFBheW1lbnRTdGF0dXMgZm9yIHRoZSBnaXZlbiBwYXltZW50IGluZGV4LgAAAAAAABNnZXRfYXJjaGl2ZWRfc3RhdHVzAAAAAAIAAAAAAAAACGJhdGNoX2lkAAAABgAAAAAAAAANcGF5bWVudF9pbmRleAAAAAAAAAQAAAABAAAD6QAAB9AAAAANUGF5bWVudFN0YXR1cwAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAADpSZXR1cm5zIHRoZSBjb21wcmVzc2VkIGJhdGNoIHN0YXR1cyBtYXAgZm9yIGEgZ2l2ZW4gYmF0Y2guAAAAAAAUZ2V0X2JhdGNoX3N0YXR1c19tYXAAAAABAAAAAAAAAAhiYXRjaF9pZAAAAAYAAAABAAAD6QAAB9AAAAAOQmF0Y2hTdGF0dXNNYXAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAHRSZWR1Y2VzIFRUTCBvbiBvbGQgYmF0Y2ggcmVjb3JkcyB0byBmcmVlIHN0b3JhZ2Ugc29vbmVyLgpDYWxsIHBlcmlvZGljYWxseSBmb3IgYmF0Y2hlcyBvbGRlciB0aGFuIHRoZSBhY3RpdmUgd2luZG93LgAAABByZWR1Y2VfYmF0Y2hfdHRsAAAAAQAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAATFFc3RpbWF0ZXMgdGhlIGZlZSBidWRnZXQgZm9yIGEgYmF0Y2ggdXNpbmcgYW4gZXh0ZXJuYWxseSBzdXBwbGllZApjdXJyZW50IGJhc2UgZmVlIGZyb20gSG9yaXpvbiBvciB0cmFuc2FjdGlvbiBzaW11bGF0aW9uLgoKVGhlIGNvbnRyYWN0IGNhbm5vdCBmZXRjaCBIb3Jpem9uIGRhdGEgb24tY2hhaW4sIHNvIGNhbGxlcnMgcGFzcyB0aGUKb2JzZXJ2ZWQgYmFzZSBmZWUgaW4gc3Ryb29wcy4gVGhlIGVzdGltYXRlIGluY2x1ZGVzIG9uZSBiYXRjaCBvdmVyaGVhZApvcGVyYXRpb24gcGx1cyBvbmUgb3BlcmF0aW9uIHBlciBwYXltZW50LgAAAAAAABJlc3RpbWF0ZV9iYXRjaF9mZWUAAAAAAAMAAAAAAAAADXBheW1lbnRfY291bnQAAAAAAAAEAAAAAAAAABBiYXNlX2ZlZV9zdHJvb3BzAAAACwAAAAAAAAARZmVlX2J1bXBfcmVxdWlyZWQAAAAAAAABAAAAAQAAA+kAAAfQAAAAC0ZlZUVzdGltYXRlAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAACtHYXMtb3B0aW1pemVkIGFsbC1vci1ub3RoaW5nIGJhdGNoIHBheW1lbnQuAAAAAA1leGVjdXRlX2JhdGNoAAAAAAAABAAAAAAAAAAGc2VuZGVyAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACHBheW1lbnRzAAAD6gAAB9AAAAAJUGF5bWVudE9wAAAAAAAAAAAAABFleHBlY3RlZF9zZXF1ZW5jZQAAAAAAAAYAAAABAAAD6QAAAAYAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAExHYXMtb3B0aW1pemVkIGJlc3QtZWZmb3J0IGJhdGNoIHBheW1lbnQgKGxlZ2FjeSDigJQgbm8gcGVyLXBheW1lbnQgZW50cmllcykuAAAAFWV4ZWN1dGVfYmF0Y2hfcGFydGlhbAAAAAAAAAQAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAhwYXltZW50cwAAA+oAAAfQAAAACVBheW1lbnRPcAAAAAAAAAAAAAARZXhwZWN0ZWRfc2VxdWVuY2UAAAAAAAAGAAAAAQAAA+kAAAfQAAAAEkJhdGNoUGFydGlhbFJlc3VsdAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAABABVbmlmaWVkIGJhdGNoIGVudHJ5IHBvaW50IHdpdGggYSBydW50aW1lIGBhbGxfb3Jfbm90aGluZ2AgZmxhZy4KClRoaXMgZnVuY3Rpb24gc2VydmVzIGFzIHRoZSBwcmltYXJ5IGVudHJ5IHBvaW50IGZvciBiYXRjaCBwYXltZW50cywgc3VwcG9ydGluZwp0d28gZGlzdGluY3QgbW9kZXMgb2YgZXhlY3V0aW9uIHRvIGJhbGFuY2Ugc3RyaWN0IGF0b21pY2l0eSB3aXRoIHJlc2lsaWVuY2UuCgojIyMgYGFsbF9vcl9ub3RoaW5nID0gdHJ1ZWAgKFN0cmljdCBNb2RlKQotICoqQXRvbWljaXR5Kio6IFRoZSBlbnRpcmUgYmF0Y2ggc3VjY2VlZHMgb3IgdGhlIGVudGlyZSBjYWxsIHJldmVydHMuCi0gKipWYWxpZGF0aW9uKio6IEV2ZXJ5IHBheW1lbnQgYW1vdW50IGlzIHZhbGlkYXRlZCAobXVzdCBiZSA+IDApIGJlZm9yZQphbnkgZnVuZHMgbW92ZS4KLSAqKlRyYW5zZmVyKio6IEZ1bmRzIG1vdmUgZGlyZWN0bHkgZnJvbSBgc2VuZGVyYCB0byBlYWNoIGByZWNpcGllbnRgLgotICoqQXVkaXRhYmlsaXR5Kio6IE9uIHN1Y2Nlc3MsIGVhY2ggcGF5bWVudCBpcyByZWNvcmRlZCBhcyBgU2VudGAuCgojIyMgYGFsbF9vcl9ub3RoaW5nID0gZmFsc2VgIChSZXNpbGllbnQvUGFydGlhbCBNb2RlKQotICoqQmVzdC1lZmZvcnQqKjogVmFsaWQgcGF5bWVudHMgZXhlY3V0ZSBpbW1lZGlhdGVseTsgaW52YWxpZCBvbmVzIGFyZSBza2lwcGVkLgotICoqRXNjcm93IE1lY2hhbmlzbSoqOiBGdW5kcyBmb3IgdGhlIGVudGlyZSBiYXRjaCAoc3VtIG9mIHBvc2l0aXZlIGFtb3VudHMpCmFyZSBmaXJzdCBwdWxsZWQgaW50byB0aGUgY29udHJhY3QuCi0gKipTdGF0ZSBUcmFja2luZyoqOgotIFN1Y2Nlc3NmdWwgdHJhbnNmZXJzIGFyZSBtYXJrZWQgYFNlbnRgLgotIEZhaWxlZCB0cmFuc2ZlcnMgKGUuZy4gaW52YWxpZCBhbW91bnQpIGFyZSBtYXJrZWQgYEZhaWxlZGAuCi0gKipNYW51YWwgUmVjb3ZlcnkqKjogRnVuZHMgYXNzb2NpYXRlZCB3aXRoIGBGYWlsZWRgIGVudHJpZXMgcmVtYWluIGluIHRoZQpjb250cmFjdCBhAAAAEGV4ZWN1dGVfYmF0Y2hfdjIAAAAFAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAIcGF5bWVudHMAAAPqAAAH0AAAAAlQYXltZW50T3AAAAAAAAAAAAAAEWV4cGVjdGVkX3NlcXVlbmNlAAAAAAAABgAAAAAAAAAOYWxsX29yX25vdGhpbmcAAAAAAAEAAAABAAAD6QAAAAYAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAABABSZWZ1bmQgYSBzaW5nbGUgYEZhaWxlZGAgcGF5bWVudCBmcm9tIGFuIGBleGVjdXRlX2JhdGNoX3YyYCBwYXJ0aWFsCmJhdGNoIGJhY2sgdG8gdGhlIG9yaWdpbmFsIGJhdGNoIHNlbmRlci4KClRoaXMgZnVuY3Rpb24gaW1wbGVtZW50cyBhIHNlY3VyZSByZWNvdmVyeSBwYXRoIGZvciBmdW5kcyB0aGF0IHdlcmUKZWFybWFya2VkIGZvciBhIHBheW1lbnQgdGhhdCBmYWlsZWQgdmFsaWRhdGlvbi4KCiMjIyBTZWN1cml0eSBNb2RlbAotICoqRml4ZWQgRGVzdGluYXRpb24qKjogRnVuZHMgYXJlICphbHdheXMqIHJldHVybmVkIHRvIGBCYXRjaFJlY29yZC5zZW5kZXJgLgotICoqTm8gQXV0aG9yaXphdGlvbiBSZXF1aXJlZCoqOiBTaW5jZSB0aGUgZGVzdGluYXRpb24gaXMgZml4ZWQgdG8gdGhlCm9yaWdpbmFsIGZ1bmRlciwgYW55b25lIGNhbiB0cmlnZ2VyIHRoZSByZWZ1bmQgKGUuZy4gYSBtYWludGVuYW5jZSBib3QpCndpdGhvdXQgcmlza2luZyBmdW5kIGRpdmVyc2lvbi4KCiMjIyBTdGF0ZSBUcmFuc2l0aW9uCmBGYWlsZWRgIOKGkiBgUmVmdW5kZWRgIChQcmV2ZW50cyBkb3VibGUtcmVmdW5kaW5nKS4KCiMjIyBSZWZ1bmQgQWNjb3VudGluZwotIElmIGBlbnRyeS5hbW91bnQgPiAwYCwgdGhlIGhlbGQgZnVuZHMgYXJlIHRyYW5zZmVycmVkIGJhY2sgdG8gdGhlIHNlbmRlcgphbmQgYGJhdGNoLnRvdGFsX3JlZnVuZGVkYCBpcyBpbmNyZW1lbnRlZC4KLSBJZiBgZW50cnkuYW1vdW50IDw9IDBgLCBubyB0cmFuc2ZlciBvY2N1cnMgKG5vIGZ1bmRzIHdlcmUgZXZlciBwdWxsZWQpLApidXQgdGhlIHN0YXR1cyBpcyBzdGlsbCB0cmFuc2l0aW9uZWQgdG8gYFJlZnVuZGVkYCBmb3IgYXVkaXQgY29uc2lzdGVuY3kuCi0gKipHdWFyZCoqOiBgdG90YWxfcmVmdW5kZWRgIG11c3Qgbm90IGV4Y2VlZCBgdG90YWxfZmFpbGVkX2Ftb3VudGAgYWZ0ZXIKdGhlIG9wZXJhdGlvbiDigJQgdGhpcyBwcmV2ZW50cyBvdmVyLXJlZnVuZGluZy4KCiMjIyBFcnJvcnMKfCBDb2RlIHwgTWVhbmluZyB8CnwtLS0tLS18AAAAFXJlZnVuZF9mYWlsZWRfcGF5bWVudAAAAAAAAAIAAAAAAAAACGJhdGNoX2lkAAAABgAAAAAAAAANcGF5bWVudF9pbmRleAAAAAAAAAQAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAY9TY2hlZHVsZXMgYSBiYXRjaCBwYXltZW50IHRvIGJlIGV4ZWN1dGVkIG5vIGVhcmxpZXIgdGhhbgpgZXhlY3V0ZV9hZnRlcl9sZWRnZXJgLiBGdW5kcyBhcmUgcHVsbGVkIGZyb20gdGhlIHNlbmRlciBhdCBzY2hlZHVsZQp0aW1lIGFuZCBoZWxkIGJ5IHRoZSBjb250cmFjdCB1bnRpbCBleGVjdXRpb24gb3IgY2FuY2VsbGF0aW9uLgoKIyMjIFNlY3VyaXR5Ci0gT25seSB0aGUgc2VuZGVyIGNhbiBjYW5jZWwgdGhlIHNjaGVkdWxlZCBiYXRjaCBhbmQgcmVjbGFpbSBoZWxkIGZ1bmRzLgotIEV4ZWN1dGlvbiBpcyBvcGVuIHRvIGFueW9uZSBvbmNlIHRoZSBsZWRnZXIgY29uZGl0aW9uIGlzIG1ldCAoZS5nLiBhCmtlZXBlciBvciB0aGUgc2VuZGVyIHRoZW1zZWx2ZXMpLCBlbnN1cmluZyBsaXZlbmVzcy4AAAAADnNjaGVkdWxlX2JhdGNoAAAAAAAEAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAIcGF5bWVudHMAAAPqAAAH0AAAAAlQYXltZW50T3AAAAAAAAAAAAAAFGV4ZWN1dGVfYWZ0ZXJfbGVkZ2VyAAAABAAAAAEAAAPpAAAABgAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAOVFeGVjdXRlcyBhIHByZXZpb3VzbHkgc2NoZWR1bGVkIGJhdGNoIG9uY2UgdGhlIHRhcmdldCBsZWRnZXIgaGFzIGJlZW4KcmVhY2hlZC4gRnVuZHMgd2VyZSBhbHJlYWR5IHB1bGxlZCBhdCBzY2hlZHVsZSB0aW1lIGFuZCBhcmUgZGlzdHJpYnV0ZWQKZnJvbSB0aGUgY29udHJhY3QncyBiYWxhbmNlLiBPcGVuIHRvIGFueSBjYWxsZXIgb25jZSB0aGUgbGVkZ2VyIGNvbmRpdGlvbgppcyBzYXRpc2ZpZWQuAAAAAAAAF2V4ZWN1dGVfc2NoZWR1bGVkX2JhdGNoAAAAAAEAAAAAAAAADHNjaGVkdWxlZF9pZAAAAAYAAAABAAAD6QAAAAYAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAHVDYW5jZWxzIGEgcGVuZGluZyBzY2hlZHVsZWQgYmF0Y2ggYW5kIHJldHVybnMgaGVsZCBmdW5kcyB0byB0aGUgb3JpZ2luYWwKc2VuZGVyLiBPbmx5IHRoZSBvcmlnaW5hbCBzZW5kZXIgbWF5IGNhbmNlbC4AAAAAAAAWY2FuY2VsX3NjaGVkdWxlZF9iYXRjaAAAAAAAAgAAAAAAAAAGc2VuZGVyAAAAAAATAAAAAAAAAAxzY2hlZHVsZWRfaWQAAAAGAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAACdSZXR1cm5zIGEgc2NoZWR1bGVkIGJhdGNoIHJlY29yZCBieSBJRC4AAAAAE2dldF9zY2hlZHVsZWRfYmF0Y2gAAAAAAQAAAAAAAAAMc2NoZWR1bGVkX2lkAAAABgAAAAEAAAPpAAAH0AAAAA5TY2hlZHVsZWRCYXRjaAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAEBRdWVyeSB0aGUgc3RhdHVzIGFuZCBkZXRhaWxzIG9mIGEgc2luZ2xlIHBheW1lbnQgd2l0aGluIGEgYmF0Y2guAAAAEWdldF9wYXltZW50X2VudHJ5AAAAAAAAAgAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAAAAAA1wYXltZW50X2luZGV4AAAAAAAABAAAAAEAAAPpAAAH0AAAAAxQYXltZW50RW50cnkAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAMZ2V0X3NlcXVlbmNlAAAAAAAAAAEAAAAG",
        "AAAAAAAAAAAAAAAJZ2V0X2JhdGNoAAAAAAAAAQAAAAAAAAAIYmF0Y2hfaWQAAAAGAAAAAQAAA+kAAAfQAAAAC0JhdGNoUmVjb3JkAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAPZ2V0X2JhdGNoX2NvdW50AAAAAAAAAAABAAAABg==",
        "AAAAAAAAAElSZXR1cm5zIHRoZSBsZWRnZXIgc2VxdWVuY2Ugb2YgdGhlIGxhc3QgYmF0Y2ggZXhlY3V0ZWQgYnkgYSBnaXZlbiBzZW5kZXIuAAAAAAAAFWdldF9sYXN0X2JhdGNoX2xlZGdlcgAAAAAAAAEAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAEAAAAE",
        "AAAAAAAAAdFBZG1pbi1vbmx5IHN0YXRlIG1pZ3JhdGlvbiBlbnRyeXBvaW50IChJc3N1ZSAjMTc1NSkuCgpBZHZhbmNlcyBgU3RhdGVWZXJzaW9uYCBpbiBwZXJzaXN0ZW50IHN0b3JhZ2UgdG8gYHRvX3ZlcnNpb25gIHNvIHRoYXQKZnV0dXJlIGBjaGVja19zdGF0ZV92ZXJzaW9uYCBjYWxscyBkbyBub3QgcmUtYXBwbHkgYWxyZWFkeS1hcHBsaWVkCnNjaGVtYSB0cmFuc2Zvcm1zLgoKIyBSdWxlcwotIGB0b192ZXJzaW9uYCBtdXN0IGJlIGdyZWF0ZXIgdGhhbiB0aGUgY3VycmVudCBzdG9yZWQgdmVyc2lvbiAobm8KZG93bmdyYWRlcywgbm8gbm8tb3BzKS4KLSBgdG9fdmVyc2lvbmAgbXVzdCBub3QgZXhjZWVkIHRoZSBjb21waWxlLXRpbWUgYFNUQVRFX1ZFUlNJT05gCmNvbnN0YW50IChwYW5pY3M6IGluZGljYXRlcyBhIHN0YWxlIFdBU00pLgotIE9ubHkgdGhlIGN1cnJlbnQgYWRtaW4gbWF5IGNhbGwgdGhpcyBmdW5jdGlvbi4AAAAAAAAHbWlncmF0ZQAAAAABAAAAAAAAAAp0b192ZXJzaW9uAAAAAAAEAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        initialize: this.txFromJSON<Result<void>>,
        deployed_version: this.txFromJSON<string>,
        upgrade_history: this.txFromJSON<Array<UpgradeRecord>>,
        mark_upgrade: this.txFromJSON<Result<void>>,
        set_admin: this.txFromJSON<Result<void>>,
        propose_admin_transfer: this.txFromJSON<Result<void>>,
        accept_admin_transfer: this.txFromJSON<Result<void>>,
        cancel_admin_transfer: this.txFromJSON<Result<void>>,
        get_pending_admin: this.txFromJSON<Option<string>>,
        get_pending_admin_transfer: this.txFromJSON<Option<PendingAdminTransfer>>,
        bump_ttl: this.txFromJSON<Result<void>>,
        set_paused: this.txFromJSON<Result<void>>,
        is_paused: this.txFromJSON<boolean>,
        set_default_limits: this.txFromJSON<Result<void>>,
        set_account_limits: this.txFromJSON<Result<void>>,
        remove_account_limits: this.txFromJSON<Result<void>>,
        get_account_limits: this.txFromJSON<AccountLimits>,
        get_account_usage: this.txFromJSON<AccountUsage>,
        set_throttle_config: this.txFromJSON<Result<void>>,
        get_throttle_config: this.txFromJSON<ThrottleConfig>,
        set_refund_config: this.txFromJSON<Result<void>>,
        get_refund_config: this.txFromJSON<Result<RefundConfig>>,
        remove_refund_config: this.txFromJSON<Result<void>>,
        check_and_refund: this.txFromJSON<Result<i128>>,
        archive_batch_statuses: this.txFromJSON<Result<BatchStatusMap>>,
        get_archived_status: this.txFromJSON<Result<PaymentStatus>>,
        get_batch_status_map: this.txFromJSON<Result<BatchStatusMap>>,
        reduce_batch_ttl: this.txFromJSON<Result<void>>,
        estimate_batch_fee: this.txFromJSON<Result<FeeEstimate>>,
        execute_batch: this.txFromJSON<Result<u64>>,
        execute_batch_partial: this.txFromJSON<Result<BatchPartialResult>>,
        execute_batch_v2: this.txFromJSON<Result<u64>>,
        refund_failed_payment: this.txFromJSON<Result<void>>,
        schedule_batch: this.txFromJSON<Result<u64>>,
        execute_scheduled_batch: this.txFromJSON<Result<u64>>,
        cancel_scheduled_batch: this.txFromJSON<Result<void>>,
        get_scheduled_batch: this.txFromJSON<Result<ScheduledBatch>>,
        get_payment_entry: this.txFromJSON<Result<PaymentEntry>>,
        get_sequence: this.txFromJSON<u64>,
        get_batch: this.txFromJSON<Result<BatchRecord>>,
        get_batch_count: this.txFromJSON<u64>,
        get_last_batch_ledger: this.txFromJSON<u32>,
        migrate: this.txFromJSON<Result<void>>
  }
}