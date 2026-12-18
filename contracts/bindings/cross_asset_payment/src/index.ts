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




export const CrossAssetPaymentError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"NotInitialized"},
  3: {message:"Unauthorized"},
  4: {message:"InvalidAmount"},
  5: {message:"EmptyRoutingFields"},
  6: {message:"PaymentNotFound"},
  7: {message:"PaymentNotPending"},
  8: {message:"InvalidStatusTransition"},
  9: {message:"AdminMismatch"},
  10: {message:"LedgerReplayDetected"},
  11: {message:"ContractPaused"},
  12: {message:"SameReceiverAndAsset"},
  13: {message:"NotProposedAdmin"},
  14: {message:"NoPendingAdminTransfer"},
  15: {message:"ExternalTransferFailed"},
  16: {message:"PaymentNotExpired"},
  17: {message:"UpgradeVersionUnchanged"},
  18: {message:"AdminTransferExpired"}
}












export type DataKey = {tag: "Admin", values: void} | {tag: "Payment", values: readonly [u64]} | {tag: "PaymentCount", values: void} | {tag: "LastPaymentLedger", values: readonly [string]} | {tag: "PendingAdmin", values: void} | {tag: "Paused", values: void} | {tag: "ContractVersion", values: void} | {tag: "UpgradeHistory", values: void} | {tag: "StateVersion", values: void};


