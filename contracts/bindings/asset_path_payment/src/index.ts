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




/**
 * Errors for path payment operations
 */
export const PathPaymentError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"NotInitialized"},
  3: {message:"Unauthorized"},
  4: {message:"InsufficientBalance"},
  5: {message:"InvalidAmount"},
  6: {message:"PathNotFound"},
  7: {message:"SlippageExceeded"},
  8: {message:"NoLiquidity"},
  9: {message:"PaymentNotFound"},
  10: {message:"PaymentNotPending"},
  11: {message:"InvalidPath"},
  12: {message:"PriceImpactTooHigh"},
  13: {message:"TransferFailed"},
  14: {message:"ContractPaused"},
  15: {message:"SelfPayment"},
  16: {message:"LedgerReplayDetected"},
  17: {message:"UpgradeVersionUnchanged"}
}

/**
 * Storage keys
 */
export type DataKey = {tag: "Admin", values: void} | {tag: "PaymentCount", values: void} | {tag: "Payment", values: readonly [u64]} | {tag: "Paused", values: void} | {tag: "StateVersion", values: void} | {tag: "LastPaymentLedger", values: readonly [string]} | {tag: "ContractVersion", values: void} | {tag: "UpgradeHistory", values: void};


/**
 * Path hop representing intermediate asset in path payment
 */
export interface PathHop {
  asset: string;
  pool_id: Option<string>;
}


/**
 * Payment record for tracking path payments
 */
export interface PathPaymentRecord {
  actual_dest_amount: Option<i128>;
  actual_source_amount: Option<i128>;
  dest_asset: string;
  dest_min_amount: i128;
  error_message: Option<string>;
  from: string;
  maximum_source_amount: i128;
  partial_failure: boolean;
  path: Array<string>;
  source_amount: i128;
  source_asset: string;
  status: string;
  to: string;
}