export interface PaymentRecord {
  amount: i128;
  anchor_id: string;
  asset: string;
  expires_after_ledger: u32;
  from: string;
  receiver_id: string;
  status: string;
  target_asset: string;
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
   * Construct and simulate a init transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initializes the contract with an admin and resets the payment counter.
   */
  init: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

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
   * Construct and simulate a bump_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Extends TTL for critical config and counter keys.
   */
  bump_ttl: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a propose_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Proposes a new admin address. The current admin must authorize this call.
   * 
   * The proposed admin must then call `accept_admin_transfer` to complete
   * the handoff. Only one pending transfer can exist at a time; calling this
   * again replaces the previous proposal.
   */
  propose_admin_transfer: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a accept_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Accepts the pending admin transfer. Must be called by the proposed admin.
   * 
   * On success the caller becomes the new admin and the pending proposal is
   * cleared, completing the two-step handoff.
   */
  accept_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels the pending admin transfer proposal. Only the current admin may call this.
   * Emits `AdminTransferCancelledEvent` including the cancelled proposed admin so
   * off-chain monitors can see which proposal was withdrawn (#877).
   */
  cancel_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pending_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the pending admin address if a transfer has been proposed, or `None`.
   */
  get_pending_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_pending_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the full pending admin transfer record including expiry sequence.
   */
  get_pending_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Option<PendingAdminTransfer>>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pauses or unpauses the contract (admin-only circuit breaker).
   * 
   * When paused, all payment operations (`initiate_payment`,
   * `update_status`, `complete_payment`, `fail_payment`) are
   * rejected with `ContractPaused`. Administrative and read-only
   * functions remain available.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether the contract is currently paused.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a initiate_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initiates a cross-asset payment and escrows the source asset in the contract.
   */
  initiate_payment: ({from, amount, asset, receiver_id, target_asset, anchor_id}: {from: string, amount: i128, asset: string, receiver_id: string, target_asset: string, anchor_id: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a update_status transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Updates the stored status for a payment record (admin only).
   * 
   * Enforces state machine rules:
   * - `pending` may transition to `process`, `complete`, or `failed`.
   * - `process` may transition to `complete` or `failed`.
   * - `complete` and `failed` are terminal — no further transitions allowed.
   */
  update_status: ({payment_id, new_status}: {payment_id: u64, new_status: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a complete_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Completes a pending payment and releases escrowed funds to the recipient.
   */
  complete_payment: ({admin, payment_id, recipient}: {admin: string, payment_id: u64, recipient: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a fail_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Marks a pending payment as failed and refunds escrowed funds to the sender.
   */
  fail_payment: ({admin, payment_id}: {admin: string, payment_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a expire_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  expire_payment: ({admin, payment_id}: {admin: string, payment_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the stored payment details when present.
   */
  get_payment: ({payment_id}: {payment_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PaymentRecord>>>

  /**
   * Construct and simulate a get_payment_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the total number of payments created by this contract.
   */
  get_payment_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_last_payment_ledger transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the last ledger in which the sender initiated a payment.
   */
  get_last_payment_ledger: ({sender}: {sender: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only state migration entrypoint (Issue #1755).
   * 
   * Advances the stored `StateVersion` to `to_version`.  Downgrades
   * (to_version ≤ current) are rejected; exceeding the compiled constant
   * panics to surface a deploy mismatch before any state is written.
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
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAAFkNyb3NzQXNzZXRQYXltZW50RXJyb3IAAAAAABIAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAAQAAAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAAAIAAAAAAAAADFVuYXV0aG9yaXplZAAAAAMAAAAAAAAADUludmFsaWRBbW91bnQAAAAAAAAEAAAAAAAAABJFbXB0eVJvdXRpbmdGaWVsZHMAAAAAAAUAAAAAAAAAD1BheW1lbnROb3RGb3VuZAAAAAAGAAAAAAAAABFQYXltZW50Tm90UGVuZGluZwAAAAAAAAcAAAAAAAAAF0ludmFsaWRTdGF0dXNUcmFuc2l0aW9uAAAAAAgAAAAAAAAADUFkbWluTWlzbWF0Y2gAAAAAAAAJAAAAAAAAABRMZWRnZXJSZXBsYXlEZXRlY3RlZAAAAAoAAAAAAAAADkNvbnRyYWN0UGF1c2VkAAAAAAALAAAAAAAAABRTYW1lUmVjZWl2ZXJBbmRBc3NldAAAAAwAAAAAAAAAEE5vdFByb3Bvc2VkQWRtaW4AAAANAAAAAAAAABZOb1BlbmRpbmdBZG1pblRyYW5zZmVyAAAAAAAOAAAAAAAAABZFeHRlcm5hbFRyYW5zZmVyRmFpbGVkAAAAAAAPAAAAAAAAABFQYXltZW50Tm90RXhwaXJlZAAAAAAAABAAAAAAAAAAF1VwZ3JhZGVWZXJzaW9uVW5jaGFuZ2VkAAAAABEAAAAAAAAAFEFkbWluVHJhbnNmZXJFeHBpcmVkAAAAEg==",
        "AAAABQAAAEhFbWl0dGVkIHdoZW4gdGhlIGN1cnJlbnQgYWRtaW4gcHJvcG9zZXMgYSBuZXcgYWRtaW4gKHR3by1zdGVwIHRyYW5zZmVyKS4AAAAAAAAAGkFkbWluVHJhbnNmZXJQcm9wb3NlZEV2ZW50AAAAAAABAAAAHWFkbWluX3RyYW5zZmVyX3Byb3Bvc2VkX2V2ZW50AAAAAAAAAgAAAAAAAAANY3VycmVudF9hZG1pbgAAAAAAABMAAAAAAAAAAAAAAA5wcm9wb3NlZF9hZG1pbgAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAE9FbWl0dGVkIHdoZW4gdGhlIHByb3Bvc2VkIGFkbWluIGFjY2VwdHMgdGhlIHRyYW5zZmVyIGFuZCBiZWNvbWVzIHRoZSBuZXcgYWRtaW4uAAAAAAAAAAAaQWRtaW5UcmFuc2ZlckFjY2VwdGVkRXZlbnQAAAAAAAEAAAAdYWRtaW5fdHJhbnNmZXJfYWNjZXB0ZWRfZXZlbnQAAAAAAAACAAAAAAAAAAlvbGRfYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAMhFbWl0dGVkIHdoZW4gdGhlIGN1cnJlbnQgYWRtaW4gY2FuY2VscyBhIHBlbmRpbmcgYWRtaW4gdHJhbnNmZXIuCk1pcnJvcnMgdGhlIHNoYXBlIG9mIGBBZG1pblRyYW5zZmVyUHJvcG9zZWRFdmVudGAgc28gb2ZmLWNoYWluIG1vbml0b3JzCmNhbiBjb3JyZWxhdGUgYSBjYW5jZWxsYXRpb24gd2l0aCB0aGUgb3JpZ2luYWwgcHJvcG9zYWwgKCM4NzcpLgAAAAAAAAAbQWRtaW5UcmFuc2ZlckNhbmNlbGxlZEV2ZW50AAAAAAEAAAAeYWRtaW5fdHJhbnNmZXJfY2FuY2VsbGVkX2V2ZW50AAAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAAAAAA9jYW5jZWxsZWRfYWRtaW4AAAAAEwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAFVBheW1lbnRJbml0aWF0ZWRFdmVudAAAAAAAAAEAAAAXcGF5bWVudF9pbml0aWF0ZWRfZXZlbnQAAAAAAwAAAAAAAAAKcGF5bWVudF9pZAAAAAAABgAAAAEAAAAAAAAABGZyb20AAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAGVBheW1lbnRTdGF0dXNVcGRhdGVkRXZlbnQAAAAAAAABAAAAHHBheW1lbnRfc3RhdHVzX3VwZGF0ZWRfZXZlbnQAAAACAAAAAAAAAApwYXltZW50X2lkAAAAAAAGAAAAAQAAAAAAAAAKbmV3X3N0YXR1cwAAAAAAEQAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAE0VzY3Jvd1JlbGVhc2VkRXZlbnQAAAAAAQAAABVlc2Nyb3dfcmVsZWFzZWRfZXZlbnQAAAAAAAADAAAAAAAAAApwYXltZW50X2lkAAAAAAAGAAAAAQAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAE0VzY3Jvd1JlZnVuZGVkRXZlbnQAAAAAAQAAABVlc2Nyb3dfcmVmdW5kZWRfZXZlbnQAAAAAAAADAAAAAAAAAApwYXltZW50X2lkAAAAAAAGAAAAAQAAAAAAAAAGc2VuZGVyAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAGUNyb3NzQ29udHJhY3RGYWlsdXJlRXZlbnQAAAAAAAABAAAAHGNyb3NzX2NvbnRyYWN0X2ZhaWx1cmVfZXZlbnQAAAAEAAAAAAAAAApwYXltZW50X2lkAAAAAAAGAAAAAQAAAAAAAAAFYXNzZXQAAAAAAAATAAAAAAAAAAAAAAAQYXR0ZW1wdGVkX2Ftb3VudAAAAAsAAAAAAAAAAAAAAAZyZWFzb24AAAAAABEAAAAAAAAAAg==",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gdGhlIGNvbnRyYWN0IGlzIHBhdXNlZCBvciB1bnBhdXNlZCAoY2lyY3VpdCBicmVha2VyKS4AAAAAAAAAAAAaQ29udHJhY3RTdGF0dXNDaGFuZ2VkRXZlbnQAAAAAAAEAAAAdY29udHJhY3Rfc3RhdHVzX2NoYW5nZWRfZXZlbnQAAAAAAAACAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAAAAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAF1ZlcnNpb25Jbml0aWFsaXplZEV2ZW50AAAAAAEAAAAZdmVyc2lvbl9pbml0aWFsaXplZF9ldmVudAAAAAAAAAIAAAAAAAAAB3ZlcnNpb24AAAAAEAAAAAAAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAFUNvbnRyYWN0VXBncmFkZWRFdmVudAAAAAAAAAEAAAAXY29udHJhY3RfdXBncmFkZWRfZXZlbnQAAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAQcHJldmlvdXNfdmVyc2lvbgAAABAAAAAAAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAAAAAAAAPbGVkZ2VyX3NlcXVlbmNlAAAAAAQAAAAAAAAAAg==",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAACQAAAAAAAAAAAAAABUFkbWluAAAAAAAAAQAAAAAAAAAHUGF5bWVudAAAAAABAAAABgAAAAAAAAAAAAAADFBheW1lbnRDb3VudAAAAAEAAABOVHJhY2tzIHRoZSBsYXN0IGxlZGdlciBzZXF1ZW5jZSBpbiB3aGljaCBhIHBheW1lbnQgd2FzIGluaXRpYXRlZCAocGVyIHNlbmRlcikuAAAAAAARTGFzdFBheW1lbnRMZWRnZXIAAAAAAAABAAAAEwAAAAAAAABCUHJvcG9zZWQgbmV4dCBhZG1pbiBhd2FpdGluZyBhY2NlcHRhbmNlICh0d28tc3RlcCBhZG1pbiB0cmFuc2ZlcikuAAAAAAAMUGVuZGluZ0FkbWluAAAAAAAAAAAAAAAGUGF1c2VkAAAAAAAAAAAAAAAAAA9Db250cmFjdFZlcnNpb24AAAAAAAAAAAAAAAAOVXBncmFkZUhpc3RvcnkAAAAAAAAAAAAAAAAADFN0YXRlVmVyc2lvbg==",
        "AAAAAQAAAAAAAAAAAAAADVBheW1lbnRSZWNvcmQAAAAAAAAIAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAACWFuY2hvcl9pZAAAAAAAABAAAAAAAAAABWFzc2V0AAAAAAAAEwAAAAAAAAAUZXhwaXJlc19hZnRlcl9sZWRnZXIAAAAEAAAAAAAAAARmcm9tAAAAEwAAAAAAAAALcmVjZWl2ZXJfaWQAAAAAEAAAAAAAAAAGc3RhdHVzAAAAAAARAAAAAAAAAAx0YXJnZXRfYXNzZXQAAAAQ",
        "AAAAAQAAAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAAFAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAD2xlZGdlcl9zZXF1ZW5jZQAAAAAEAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAABBwcmV2aW91c192ZXJzaW9uAAAAEAAAAAAAAAAJdGltZXN0YW1wAAAAAAAABg==",
        "AAAAAQAAAAAAAAAAAAAAFFBlbmRpbmdBZG1pblRyYW5zZmVyAAAAAgAAAAAAAAAUZXhwaXJlc19hZnRlcl9sZWRnZXIAAAAEAAAAAAAAAAhwcm9wb3NlZAAAABM=",
        "AAAAAAAAADRSZXR1cm5zIHRoZSBodW1hbi1yZWFkYWJsZSBjb250cmFjdCBuYW1lIChTRVAtMDAzNCkuAAAABG5hbWUAAAAAAAAAAQAAABA=",
        "AAAAAAAAAC9SZXR1cm5zIHRoZSBjb250cmFjdCB2ZXJzaW9uIHN0cmluZyAoU0VQLTAwMzQpLgAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjb250cmFjdCBhdXRob3IgLyBvcmdhbml6YXRpb24gKFNFUC0wMDM0KS4AAAAAAAZhdXRob3IAAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAEZJbml0aWFsaXplcyB0aGUgY29udHJhY3Qgd2l0aCBhbiBhZG1pbiBhbmQgcmVzZXRzIHRoZSBwYXltZW50IGNvdW50ZXIuAAAAAAAEaW5pdAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAFkNyb3NzQXNzZXRQYXltZW50RXJyb3IAAA==",
        "AAAAAAAAAAAAAAAQZGVwbG95ZWRfdmVyc2lvbgAAAAAAAAABAAAAEA==",
        "AAAAAAAAAAAAAAAPdXBncmFkZV9oaXN0b3J5AAAAAAAAAAABAAAD6gAAB9AAAAANVXBncmFkZVJlY29yZAAAAA==",
        "AAAAAAAAAAAAAAAMbWFya191cGdyYWRlAAAAAQAAAAAAAAALbmV3X3ZlcnNpb24AAAAAEAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAFkNyb3NzQXNzZXRQYXltZW50RXJyb3IAAA==",
        "AAAAAAAAADFFeHRlbmRzIFRUTCBmb3IgY3JpdGljYWwgY29uZmlnIGFuZCBjb3VudGVyIGtleXMuAAAAAAAACGJ1bXBfdHRsAAAAAAAAAAA=",
        "AAAAAAAAAP9Qcm9wb3NlcyBhIG5ldyBhZG1pbiBhZGRyZXNzLiBUaGUgY3VycmVudCBhZG1pbiBtdXN0IGF1dGhvcml6ZSB0aGlzIGNhbGwuCgpUaGUgcHJvcG9zZWQgYWRtaW4gbXVzdCB0aGVuIGNhbGwgYGFjY2VwdF9hZG1pbl90cmFuc2ZlcmAgdG8gY29tcGxldGUKdGhlIGhhbmRvZmYuIE9ubHkgb25lIHBlbmRpbmcgdHJhbnNmZXIgY2FuIGV4aXN0IGF0IGEgdGltZTsgY2FsbGluZyB0aGlzCmFnYWluIHJlcGxhY2VzIHRoZSBwcmV2aW91cyBwcm9wb3NhbC4AAAAAFnByb3Bvc2VfYWRtaW5fdHJhbnNmZXIAAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAABZDcm9zc0Fzc2V0UGF5bWVudEVycm9yAAA=",
        "AAAAAAAAALxBY2NlcHRzIHRoZSBwZW5kaW5nIGFkbWluIHRyYW5zZmVyLiBNdXN0IGJlIGNhbGxlZCBieSB0aGUgcHJvcG9zZWQgYWRtaW4uCgpPbiBzdWNjZXNzIHRoZSBjYWxsZXIgYmVjb21lcyB0aGUgbmV3IGFkbWluIGFuZCB0aGUgcGVuZGluZyBwcm9wb3NhbCBpcwpjbGVhcmVkLCBjb21wbGV0aW5nIHRoZSB0d28tc3RlcCBoYW5kb2ZmLgAAABVhY2NlcHRfYWRtaW5fdHJhbnNmZXIAAAAAAAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAAWQ3Jvc3NBc3NldFBheW1lbnRFcnJvcgAA",
        "AAAAAAAAAOBDYW5jZWxzIHRoZSBwZW5kaW5nIGFkbWluIHRyYW5zZmVyIHByb3Bvc2FsLiBPbmx5IHRoZSBjdXJyZW50IGFkbWluIG1heSBjYWxsIHRoaXMuCkVtaXRzIGBBZG1pblRyYW5zZmVyQ2FuY2VsbGVkRXZlbnRgIGluY2x1ZGluZyB0aGUgY2FuY2VsbGVkIHByb3Bvc2VkIGFkbWluIHNvCm9mZi1jaGFpbiBtb25pdG9ycyBjYW4gc2VlIHdoaWNoIHByb3Bvc2FsIHdhcyB3aXRoZHJhd24gKCM4NzcpLgAAABVjYW5jZWxfYWRtaW5fdHJhbnNmZXIAAAAAAAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAAWQ3Jvc3NBc3NldFBheW1lbnRFcnJvcgAA",
        "AAAAAAAAAE1SZXR1cm5zIHRoZSBwZW5kaW5nIGFkbWluIGFkZHJlc3MgaWYgYSB0cmFuc2ZlciBoYXMgYmVlbiBwcm9wb3NlZCwgb3IgYE5vbmVgLgAAAAAAABFnZXRfcGVuZGluZ19hZG1pbgAAAAAAAAAAAAABAAAD6AAAABM=",
        "AAAAAAAAAElSZXR1cm5zIHRoZSBmdWxsIHBlbmRpbmcgYWRtaW4gdHJhbnNmZXIgcmVjb3JkIGluY2x1ZGluZyBleHBpcnkgc2VxdWVuY2UuAAAAAAAAGmdldF9wZW5kaW5nX2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAQAAA+gAAAfQAAAAFFBlbmRpbmdBZG1pblRyYW5zZmVy",
        "AAAAAAAAAQlQYXVzZXMgb3IgdW5wYXVzZXMgdGhlIGNvbnRyYWN0IChhZG1pbi1vbmx5IGNpcmN1aXQgYnJlYWtlcikuCgpXaGVuIHBhdXNlZCwgYWxsIHBheW1lbnQgb3BlcmF0aW9ucyAoYGluaXRpYXRlX3BheW1lbnRgLApgdXBkYXRlX3N0YXR1c2AsIGBjb21wbGV0ZV9wYXltZW50YCwgYGZhaWxfcGF5bWVudGApIGFyZQpyZWplY3RlZCB3aXRoIGBDb250cmFjdFBhdXNlZGAuIEFkbWluaXN0cmF0aXZlIGFuZCByZWFkLW9ubHkKZnVuY3Rpb25zIHJlbWFpbiBhdmFpbGFibGUuAAAAAAAACnNldF9wYXVzZWQAAAAAAAEAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAFkNyb3NzQXNzZXRQYXltZW50RXJyb3IAAA==",
        "AAAAAAAAADFSZXR1cm5zIHdoZXRoZXIgdGhlIGNvbnRyYWN0IGlzIGN1cnJlbnRseSBwYXVzZWQuAAAAAAAACWlzX3BhdXNlZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAE1Jbml0aWF0ZXMgYSBjcm9zcy1hc3NldCBwYXltZW50IGFuZCBlc2Nyb3dzIHRoZSBzb3VyY2UgYXNzZXQgaW4gdGhlIGNvbnRyYWN0LgAAAAAAABBpbml0aWF0ZV9wYXltZW50AAAABgAAAAAAAAAEZnJvbQAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAFYXNzZXQAAAAAAAATAAAAAAAAAAtyZWNlaXZlcl9pZAAAAAAQAAAAAAAAAAx0YXJnZXRfYXNzZXQAAAAQAAAAAAAAAAlhbmNob3JfaWQAAAAAAAAQAAAAAQAAA+kAAAAGAAAH0AAAABZDcm9zc0Fzc2V0UGF5bWVudEVycm9yAAA=",
        "AAAAAAAAAR5VcGRhdGVzIHRoZSBzdG9yZWQgc3RhdHVzIGZvciBhIHBheW1lbnQgcmVjb3JkIChhZG1pbiBvbmx5KS4KCkVuZm9yY2VzIHN0YXRlIG1hY2hpbmUgcnVsZXM6Ci0gYHBlbmRpbmdgIG1heSB0cmFuc2l0aW9uIHRvIGBwcm9jZXNzYCwgYGNvbXBsZXRlYCwgb3IgYGZhaWxlZGAuCi0gYHByb2Nlc3NgIG1heSB0cmFuc2l0aW9uIHRvIGBjb21wbGV0ZWAgb3IgYGZhaWxlZGAuCi0gYGNvbXBsZXRlYCBhbmQgYGZhaWxlZGAgYXJlIHRlcm1pbmFsIOKAlCBubyBmdXJ0aGVyIHRyYW5zaXRpb25zIGFsbG93ZWQuAAAAAAANdXBkYXRlX3N0YXR1cwAAAAAAAAIAAAAAAAAACnBheW1lbnRfaWQAAAAAAAYAAAAAAAAACm5ld19zdGF0dXMAAAAAABEAAAABAAAD6QAAA+0AAAAAAAAH0AAAABZDcm9zc0Fzc2V0UGF5bWVudEVycm9yAAA=",
        "AAAAAAAAAElDb21wbGV0ZXMgYSBwZW5kaW5nIHBheW1lbnQgYW5kIHJlbGVhc2VzIGVzY3Jvd2VkIGZ1bmRzIHRvIHRoZSByZWNpcGllbnQuAAAAAAAAEGNvbXBsZXRlX3BheW1lbnQAAAADAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACnBheW1lbnRfaWQAAAAAAAYAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAABZDcm9zc0Fzc2V0UGF5bWVudEVycm9yAAA=",
        "AAAAAAAAAEtNYXJrcyBhIHBlbmRpbmcgcGF5bWVudCBhcyBmYWlsZWQgYW5kIHJlZnVuZHMgZXNjcm93ZWQgZnVuZHMgdG8gdGhlIHNlbmRlci4AAAAADGZhaWxfcGF5bWVudAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAKcGF5bWVudF9pZAAAAAAABgAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAFkNyb3NzQXNzZXRQYXltZW50RXJyb3IAAA==",
        "AAAAAAAAAAAAAAAOZXhwaXJlX3BheW1lbnQAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAKcGF5bWVudF9pZAAAAAAABgAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAFkNyb3NzQXNzZXRQYXltZW50RXJyb3IAAA==",
        "AAAAAAAAADBSZXR1cm5zIHRoZSBzdG9yZWQgcGF5bWVudCBkZXRhaWxzIHdoZW4gcHJlc2VudC4AAAALZ2V0X3BheW1lbnQAAAAAAQAAAAAAAAAKcGF5bWVudF9pZAAAAAAABgAAAAEAAAPoAAAH0AAAAA1QYXltZW50UmVjb3JkAAAA",
        "AAAAAAAAAD5SZXR1cm5zIHRoZSB0b3RhbCBudW1iZXIgb2YgcGF5bWVudHMgY3JlYXRlZCBieSB0aGlzIGNvbnRyYWN0LgAAAAAAEWdldF9wYXltZW50X2NvdW50AAAAAAAAAAAAAAEAAAAG",
        "AAAAAAAAAEBSZXR1cm5zIHRoZSBsYXN0IGxlZGdlciBpbiB3aGljaCB0aGUgc2VuZGVyIGluaXRpYXRlZCBhIHBheW1lbnQuAAAAF2dldF9sYXN0X3BheW1lbnRfbGVkZ2VyAAAAAAEAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAEAAAAE",
        "AAAAAAAAAP1BZG1pbi1vbmx5IHN0YXRlIG1pZ3JhdGlvbiBlbnRyeXBvaW50IChJc3N1ZSAjMTc1NSkuCgpBZHZhbmNlcyB0aGUgc3RvcmVkIGBTdGF0ZVZlcnNpb25gIHRvIGB0b192ZXJzaW9uYC4gIERvd25ncmFkZXMKKHRvX3ZlcnNpb24g4omkIGN1cnJlbnQpIGFyZSByZWplY3RlZDsgZXhjZWVkaW5nIHRoZSBjb21waWxlZCBjb25zdGFudApwYW5pY3MgdG8gc3VyZmFjZSBhIGRlcGxveSBtaXNtYXRjaCBiZWZvcmUgYW55IHN0YXRlIGlzIHdyaXR0ZW4uAAAAAAAAB21pZ3JhdGUAAAAAAQAAAAAAAAAKdG9fdmVyc2lvbgAAAAAABAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAFkNyb3NzQXNzZXRQYXltZW50RXJyb3IAAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        init: this.txFromJSON<Result<void>>,
        deployed_version: this.txFromJSON<string>,
        upgrade_history: this.txFromJSON<Array<UpgradeRecord>>,
        mark_upgrade: this.txFromJSON<Result<void>>,
        bump_ttl: this.txFromJSON<null>,
        propose_admin_transfer: this.txFromJSON<Result<void>>,
        accept_admin_transfer: this.txFromJSON<Result<void>>,
        cancel_admin_transfer: this.txFromJSON<Result<void>>,
        get_pending_admin: this.txFromJSON<Option<string>>,
        get_pending_admin_transfer: this.txFromJSON<Option<PendingAdminTransfer>>,
        set_paused: this.txFromJSON<Result<void>>,
        is_paused: this.txFromJSON<boolean>,
        initiate_payment: this.txFromJSON<Result<u64>>,
        update_status: this.txFromJSON<Result<void>>,
        complete_payment: this.txFromJSON<Result<void>>,
        fail_payment: this.txFromJSON<Result<void>>,
        expire_payment: this.txFromJSON<Result<void>>,
        get_payment: this.txFromJSON<Option<PaymentRecord>>,
        get_payment_count: this.txFromJSON<u64>,
        get_last_payment_ledger: this.txFromJSON<u32>,
        migrate: this.txFromJSON<Result<void>>
  }
}