export interface UpgradeRecord {
  admin: string;
  ledger_sequence: u32;
  new_version: string;
  previous_version: string;
  timestamp: u64;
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
   * Initialize the contract with an admin address
   */
  init: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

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
   * Extend TTL for core storage entries
   */
  bump_ttl: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pauses or unpauses the contract (admin-only circuit breaker).
   * 
   * When paused, all payment operations (`initiate_path_payment`,
   * `complete_path_payment`, `fail_path_payment`, `withdraw`) are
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
   * Construct and simulate a initiate_path_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initiate a path payment with slippage protection
   * 
   * # Arguments
   * * `from` - Source account initiating the payment
   * * `to` - Destination account receiving the payment
   * * `source_asset` - Asset to send
   * * `dest_asset` - Asset to receive
   * * `source_amount` - Amount of source asset to send
   * * `dest_min_amount` - Minimum destination amount (slippage protection)
   * * `maximum_source_amount` - Maximum source amount to protect against slippage
   * * `path` - Intermediate assets in the path (empty for direct path)
   * 
   * # Path constraints
   * The `path` must not contain duplicate addresses. A repeated intermediate
   * asset does not describe a real conversion route and is rejected with
   * [`PathPaymentError::InvalidPath`] before any funds are escrowed.
   */
  initiate_path_payment: ({from, to, source_asset, dest_asset, source_amount, dest_min_amount, maximum_source_amount, path}: {from: string, to: string, source_asset: string, dest_asset: string, source_amount: i128, dest_min_amount: i128, maximum_source_amount: i128, path: Array<string>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a complete_path_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Complete a path payment after it has been processed off-chain
   * 
   * This function is called by the backend after executing the path payment
   * on the Stellar network
   * 
   * # Slippage protection
   * A `dest_min_amount` of zero is **not** a valid "no minimum" value: it
   * would silently disable slippage protection for the receiver, which is
   * almost never the caller's intent. Positive minimums are enforced at
   * initiation (`initiate_path_payment` rejects `dest_min_amount <= 0`), and
   * this function re-checks the invariant defensively before finalizing so a
   * record can never settle without an active minimum. A record whose stored
   * `dest_min_amount` is not positive is rejected with
   * [`PathPaymentError::InvalidAmount`].
   */
  complete_path_payment: ({payment_id, actual_source_amount, actual_dest_amount}: {payment_id: u64, actual_source_amount: i128, actual_dest_amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a fail_path_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Mark a path payment as failed with error details
   */
  fail_path_payment: ({payment_id, error_code, error_message, partial_failure}: {payment_id: u64, error_code: u32, error_message: string, partial_failure: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get payment details by ID
   */
  get_payment: ({payment_id}: {payment_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PathPaymentRecord>>>

  /**
   * Construct and simulate a get_payment_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get total payment count
   */
  get_payment_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_last_payment_ledger transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_last_payment_ledger: ({sender}: {sender: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only function to withdraw tokens (for refunds)
   * 
   * # Failure behavior
   * The underlying `token::Client::transfer` will panic (revert the entire call)
   * if the transfer fails — e.g. the recipient lacks a trustline for the asset
   * or the contract has insufficient balance. Because a Soroban panic reverts
   * all state changes, the contract's escrow balances remain consistent even
   * when a withdrawal attempt fails.
   */
  withdraw: ({asset, amount, to}: {asset: string, amount: i128, to: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only state migration entrypoint (Issue #1755).
   * 
   * Advances the stored `StateVersion` to `to_version`.  Requires admin
   * auth.  Downgrades are rejected; exceeding the compiled constant panics
   * to surface a deploy mismatch before any state is written.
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
      new ContractSpec([ "AAAABAAAACJFcnJvcnMgZm9yIHBhdGggcGF5bWVudCBvcGVyYXRpb25zAAAAAAAAAAAAEFBhdGhQYXltZW50RXJyb3IAAAARAAAAAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAAAAEAAAAAAAAADk5vdEluaXRpYWxpemVkAAAAAAACAAAAAAAAAAxVbmF1dGhvcml6ZWQAAAADAAAAAAAAABNJbnN1ZmZpY2llbnRCYWxhbmNlAAAAAAQAAAAAAAAADUludmFsaWRBbW91bnQAAAAAAAAFAAAAAAAAAAxQYXRoTm90Rm91bmQAAAAGAAAAAAAAABBTbGlwcGFnZUV4Y2VlZGVkAAAABwAAAAAAAAALTm9MaXF1aWRpdHkAAAAACAAAAAAAAAAPUGF5bWVudE5vdEZvdW5kAAAAAAkAAAAAAAAAEVBheW1lbnROb3RQZW5kaW5nAAAAAAAACgAAAAAAAAALSW52YWxpZFBhdGgAAAAACwAAAAAAAAASUHJpY2VJbXBhY3RUb29IaWdoAAAAAAAMAAAAAAAAAA5UcmFuc2ZlckZhaWxlZAAAAAAADQAAAAAAAAAOQ29udHJhY3RQYXVzZWQAAAAAAA4AAAAAAAAAC1NlbGZQYXltZW50AAAAAA8AAAAAAAAAFExlZGdlclJlcGxheURldGVjdGVkAAAAEAAAAAAAAAAXVXBncmFkZVZlcnNpb25VbmNoYW5nZWQAAAAAEQ==",
        "AAAAAgAAAAxTdG9yYWdlIGtleXMAAAAAAAAAB0RhdGFLZXkAAAAACAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAMUGF5bWVudENvdW50AAAAAQAAAAAAAAAHUGF5bWVudAAAAAABAAAABgAAAAAAAAAAAAAABlBhdXNlZAAAAAAAAAAAAAAAAAAMU3RhdGVWZXJzaW9uAAAAAQAAAAAAAAARTGFzdFBheW1lbnRMZWRnZXIAAAAAAAABAAAAEwAAAAAAAAAAAAAAD0NvbnRyYWN0VmVyc2lvbgAAAAAAAAAAAAAAAA5VcGdyYWRlSGlzdG9yeQAA",
        "AAAAAQAAADhQYXRoIGhvcCByZXByZXNlbnRpbmcgaW50ZXJtZWRpYXRlIGFzc2V0IGluIHBhdGggcGF5bWVudAAAAAAAAAAHUGF0aEhvcAAAAAACAAAAAAAAAAVhc3NldAAAAAAAABMAAAAAAAAAB3Bvb2xfaWQAAAAD6AAAABM=",
        "AAAAAQAAAClQYXltZW50IHJlY29yZCBmb3IgdHJhY2tpbmcgcGF0aCBwYXltZW50cwAAAAAAAAAAAAARUGF0aFBheW1lbnRSZWNvcmQAAAAAAAANAAAAAAAAABJhY3R1YWxfZGVzdF9hbW91bnQAAAAAA+gAAAALAAAAAAAAABRhY3R1YWxfc291cmNlX2Ftb3VudAAAA+gAAAALAAAAAAAAAApkZXN0X2Fzc2V0AAAAAAATAAAAAAAAAA9kZXN0X21pbl9hbW91bnQAAAAACwAAAAAAAAANZXJyb3JfbWVzc2FnZQAAAAAAA+gAAAAQAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAVbWF4aW11bV9zb3VyY2VfYW1vdW50AAAAAAAACwAAAAAAAAAPcGFydGlhbF9mYWlsdXJlAAAAAAEAAAAAAAAABHBhdGgAAAPqAAAAEwAAAAAAAAANc291cmNlX2Ftb3VudAAAAAAAAAsAAAAAAAAADHNvdXJjZV9hc3NldAAAABMAAAAAAAAABnN0YXR1cwAAAAAAEQAAAAAAAAACdG8AAAAAABM=",
        "AAAABQAAAC5FdmVudCBlbWl0dGVkIHdoZW4gYSBwYXRoIHBheW1lbnQgaXMgaW5pdGlhdGVkAAAAAAAAAAAAFFBhdGhQYXltZW50SW5pdGlhdGVkAAAAAQAAABZwYXRoX3BheW1lbnRfaW5pdGlhdGVkAAAAAAAHAAAAAAAAAApwYXltZW50X2lkAAAAAAAGAAAAAQAAAAAAAAAEZnJvbQAAABMAAAAAAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAAAAAADHNvdXJjZV9hc3NldAAAABMAAAAAAAAAAAAAAApkZXN0X2Fzc2V0AAAAAAATAAAAAAAAAAAAAAANc291cmNlX2Ftb3VudAAAAAAAAAsAAAAAAAAAAAAAAA9kZXN0X21pbl9hbW91bnQAAAAACwAAAAAAAAAC",
        "AAAABQAAACtFdmVudCBlbWl0dGVkIHdoZW4gYSBwYXRoIHBheW1lbnQgY29tcGxldGVzAAAAAAAAAAAUUGF0aFBheW1lbnRDb21wbGV0ZWQAAAABAAAAFnBhdGhfcGF5bWVudF9jb21wbGV0ZWQAAAAAAAMAAAAAAAAACnBheW1lbnRfaWQAAAAAAAYAAAABAAAAAAAAABRhY3R1YWxfc291cmNlX2Ftb3VudAAAAAsAAAAAAAAAAAAAABJhY3R1YWxfZGVzdF9hbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAACdFdmVudCBlbWl0dGVkIHdoZW4gYSBwYXRoIHBheW1lbnQgZmFpbHMAAAAAAAAAABFQYXRoUGF5bWVudEZhaWxlZAAAAAAAAAEAAAATcGF0aF9wYXltZW50X2ZhaWxlZAAAAAAEAAAAAAAAAApwYXltZW50X2lkAAAAAAAGAAAAAQAAAAAAAAAKZXJyb3JfY29kZQAAAAAABAAAAAAAAAAAAAAADWVycm9yX21lc3NhZ2UAAAAAAAAQAAAAAAAAAAAAAAAPcGFydGlhbF9mYWlsdXJlAAAAAAEAAAAAAAAAAg==",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gdGhlIGNvbnRyYWN0IGlzIHBhdXNlZCBvciB1bnBhdXNlZCAoY2lyY3VpdCBicmVha2VyKS4AAAAAAAAAAAAaQ29udHJhY3RTdGF0dXNDaGFuZ2VkRXZlbnQAAAAAAAEAAAAdY29udHJhY3Rfc3RhdHVzX2NoYW5nZWRfZXZlbnQAAAAAAAACAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAAAAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAADlFdmVudCBlbWl0dGVkIHdoZW4gdG9rZW5zIGFyZSB3aXRoZHJhd24gZnJvbSB0aGUgY29udHJhY3QAAAAAAAAAAAAADVdpdGhkcmF3RXZlbnQAAAAAAAABAAAADndpdGhkcmF3X2V2ZW50AAAAAAADAAAAAAAAAAVhc3NldAAAAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAF1ZlcnNpb25Jbml0aWFsaXplZEV2ZW50AAAAAAEAAAAZdmVyc2lvbl9pbml0aWFsaXplZF9ldmVudAAAAAAAAAIAAAAAAAAAB3ZlcnNpb24AAAAAEAAAAAAAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAFUNvbnRyYWN0VXBncmFkZWRFdmVudAAAAAAAAAEAAAAXY29udHJhY3RfdXBncmFkZWRfZXZlbnQAAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAQcHJldmlvdXNfdmVyc2lvbgAAABAAAAAAAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAAAAAAAAPbGVkZ2VyX3NlcXVlbmNlAAAAAAQAAAAAAAAAAg==",
        "AAAAAQAAAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAAFAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAD2xlZGdlcl9zZXF1ZW5jZQAAAAAEAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAABBwcmV2aW91c192ZXJzaW9uAAAAEAAAAAAAAAAJdGltZXN0YW1wAAAAAAAABg==",
        "AAAAAAAAADRSZXR1cm5zIHRoZSBodW1hbi1yZWFkYWJsZSBjb250cmFjdCBuYW1lIChTRVAtMDAzNCkuAAAABG5hbWUAAAAAAAAAAQAAABA=",
        "AAAAAAAAAC9SZXR1cm5zIHRoZSBjb250cmFjdCB2ZXJzaW9uIHN0cmluZyAoU0VQLTAwMzQpLgAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjb250cmFjdCBhdXRob3IgLyBvcmdhbml6YXRpb24gKFNFUC0wMDM0KS4AAAAAAAZhdXRob3IAAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAC1Jbml0aWFsaXplIHRoZSBjb250cmFjdCB3aXRoIGFuIGFkbWluIGFkZHJlc3MAAAAAAAAEaW5pdAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAA=",
        "AAAAAAAAAAAAAAAQZGVwbG95ZWRfdmVyc2lvbgAAAAAAAAABAAAAEA==",
        "AAAAAAAAAAAAAAAPdXBncmFkZV9oaXN0b3J5AAAAAAAAAAABAAAD6gAAB9AAAAANVXBncmFkZVJlY29yZAAAAA==",
        "AAAAAAAAAAAAAAAMbWFya191cGdyYWRlAAAAAQAAAAAAAAALbmV3X3ZlcnNpb24AAAAAEAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEFBhdGhQYXltZW50RXJyb3I=",
        "AAAAAAAAACNFeHRlbmQgVFRMIGZvciBjb3JlIHN0b3JhZ2UgZW50cmllcwAAAAAIYnVtcF90dGwAAAAAAAAAAA==",
        "AAAAAAAAARNQYXVzZXMgb3IgdW5wYXVzZXMgdGhlIGNvbnRyYWN0IChhZG1pbi1vbmx5IGNpcmN1aXQgYnJlYWtlcikuCgpXaGVuIHBhdXNlZCwgYWxsIHBheW1lbnQgb3BlcmF0aW9ucyAoYGluaXRpYXRlX3BhdGhfcGF5bWVudGAsCmBjb21wbGV0ZV9wYXRoX3BheW1lbnRgLCBgZmFpbF9wYXRoX3BheW1lbnRgLCBgd2l0aGRyYXdgKSBhcmUKcmVqZWN0ZWQgd2l0aCBgQ29udHJhY3RQYXVzZWRgLiBBZG1pbmlzdHJhdGl2ZSBhbmQgcmVhZC1vbmx5CmZ1bmN0aW9ucyByZW1haW4gYXZhaWxhYmxlLgAAAAAKc2V0X3BhdXNlZAAAAAAAAQAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAAQUGF0aFBheW1lbnRFcnJvcg==",
        "AAAAAAAAADFSZXR1cm5zIHdoZXRoZXIgdGhlIGNvbnRyYWN0IGlzIGN1cnJlbnRseSBwYXVzZWQuAAAAAAAACWlzX3BhdXNlZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAtJJbml0aWF0ZSBhIHBhdGggcGF5bWVudCB3aXRoIHNsaXBwYWdlIHByb3RlY3Rpb24KCiMgQXJndW1lbnRzCiogYGZyb21gIC0gU291cmNlIGFjY291bnQgaW5pdGlhdGluZyB0aGUgcGF5bWVudAoqIGB0b2AgLSBEZXN0aW5hdGlvbiBhY2NvdW50IHJlY2VpdmluZyB0aGUgcGF5bWVudAoqIGBzb3VyY2VfYXNzZXRgIC0gQXNzZXQgdG8gc2VuZAoqIGBkZXN0X2Fzc2V0YCAtIEFzc2V0IHRvIHJlY2VpdmUKKiBgc291cmNlX2Ftb3VudGAgLSBBbW91bnQgb2Ygc291cmNlIGFzc2V0IHRvIHNlbmQKKiBgZGVzdF9taW5fYW1vdW50YCAtIE1pbmltdW0gZGVzdGluYXRpb24gYW1vdW50IChzbGlwcGFnZSBwcm90ZWN0aW9uKQoqIGBtYXhpbXVtX3NvdXJjZV9hbW91bnRgIC0gTWF4aW11bSBzb3VyY2UgYW1vdW50IHRvIHByb3RlY3QgYWdhaW5zdCBzbGlwcGFnZQoqIGBwYXRoYCAtIEludGVybWVkaWF0ZSBhc3NldHMgaW4gdGhlIHBhdGggKGVtcHR5IGZvciBkaXJlY3QgcGF0aCkKCiMgUGF0aCBjb25zdHJhaW50cwpUaGUgYHBhdGhgIG11c3Qgbm90IGNvbnRhaW4gZHVwbGljYXRlIGFkZHJlc3Nlcy4gQSByZXBlYXRlZCBpbnRlcm1lZGlhdGUKYXNzZXQgZG9lcyBub3QgZGVzY3JpYmUgYSByZWFsIGNvbnZlcnNpb24gcm91dGUgYW5kIGlzIHJlamVjdGVkIHdpdGgKW2BQYXRoUGF5bWVudEVycm9yOjpJbnZhbGlkUGF0aGBdIGJlZm9yZSBhbnkgZnVuZHMgYXJlIGVzY3Jvd2VkLgAAAAAAFWluaXRpYXRlX3BhdGhfcGF5bWVudAAAAAAAAAgAAAAAAAAABGZyb20AAAATAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAMc291cmNlX2Fzc2V0AAAAEwAAAAAAAAAKZGVzdF9hc3NldAAAAAAAEwAAAAAAAAANc291cmNlX2Ftb3VudAAAAAAAAAsAAAAAAAAAD2Rlc3RfbWluX2Ftb3VudAAAAAALAAAAAAAAABVtYXhpbXVtX3NvdXJjZV9hbW91bnQAAAAAAAALAAAAAAAAAARwYXRoAAAD6gAAABMAAAABAAAD6QAAAAYAAAfQAAAAEFBhdGhQYXltZW50RXJyb3I=",
        "AAAAAAAAArdDb21wbGV0ZSBhIHBhdGggcGF5bWVudCBhZnRlciBpdCBoYXMgYmVlbiBwcm9jZXNzZWQgb2ZmLWNoYWluCgpUaGlzIGZ1bmN0aW9uIGlzIGNhbGxlZCBieSB0aGUgYmFja2VuZCBhZnRlciBleGVjdXRpbmcgdGhlIHBhdGggcGF5bWVudApvbiB0aGUgU3RlbGxhciBuZXR3b3JrCgojIFNsaXBwYWdlIHByb3RlY3Rpb24KQSBgZGVzdF9taW5fYW1vdW50YCBvZiB6ZXJvIGlzICoqbm90KiogYSB2YWxpZCAibm8gbWluaW11bSIgdmFsdWU6IGl0CndvdWxkIHNpbGVudGx5IGRpc2FibGUgc2xpcHBhZ2UgcHJvdGVjdGlvbiBmb3IgdGhlIHJlY2VpdmVyLCB3aGljaCBpcwphbG1vc3QgbmV2ZXIgdGhlIGNhbGxlcidzIGludGVudC4gUG9zaXRpdmUgbWluaW11bXMgYXJlIGVuZm9yY2VkIGF0CmluaXRpYXRpb24gKGBpbml0aWF0ZV9wYXRoX3BheW1lbnRgIHJlamVjdHMgYGRlc3RfbWluX2Ftb3VudCA8PSAwYCksIGFuZAp0aGlzIGZ1bmN0aW9uIHJlLWNoZWNrcyB0aGUgaW52YXJpYW50IGRlZmVuc2l2ZWx5IGJlZm9yZSBmaW5hbGl6aW5nIHNvIGEKcmVjb3JkIGNhbiBuZXZlciBzZXR0bGUgd2l0aG91dCBhbiBhY3RpdmUgbWluaW11bS4gQSByZWNvcmQgd2hvc2Ugc3RvcmVkCmBkZXN0X21pbl9hbW91bnRgIGlzIG5vdCBwb3NpdGl2ZSBpcyByZWplY3RlZCB3aXRoCltgUGF0aFBheW1lbnRFcnJvcjo6SW52YWxpZEFtb3VudGBdLgAAAAAVY29tcGxldGVfcGF0aF9wYXltZW50AAAAAAAAAwAAAAAAAAAKcGF5bWVudF9pZAAAAAAABgAAAAAAAAAUYWN0dWFsX3NvdXJjZV9hbW91bnQAAAALAAAAAAAAABJhY3R1YWxfZGVzdF9hbW91bnQAAAAAAAsAAAABAAAD6QAAA+0AAAAAAAAH0AAAABBQYXRoUGF5bWVudEVycm9y",
        "AAAAAAAAADBNYXJrIGEgcGF0aCBwYXltZW50IGFzIGZhaWxlZCB3aXRoIGVycm9yIGRldGFpbHMAAAARZmFpbF9wYXRoX3BheW1lbnQAAAAAAAAEAAAAAAAAAApwYXltZW50X2lkAAAAAAAGAAAAAAAAAAplcnJvcl9jb2RlAAAAAAAEAAAAAAAAAA1lcnJvcl9tZXNzYWdlAAAAAAAAEAAAAAAAAAAPcGFydGlhbF9mYWlsdXJlAAAAAAEAAAABAAAD6QAAA+0AAAAAAAAH0AAAABBQYXRoUGF5bWVudEVycm9y",
        "AAAAAAAAABlHZXQgcGF5bWVudCBkZXRhaWxzIGJ5IElEAAAAAAAAC2dldF9wYXltZW50AAAAAAEAAAAAAAAACnBheW1lbnRfaWQAAAAAAAYAAAABAAAD6AAAB9AAAAARUGF0aFBheW1lbnRSZWNvcmQAAAA=",
        "AAAAAAAAABdHZXQgdG90YWwgcGF5bWVudCBjb3VudAAAAAARZ2V0X3BheW1lbnRfY291bnQAAAAAAAAAAAAAAQAAAAY=",
        "AAAAAAAAAAAAAAAXZ2V0X2xhc3RfcGF5bWVudF9sZWRnZXIAAAAAAQAAAAAAAAAGc2VuZGVyAAAAAAATAAAAAQAAAAQ=",
        "AAAAAAAAAZZBZG1pbi1vbmx5IGZ1bmN0aW9uIHRvIHdpdGhkcmF3IHRva2VucyAoZm9yIHJlZnVuZHMpCgojIEZhaWx1cmUgYmVoYXZpb3IKVGhlIHVuZGVybHlpbmcgYHRva2VuOjpDbGllbnQ6OnRyYW5zZmVyYCB3aWxsIHBhbmljIChyZXZlcnQgdGhlIGVudGlyZSBjYWxsKQppZiB0aGUgdHJhbnNmZXIgZmFpbHMg4oCUIGUuZy4gdGhlIHJlY2lwaWVudCBsYWNrcyBhIHRydXN0bGluZSBmb3IgdGhlIGFzc2V0Cm9yIHRoZSBjb250cmFjdCBoYXMgaW5zdWZmaWNpZW50IGJhbGFuY2UuIEJlY2F1c2UgYSBTb3JvYmFuIHBhbmljIHJldmVydHMKYWxsIHN0YXRlIGNoYW5nZXMsIHRoZSBjb250cmFjdCdzIGVzY3JvdyBiYWxhbmNlcyByZW1haW4gY29uc2lzdGVudCBldmVuCndoZW4gYSB3aXRoZHJhd2FsIGF0dGVtcHQgZmFpbHMuAAAAAAAId2l0aGRyYXcAAAADAAAAAAAAAAVhc3NldAAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAACdG8AAAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAABBQYXRoUGF5bWVudEVycm9y",
        "AAAAAAAAAPpBZG1pbi1vbmx5IHN0YXRlIG1pZ3JhdGlvbiBlbnRyeXBvaW50IChJc3N1ZSAjMTc1NSkuCgpBZHZhbmNlcyB0aGUgc3RvcmVkIGBTdGF0ZVZlcnNpb25gIHRvIGB0b192ZXJzaW9uYC4gIFJlcXVpcmVzIGFkbWluCmF1dGguICBEb3duZ3JhZGVzIGFyZSByZWplY3RlZDsgZXhjZWVkaW5nIHRoZSBjb21waWxlZCBjb25zdGFudCBwYW5pY3MKdG8gc3VyZmFjZSBhIGRlcGxveSBtaXNtYXRjaCBiZWZvcmUgYW55IHN0YXRlIGlzIHdyaXR0ZW4uAAAAAAAHbWlncmF0ZQAAAAABAAAAAAAAAAp0b192ZXJzaW9uAAAAAAAEAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAAQUGF0aFBheW1lbnRFcnJvcg==" ]),
      options
    )
  }
  public readonly fromJSON = {
    name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        init: this.txFromJSON<null>,
        deployed_version: this.txFromJSON<string>,
        upgrade_history: this.txFromJSON<Array<UpgradeRecord>>,
        mark_upgrade: this.txFromJSON<Result<void>>,
        bump_ttl: this.txFromJSON<null>,
        set_paused: this.txFromJSON<Result<void>>,
        is_paused: this.txFromJSON<boolean>,
        initiate_path_payment: this.txFromJSON<Result<u64>>,
        complete_path_payment: this.txFromJSON<Result<void>>,
        fail_path_payment: this.txFromJSON<Result<void>>,
        get_payment: this.txFromJSON<Option<PathPaymentRecord>>,
        get_payment_count: this.txFromJSON<u64>,
        get_last_payment_ledger: this.txFromJSON<u32>,
        withdraw: this.txFromJSON<Result<void>>,
        migrate: this.txFromJSON<Result<void>>
  }
}