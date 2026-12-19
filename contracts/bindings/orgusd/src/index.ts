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




export const OrgUsdError = {
  /**
   * Contract has already been initialized.
   */
  1: {message:"AlreadyInitialized"},
  /**
   * Contract has not been initialized yet.
   */
  2: {message:"NotInitialized"},
  /**
   * Caller does not have admin privileges.
   */
  3: {message:"Unauthorized"},
  /**
   * Mint amount must be positive.
   */
  4: {message:"InvalidAmount"},
  /**
   * Destination account is not authorized to hold ORGUSD.
   */
  5: {message:"AccountNotAuthorized"},
  /**
   * Account is frozen and cannot send or receive tokens.
   */
  6: {message:"AccountFrozen"},
  /**
   * Burn amount exceeds the account's current balance.
   */
  7: {message:"InsufficientBalance"},
  /**
   * Transfer amount exceeds the sender's current balance.
   */
  8: {message:"InsufficientFunds"},
  /**
   * Recipient and sender are the same address.
   */
  9: {message:"SelfTransfer"},
  /**
   * Arithmetic overflow or underflow in balance/supply calculation.
   */
  10: {message:"Overflow"},
  /**
   * No pending admin transfer to accept.
   */
  11: {message:"NoPendingAdminTransfer"},
  /**
   * Caller is not the proposed admin.
   */
  12: {message:"NotProposedAdmin"},
  /**
   * Time-lock delay has not elapsed yet.
   */
  13: {message:"TimeLockNotExpired"},
  /**
   * No pending time-locked operation with the given ID.
   */
  14: {message:"PendingOpNotFound"},
  /**
   * The pending operation has already been executed or cancelled.
   */
  15: {message:"PendingOpConsumed"},
  /**
   * Address must not be the zero address.
   */
  16: {message:"ZeroAddress"},
  /**
   * Amount must be a positive non-zero value.
   */
  17: {message:"ZeroAmount"},
  18: {message:"AdminTransferExpired"}
}


/**
 * SEP-0001 asset metadata mirrored from `.well-known/stellar.toml`.
 */
export interface Sep1AssetMetadata {
  anchor_asset: string;
  anchored: boolean;
  code: string;
  display_decimals: u32;
  home_domain: string;
  issuer: string;
}

export type DataKey = {tag: "Admin", values: void} | {tag: "TotalSupply", values: void} | {tag: "Balance", values: readonly [string]} | {tag: "Authorized", values: readonly [string]} | {tag: "Frozen", values: readonly [string]} | {tag: "PendingAdmin", values: void} | {tag: "StateVersion", values: void} | {tag: "TimeLockDelaySecs", values: void} | {tag: "PendingOpCount", values: void} | {tag: "PendingMint", values: readonly [u64]} | {tag: "PendingClawback", values: readonly [u64]};

/**
 * Status of a time-locked pending operation.
 */
export type PendingOpStatus = {tag: "Pending", values: void} | {tag: "Executed", values: void} | {tag: "Cancelled", values: void};


/**
 * A pending mint operation created by `propose_mint`.
 */
export interface PendingMintOp {
  amount: i128;
  /**
 * Unix timestamp after which the mint may be executed.
 */
execute_after: u64;
  status: PendingOpStatus;
  to: string;
}


/**
 * A pending clawback operation created by `propose_clawback`.
 */
export interface PendingClawbackOp {
  amount: i128;
  /**
 * Unix timestamp after which the clawback may be executed.
 */
execute_after: u64;
  from: string;
  status: PendingOpStatus;
}














export interface PendingAdminTransfer {
  expires_after_ledger: u32;
  proposed: string;
}








export interface Client {
  /**
   * Construct and simulate a initialize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initialize the contract with an admin address.
   * Can only be called once.
   */
  initialize: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a name transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Human-readable name of this contract (SEP-0034).
   */
  name: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Contract version string (SEP-0034).
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a author transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Contract author / organization (SEP-0034).
   */
  author: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a sep1_metadata transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns SEP-0001 metadata expected for the ORGUSD asset.
   * 
   * These values must stay synchronized with `backend/.well-known/stellar.toml`
   * so clients can verify the on-chain asset contract against hosted
   * Stellar asset metadata.
   */
  sep1_metadata: (options?: MethodOptions) => Promise<AssembledTransaction<Sep1AssetMetadata>>

  /**
   * Construct and simulate a verify_sep1_metadata transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Verifies externally supplied SEP-0001 metadata against the contract's
   * expected ORGUSD asset metadata.
   */
  verify_sep1_metadata: ({code, issuer, home_domain, display_decimals, anchor_asset}: {code: string, issuer: string, home_domain: string, display_decimals: u32, anchor_asset: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a total_supply transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the total minted supply of ORGUSD.
   */
  total_supply: (options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a balance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the ORGUSD balance of `account`.
   */
  balance: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a is_authorized transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether `account` is authorized to hold ORGUSD.
   */
  is_authorized: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<boolean>>>

  /**
   * Construct and simulate a is_frozen transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether `account` is currently frozen.
   */
  is_frozen: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<boolean>>>

  /**
   * Construct and simulate a authorize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Authorize `account` to hold ORGUSD.  Only the admin can call this.
   */
  authorize: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a revoke transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Revoke `account`'s authorization to hold ORGUSD.  Only the admin can call this.
   */
  revoke: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a freeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Freeze `account` — all transfers to/from this account are suspended.
   */
  freeze: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a unfreeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Unfreeze `account`, restoring its ability to send and receive tokens.
   */
  unfreeze: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a mint transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Mint `amount` ORGUSD into `to`'s account.
   * Recipient must be authorized; amount must be positive.
   */
  mint: ({to, amount}: {to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Transfer `amount` ORGUSD from `from` to `to`.
   * Both accounts must be authorized and not frozen.
   */
  transfer: ({from, to, amount}: {from: string, to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a burn transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Burn `amount` of the caller's own ORGUSD, reducing total supply.
   */
  burn: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a clawback transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin clawback: forcibly remove `amount` tokens from `from`.
   */
  clawback: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a propose_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  propose_admin_transfer: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a accept_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  accept_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  cancel_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pending_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_pending_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_pending_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_pending_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Option<PendingAdminTransfer>>>

  /**
   * Construct and simulate a bump_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  bump_ttl: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only state migration entrypoint (Issue #1755).
   * 
   * Advances the stored `StateVersion` to `to_version`.  Downgrades
   * (to_version ≤ current) are rejected; exceeding the compiled
   * `STATE_VERSION` panics to surface a build/deploy mismatch early.
   */
  migrate: ({to_version}: {to_version: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_timelock_delay transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Update the global time-lock delay (in seconds) for admin operations.
   * Only the admin may call this.
   */
  set_timelock_delay: ({new_delay_secs}: {new_delay_secs: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a propose_mint transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Propose a mint of `amount` tokens to `to`.  The mint will be eligible
   * for execution after the configured time-lock delay has elapsed.
   * 
   * Returns the operation ID that must be supplied to `execute_mint` or
   * `cancel_mint`.
   */
  propose_mint: ({to, amount}: {to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a execute_mint transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Execute a pending mint after its time-lock delay has elapsed.
   */
  execute_mint: ({op_id}: {op_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_mint transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancel a pending mint. Only the admin may cancel.
   */
  cancel_mint: ({op_id}: {op_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a propose_clawback transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Propose a clawback of `amount` tokens from `from`.  Eligible for
   * execution after the configured time-lock delay.
   */
  propose_clawback: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a execute_clawback transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Execute a pending clawback after its time-lock delay has elapsed.
   */
  execute_clawback: ({op_id}: {op_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_clawback transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancel a pending clawback. Only the admin may cancel.
   */
  cancel_clawback: ({op_id}: {op_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pending_mint transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Query a pending mint by its operation ID.
   */
  get_pending_mint: ({op_id}: {op_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<PendingMintOp>>>

  /**
   * Construct and simulate a get_pending_clawback transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Query a pending clawback by its operation ID.
   */
  get_pending_clawback: ({op_id}: {op_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<PendingClawbackOp>>>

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
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAAC09yZ1VzZEVycm9yAAAAABIAAAAmQ29udHJhY3QgaGFzIGFscmVhZHkgYmVlbiBpbml0aWFsaXplZC4AAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAAAAEAAAAmQ29udHJhY3QgaGFzIG5vdCBiZWVuIGluaXRpYWxpemVkIHlldC4AAAAAAA5Ob3RJbml0aWFsaXplZAAAAAAAAgAAACZDYWxsZXIgZG9lcyBub3QgaGF2ZSBhZG1pbiBwcml2aWxlZ2VzLgAAAAAADFVuYXV0aG9yaXplZAAAAAMAAAAdTWludCBhbW91bnQgbXVzdCBiZSBwb3NpdGl2ZS4AAAAAAAANSW52YWxpZEFtb3VudAAAAAAAAAQAAAA1RGVzdGluYXRpb24gYWNjb3VudCBpcyBub3QgYXV0aG9yaXplZCB0byBob2xkIE9SR1VTRC4AAAAAAAAUQWNjb3VudE5vdEF1dGhvcml6ZWQAAAAFAAAANEFjY291bnQgaXMgZnJvemVuIGFuZCBjYW5ub3Qgc2VuZCBvciByZWNlaXZlIHRva2Vucy4AAAANQWNjb3VudEZyb3plbgAAAAAAAAYAAAAyQnVybiBhbW91bnQgZXhjZWVkcyB0aGUgYWNjb3VudCdzIGN1cnJlbnQgYmFsYW5jZS4AAAAAABNJbnN1ZmZpY2llbnRCYWxhbmNlAAAAAAcAAAA1VHJhbnNmZXIgYW1vdW50IGV4Y2VlZHMgdGhlIHNlbmRlcidzIGN1cnJlbnQgYmFsYW5jZS4AAAAAAAARSW5zdWZmaWNpZW50RnVuZHMAAAAAAAAIAAAAKlJlY2lwaWVudCBhbmQgc2VuZGVyIGFyZSB0aGUgc2FtZSBhZGRyZXNzLgAAAAAADFNlbGZUcmFuc2ZlcgAAAAkAAAA/QXJpdGhtZXRpYyBvdmVyZmxvdyBvciB1bmRlcmZsb3cgaW4gYmFsYW5jZS9zdXBwbHkgY2FsY3VsYXRpb24uAAAAAAhPdmVyZmxvdwAAAAoAAAAkTm8gcGVuZGluZyBhZG1pbiB0cmFuc2ZlciB0byBhY2NlcHQuAAAAFk5vUGVuZGluZ0FkbWluVHJhbnNmZXIAAAAAAAsAAAAhQ2FsbGVyIGlzIG5vdCB0aGUgcHJvcG9zZWQgYWRtaW4uAAAAAAAAEE5vdFByb3Bvc2VkQWRtaW4AAAAMAAAAJFRpbWUtbG9jayBkZWxheSBoYXMgbm90IGVsYXBzZWQgeWV0LgAAABJUaW1lTG9ja05vdEV4cGlyZWQAAAAAAA0AAAAzTm8gcGVuZGluZyB0aW1lLWxvY2tlZCBvcGVyYXRpb24gd2l0aCB0aGUgZ2l2ZW4gSUQuAAAAABFQZW5kaW5nT3BOb3RGb3VuZAAAAAAAAA4AAAA9VGhlIHBlbmRpbmcgb3BlcmF0aW9uIGhhcyBhbHJlYWR5IGJlZW4gZXhlY3V0ZWQgb3IgY2FuY2VsbGVkLgAAAAAAABFQZW5kaW5nT3BDb25zdW1lZAAAAAAAAA8AAAAlQWRkcmVzcyBtdXN0IG5vdCBiZSB0aGUgemVybyBhZGRyZXNzLgAAAAAAAAtaZXJvQWRkcmVzcwAAAAAQAAAAKUFtb3VudCBtdXN0IGJlIGEgcG9zaXRpdmUgbm9uLXplcm8gdmFsdWUuAAAAAAAAClplcm9BbW91bnQAAAAAABEAAAAAAAAAFEFkbWluVHJhbnNmZXJFeHBpcmVkAAAAEg==",
        "AAAAAQAAAEFTRVAtMDAwMSBhc3NldCBtZXRhZGF0YSBtaXJyb3JlZCBmcm9tIGAud2VsbC1rbm93bi9zdGVsbGFyLnRvbWxgLgAAAAAAAAAAAAARU2VwMUFzc2V0TWV0YWRhdGEAAAAAAAAGAAAAAAAAAAxhbmNob3JfYXNzZXQAAAAQAAAAAAAAAAhhbmNob3JlZAAAAAEAAAAAAAAABGNvZGUAAAAQAAAAAAAAABBkaXNwbGF5X2RlY2ltYWxzAAAABAAAAAAAAAALaG9tZV9kb21haW4AAAAAEAAAAAAAAAAGaXNzdWVyAAAAAAAQ",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAACwAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAALVG90YWxTdXBwbHkAAAAAAQAAAAAAAAAHQmFsYW5jZQAAAAABAAAAEwAAAAEAAAAAAAAACkF1dGhvcml6ZWQAAAAAAAEAAAATAAAAAQAAAAAAAAAGRnJvemVuAAAAAAABAAAAEwAAAAAAAAAAAAAADFBlbmRpbmdBZG1pbgAAAAAAAAAAAAAADFN0YXRlVmVyc2lvbgAAAAAAAAA0U3RvcmVzIHRoZSBkZWZhdWx0IHRpbWUtbG9jayBkZWxheSBpbiBzZWNvbmRzICh1NjQpLgAAABFUaW1lTG9ja0RlbGF5U2VjcwAAAAAAAAAAAAArQ291bnRlciBmb3IgcGVuZGluZyB0aW1lLWxvY2tlZCBvcGVyYXRpb25zLgAAAAAOUGVuZGluZ09wQ291bnQAAAAAAAEAAAAwQSBzaW5nbGUgcGVuZGluZyBtaW50IG9wZXJhdGlvbiBrZXllZCBieSBpdHMgSUQuAAAAC1BlbmRpbmdNaW50AAAAAAEAAAAGAAAAAQAAADRBIHNpbmdsZSBwZW5kaW5nIGNsYXdiYWNrIG9wZXJhdGlvbiBrZXllZCBieSBpdHMgSUQuAAAAD1BlbmRpbmdDbGF3YmFjawAAAAABAAAABg==",
        "AAAAAgAAACpTdGF0dXMgb2YgYSB0aW1lLWxvY2tlZCBwZW5kaW5nIG9wZXJhdGlvbi4AAAAAAAAAAAAPUGVuZGluZ09wU3RhdHVzAAAAAAMAAAAAAAAAAAAAAAdQZW5kaW5nAAAAAAAAAAAAAAAACEV4ZWN1dGVkAAAAAAAAAAAAAAAJQ2FuY2VsbGVkAAAA",
        "AAAAAQAAADNBIHBlbmRpbmcgbWludCBvcGVyYXRpb24gY3JlYXRlZCBieSBgcHJvcG9zZV9taW50YC4AAAAAAAAAAA1QZW5kaW5nTWludE9wAAAAAAAABAAAAAAAAAAGYW1vdW50AAAAAAALAAAANFVuaXggdGltZXN0YW1wIGFmdGVyIHdoaWNoIHRoZSBtaW50IG1heSBiZSBleGVjdXRlZC4AAAANZXhlY3V0ZV9hZnRlcgAAAAAAAAYAAAAAAAAABnN0YXR1cwAAAAAH0AAAAA9QZW5kaW5nT3BTdGF0dXMAAAAAAAAAAAJ0bwAAAAAAEw==",
        "AAAAAQAAADtBIHBlbmRpbmcgY2xhd2JhY2sgb3BlcmF0aW9uIGNyZWF0ZWQgYnkgYHByb3Bvc2VfY2xhd2JhY2tgLgAAAAAAAAAAEVBlbmRpbmdDbGF3YmFja09wAAAAAAAABAAAAAAAAAAGYW1vdW50AAAAAAALAAAAOFVuaXggdGltZXN0YW1wIGFmdGVyIHdoaWNoIHRoZSBjbGF3YmFjayBtYXkgYmUgZXhlY3V0ZWQuAAAADWV4ZWN1dGVfYWZ0ZXIAAAAAAAAGAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGc3RhdHVzAAAAAAfQAAAAD1BlbmRpbmdPcFN0YXR1cwA=",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gYSB0d28tc3RlcCBhZG1pbiB0cmFuc2ZlciBpcyBwcm9wb3NlZC4AAAAAAAAAABpBZG1pblRyYW5zZmVyUHJvcG9zZWRFdmVudAAAAAAAAQAAAB1hZG1pbl90cmFuc2Zlcl9wcm9wb3NlZF9ldmVudAAAAAAAAAIAAAAAAAAADWN1cnJlbnRfYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAOcHJvcG9zZWRfYWRtaW4AAAAAABMAAAAAAAAAAg==",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gYSBwcm9wb3NlZCBhZG1pbiB0cmFuc2ZlciBpcyBhY2NlcHRlZC4AAAAAAAAAABpBZG1pblRyYW5zZmVyQWNjZXB0ZWRFdmVudAAAAAAAAQAAAB1hZG1pbl90cmFuc2Zlcl9hY2NlcHRlZF9ldmVudAAAAAAAAAIAAAAAAAAACW9sZF9hZG1pbgAAAAAAABMAAAAAAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAAAAAAI=",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIGFkbWluIHRyYW5zZmVyIGlzIGNhbmNlbGxlZC4AAAAAAAAAABtBZG1pblRyYW5zZmVyQ2FuY2VsbGVkRXZlbnQAAAAAAQAAAB5hZG1pbl90cmFuc2Zlcl9jYW5jZWxsZWRfZXZlbnQAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAAAAAAD2NhbmNlbGxlZF9hZG1pbgAAAAATAAAAAAAAAAI=",
        "AAAABQAAAClFbWl0dGVkIHdoZW4gdGhlIGNvbnRyYWN0IGlzIGluaXRpYWxpemVkLgAAAAAAAAAAAAAQSW5pdGlhbGl6ZWRFdmVudAAAAAEAAAARaW5pdGlhbGl6ZWRfZXZlbnQAAAAAAAABAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAACpFbWl0dGVkIHdoZW4gbmV3IE9SR1VTRCB0b2tlbnMgYXJlIG1pbnRlZC4AAAAAAAAAAAALTWludGVkRXZlbnQAAAAAAQAAAAxtaW50ZWRfZXZlbnQAAAADAAAAAAAAAAJ0bwAAAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAAAAAAEG5ld190b3RhbF9zdXBwbHkAAAALAAAAAAAAAAI=",
        "AAAABQAAADVFbWl0dGVkIHdoZW4gYW4gYWNjb3VudCBpcyBhdXRob3JpemVkIHRvIGhvbGQgT1JHVVNELgAAAAAAAAAAAAAPQXV0aG9yaXplZEV2ZW50AAAAAAEAAAAQYXV0aG9yaXplZF9ldmVudAAAAAEAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAAC",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gYW4gYWNjb3VudCdzIGF1dGhvcml6YXRpb24gaXMgcmV2b2tlZC4AAAAAAAAAAAxSZXZva2VkRXZlbnQAAAABAAAADXJldm9rZWRfZXZlbnQAAAAAAAABAAAAAAAAAAdhY2NvdW50AAAAABMAAAABAAAAAg==",
        "AAAABQAAACJFbWl0dGVkIHdoZW4gYW4gYWNjb3VudCBpcyBmcm96ZW4uAAAAAAAAAAAAC0Zyb3plbkV2ZW50AAAAAAEAAAAMZnJvemVuX2V2ZW50AAAAAQAAAAAAAAAHYWNjb3VudAAAAAATAAAAAQAAAAI=",
        "AAAABQAAACRFbWl0dGVkIHdoZW4gYW4gYWNjb3VudCBpcyB1bmZyb3plbi4AAAAAAAAADVVuZnJvemVuRXZlbnQAAAAAAAABAAAADnVuZnJvemVuX2V2ZW50AAAAAAABAAAAAAAAAAdhY2NvdW50AAAAABMAAAABAAAAAg==",
        "AAAABQAAACdFbWl0dGVkIG9uIGEgc3VjY2Vzc2Z1bCB0b2tlbiB0cmFuc2Zlci4AAAAAAAAAAA1UcmFuc2ZlckV2ZW50AAAAAAAAAQAAAA50cmFuc2Zlcl9ldmVudAAAAAAAAwAAAAAAAAAEZnJvbQAAABMAAAABAAAAAAAAAAJ0bwAAAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAB9FbWl0dGVkIHdoZW4gdG9rZW5zIGFyZSBidXJuZWQuAAAAAAAAAAALQnVybmVkRXZlbnQAAAAAAQAAAAxidXJuZWRfZXZlbnQAAAADAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAAAAAAEG5ld190b3RhbF9zdXBwbHkAAAALAAAAAAAAAAI=",
        "AAAABQAAADlFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGNsYXdzIGJhY2sgdG9rZW5zIGZyb20gYW4gYWNjb3VudC4AAAAAAAAAAAAADUNsYXdiYWNrRXZlbnQAAAAAAAABAAAADmNsYXdiYWNrX2V2ZW50AAAAAAADAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAAAAAAEG5ld190b3RhbF9zdXBwbHkAAAALAAAAAAAAAAI=",
        "AAAAAQAAAAAAAAAAAAAAFFBlbmRpbmdBZG1pblRyYW5zZmVyAAAAAgAAAAAAAAAUZXhwaXJlc19hZnRlcl9sZWRnZXIAAAAEAAAAAAAAAAhwcm9wb3NlZAAAABM=",
        "AAAABQAAADlFbWl0dGVkIHdoZW4gYSB0aW1lLWxvY2tlZCBtaW50IGlzIHByb3Bvc2VkIGJ5IHRoZSBhZG1pbi4AAAAAAAAAAAAAEU1pbnRQcm9wb3NlZEV2ZW50AAAAAAAAAQAAABNtaW50X3Byb3Bvc2VkX2V2ZW50AAAAAAQAAAAAAAAABW9wX2lkAAAAAAAABgAAAAAAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAANZXhlY3V0ZV9hZnRlcgAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAERFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIG1pbnQgaXMgZXhlY3V0ZWQgYWZ0ZXIgaXRzIGRlbGF5IGhhcyBlbGFwc2VkLgAAAAAAAAARTWludEV4ZWN1dGVkRXZlbnQAAAAAAAABAAAAE21pbnRfZXhlY3V0ZWRfZXZlbnQAAAAABAAAAAAAAAAFb3BfaWQAAAAAAAAGAAAAAAAAAAAAAAACdG8AAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAABBuZXdfdG90YWxfc3VwcGx5AAAACwAAAAAAAAAC",
        "AAAABQAAADZFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIG1pbnQgaXMgY2FuY2VsbGVkIGJ5IHRoZSBhZG1pbi4AAAAAAAAAAAASTWludENhbmNlbGxlZEV2ZW50AAAAAAABAAAAFG1pbnRfY2FuY2VsbGVkX2V2ZW50AAAAAwAAAAAAAAAFb3BfaWQAAAAAAAAGAAAAAAAAAAAAAAACdG8AAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAD1FbWl0dGVkIHdoZW4gYSB0aW1lLWxvY2tlZCBjbGF3YmFjayBpcyBwcm9wb3NlZCBieSB0aGUgYWRtaW4uAAAAAAAAAAAAABVDbGF3YmFja1Byb3Bvc2VkRXZlbnQAAAAAAAABAAAAF2NsYXdiYWNrX3Byb3Bvc2VkX2V2ZW50AAAAAAQAAAAAAAAABW9wX2lkAAAAAAAABgAAAAAAAAAAAAAABGZyb20AAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAANZXhlY3V0ZV9hZnRlcgAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAEhFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIGNsYXdiYWNrIGlzIGV4ZWN1dGVkIGFmdGVyIGl0cyBkZWxheSBoYXMgZWxhcHNlZC4AAAAAAAAAFUNsYXdiYWNrRXhlY3V0ZWRFdmVudAAAAAAAAAEAAAAXY2xhd2JhY2tfZXhlY3V0ZWRfZXZlbnQAAAAABAAAAAAAAAAFb3BfaWQAAAAAAAAGAAAAAAAAAAAAAAAEZnJvbQAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAABBuZXdfdG90YWxfc3VwcGx5AAAACwAAAAAAAAAC",
        "AAAABQAAADpFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIGNsYXdiYWNrIGlzIGNhbmNlbGxlZCBieSB0aGUgYWRtaW4uAAAAAAAAAAAAFkNsYXdiYWNrQ2FuY2VsbGVkRXZlbnQAAAAAAAEAAAAYY2xhd2JhY2tfY2FuY2VsbGVkX2V2ZW50AAAAAwAAAAAAAAAFb3BfaWQAAAAAAAAGAAAAAAAAAAAAAAAEZnJvbQAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHVwZGF0ZXMgdGhlIHRpbWUtbG9jayBkZWxheS4AAAAAAAAAABlUaW1lTG9ja0RlbGF5VXBkYXRlZEV2ZW50AAAAAAAAAQAAAB10aW1lX2xvY2tfZGVsYXlfdXBkYXRlZF9ldmVudAAAAAAAAAIAAAAAAAAADm9sZF9kZWxheV9zZWNzAAAAAAAGAAAAAAAAAAAAAAAObmV3X2RlbGF5X3NlY3MAAAAAAAYAAAAAAAAAAg==",
        "AAAAAAAAAEdJbml0aWFsaXplIHRoZSBjb250cmFjdCB3aXRoIGFuIGFkbWluIGFkZHJlc3MuCkNhbiBvbmx5IGJlIGNhbGxlZCBvbmNlLgAAAAAKaW5pdGlhbGl6ZQAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALT3JnVXNkRXJyb3IA",
        "AAAAAAAAADBIdW1hbi1yZWFkYWJsZSBuYW1lIG9mIHRoaXMgY29udHJhY3QgKFNFUC0wMDM0KS4AAAAEbmFtZQAAAAAAAAABAAAAEA==",
        "AAAAAAAAACNDb250cmFjdCB2ZXJzaW9uIHN0cmluZyAoU0VQLTAwMzQpLgAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAACpDb250cmFjdCBhdXRob3IgLyBvcmdhbml6YXRpb24gKFNFUC0wMDM0KS4AAAAAAAZhdXRob3IAAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAN5SZXR1cm5zIFNFUC0wMDAxIG1ldGFkYXRhIGV4cGVjdGVkIGZvciB0aGUgT1JHVVNEIGFzc2V0LgoKVGhlc2UgdmFsdWVzIG11c3Qgc3RheSBzeW5jaHJvbml6ZWQgd2l0aCBgYmFja2VuZC8ud2VsbC1rbm93bi9zdGVsbGFyLnRvbWxgCnNvIGNsaWVudHMgY2FuIHZlcmlmeSB0aGUgb24tY2hhaW4gYXNzZXQgY29udHJhY3QgYWdhaW5zdCBob3N0ZWQKU3RlbGxhciBhc3NldCBtZXRhZGF0YS4AAAAAAA1zZXAxX21ldGFkYXRhAAAAAAAAAAAAAAEAAAfQAAAAEVNlcDFBc3NldE1ldGFkYXRhAAAA",
        "AAAAAAAAAGVWZXJpZmllcyBleHRlcm5hbGx5IHN1cHBsaWVkIFNFUC0wMDAxIG1ldGFkYXRhIGFnYWluc3QgdGhlIGNvbnRyYWN0J3MKZXhwZWN0ZWQgT1JHVVNEIGFzc2V0IG1ldGFkYXRhLgAAAAAAABR2ZXJpZnlfc2VwMV9tZXRhZGF0YQAAAAUAAAAAAAAABGNvZGUAAAAQAAAAAAAAAAZpc3N1ZXIAAAAAABAAAAAAAAAAC2hvbWVfZG9tYWluAAAAABAAAAAAAAAAEGRpc3BsYXlfZGVjaW1hbHMAAAAEAAAAAAAAAAxhbmNob3JfYXNzZXQAAAAQAAAAAQAAAAE=",
        "AAAAAAAAACpSZXR1cm5zIHRoZSB0b3RhbCBtaW50ZWQgc3VwcGx5IG9mIE9SR1VTRC4AAAAAAAx0b3RhbF9zdXBwbHkAAAAAAAAAAQAAA+kAAAALAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAChSZXR1cm5zIHRoZSBPUkdVU0QgYmFsYW5jZSBvZiBgYWNjb3VudGAuAAAAB2JhbGFuY2UAAAAAAQAAAAAAAAAHYWNjb3VudAAAAAATAAAAAQAAA+kAAAALAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAADdSZXR1cm5zIHdoZXRoZXIgYGFjY291bnRgIGlzIGF1dGhvcml6ZWQgdG8gaG9sZCBPUkdVU0QuAAAAAA1pc19hdXRob3JpemVkAAAAAAAAAQAAAAAAAAAHYWNjb3VudAAAAAATAAAAAQAAA+kAAAABAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAC5SZXR1cm5zIHdoZXRoZXIgYGFjY291bnRgIGlzIGN1cnJlbnRseSBmcm96ZW4uAAAAAAAJaXNfZnJvemVuAAAAAAAAAQAAAAAAAAAHYWNjb3VudAAAAAATAAAAAQAAA+kAAAABAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAEJBdXRob3JpemUgYGFjY291bnRgIHRvIGhvbGQgT1JHVVNELiAgT25seSB0aGUgYWRtaW4gY2FuIGNhbGwgdGhpcy4AAAAAAAlhdXRob3JpemUAAAAAAAABAAAAAAAAAAdhY2NvdW50AAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAE9SZXZva2UgYGFjY291bnRgJ3MgYXV0aG9yaXphdGlvbiB0byBob2xkIE9SR1VTRC4gIE9ubHkgdGhlIGFkbWluIGNhbiBjYWxsIHRoaXMuAAAAAAZyZXZva2UAAAAAAAEAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAEZGcmVlemUgYGFjY291bnRgIOKAlCBhbGwgdHJhbnNmZXJzIHRvL2Zyb20gdGhpcyBhY2NvdW50IGFyZSBzdXNwZW5kZWQuAAAAAAAGZnJlZXplAAAAAAABAAAAAAAAAAdhY2NvdW50AAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAEVVbmZyZWV6ZSBgYWNjb3VudGAsIHJlc3RvcmluZyBpdHMgYWJpbGl0eSB0byBzZW5kIGFuZCByZWNlaXZlIHRva2Vucy4AAAAAAAAIdW5mcmVlemUAAAABAAAAAAAAAAdhY2NvdW50AAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAGBNaW50IGBhbW91bnRgIE9SR1VTRCBpbnRvIGB0b2AncyBhY2NvdW50LgpSZWNpcGllbnQgbXVzdCBiZSBhdXRob3JpemVkOyBhbW91bnQgbXVzdCBiZSBwb3NpdGl2ZS4AAAAEbWludAAAAAIAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAA+0AAAAAAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAF5UcmFuc2ZlciBgYW1vdW50YCBPUkdVU0QgZnJvbSBgZnJvbWAgdG8gYHRvYC4KQm90aCBhY2NvdW50cyBtdXN0IGJlIGF1dGhvcml6ZWQgYW5kIG5vdCBmcm96ZW4uAAAAAAAIdHJhbnNmZXIAAAADAAAAAAAAAARmcm9tAAAAEwAAAAAAAAACdG8AAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAEBCdXJuIGBhbW91bnRgIG9mIHRoZSBjYWxsZXIncyBvd24gT1JHVVNELCByZWR1Y2luZyB0b3RhbCBzdXBwbHkuAAAABGJ1cm4AAAACAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALT3JnVXNkRXJyb3IA",
        "AAAAAAAAADxBZG1pbiBjbGF3YmFjazogZm9yY2libHkgcmVtb3ZlIGBhbW91bnRgIHRva2VucyBmcm9tIGBmcm9tYC4AAAAIY2xhd2JhY2sAAAACAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALT3JnVXNkRXJyb3IA",
        "AAAAAAAAAAAAAAAWcHJvcG9zZV9hZG1pbl90cmFuc2ZlcgAAAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAAAAAAAVYWNjZXB0X2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAAAAAAAVY2FuY2VsX2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAAAAAAARZ2V0X3BlbmRpbmdfYWRtaW4AAAAAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAAAAAAAaZ2V0X3BlbmRpbmdfYWRtaW5fdHJhbnNmZXIAAAAAAAAAAAABAAAD6AAAB9AAAAAUUGVuZGluZ0FkbWluVHJhbnNmZXI=",
        "AAAAAAAAAAAAAAAIYnVtcF90dGwAAAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALT3JnVXNkRXJyb3IA",
        "AAAAAAAAAPRBZG1pbi1vbmx5IHN0YXRlIG1pZ3JhdGlvbiBlbnRyeXBvaW50IChJc3N1ZSAjMTc1NSkuCgpBZHZhbmNlcyB0aGUgc3RvcmVkIGBTdGF0ZVZlcnNpb25gIHRvIGB0b192ZXJzaW9uYC4gIERvd25ncmFkZXMKKHRvX3ZlcnNpb24g4omkIGN1cnJlbnQpIGFyZSByZWplY3RlZDsgZXhjZWVkaW5nIHRoZSBjb21waWxlZApgU1RBVEVfVkVSU0lPTmAgcGFuaWNzIHRvIHN1cmZhY2UgYSBidWlsZC9kZXBsb3kgbWlzbWF0Y2ggZWFybHkuAAAAB21pZ3JhdGUAAAAAAQAAAAAAAAAKdG9fdmVyc2lvbgAAAAAABAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAGJVcGRhdGUgdGhlIGdsb2JhbCB0aW1lLWxvY2sgZGVsYXkgKGluIHNlY29uZHMpIGZvciBhZG1pbiBvcGVyYXRpb25zLgpPbmx5IHRoZSBhZG1pbiBtYXkgY2FsbCB0aGlzLgAAAAAAEnNldF90aW1lbG9ja19kZWxheQAAAAAAAQAAAAAAAAAObmV3X2RlbGF5X3NlY3MAAAAAAAYAAAABAAAD6QAAA+0AAAAAAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAANlQcm9wb3NlIGEgbWludCBvZiBgYW1vdW50YCB0b2tlbnMgdG8gYHRvYC4gIFRoZSBtaW50IHdpbGwgYmUgZWxpZ2libGUKZm9yIGV4ZWN1dGlvbiBhZnRlciB0aGUgY29uZmlndXJlZCB0aW1lLWxvY2sgZGVsYXkgaGFzIGVsYXBzZWQuCgpSZXR1cm5zIHRoZSBvcGVyYXRpb24gSUQgdGhhdCBtdXN0IGJlIHN1cHBsaWVkIHRvIGBleGVjdXRlX21pbnRgIG9yCmBjYW5jZWxfbWludGAuAAAAAAAADHByb3Bvc2VfbWludAAAAAIAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAYAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAD1FeGVjdXRlIGEgcGVuZGluZyBtaW50IGFmdGVyIGl0cyB0aW1lLWxvY2sgZGVsYXkgaGFzIGVsYXBzZWQuAAAAAAAADGV4ZWN1dGVfbWludAAAAAEAAAAAAAAABW9wX2lkAAAAAAAABgAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAADFDYW5jZWwgYSBwZW5kaW5nIG1pbnQuIE9ubHkgdGhlIGFkbWluIG1heSBjYW5jZWwuAAAAAAAAC2NhbmNlbF9taW50AAAAAAEAAAAAAAAABW9wX2lkAAAAAAAABgAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAHBQcm9wb3NlIGEgY2xhd2JhY2sgb2YgYGFtb3VudGAgdG9rZW5zIGZyb20gYGZyb21gLiAgRWxpZ2libGUgZm9yCmV4ZWN1dGlvbiBhZnRlciB0aGUgY29uZmlndXJlZCB0aW1lLWxvY2sgZGVsYXkuAAAAEHByb3Bvc2VfY2xhd2JhY2sAAAACAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAAGAAAH0AAAAAtPcmdVc2RFcnJvcgA=",
        "AAAAAAAAAEFFeGVjdXRlIGEgcGVuZGluZyBjbGF3YmFjayBhZnRlciBpdHMgdGltZS1sb2NrIGRlbGF5IGhhcyBlbGFwc2VkLgAAAAAAABBleGVjdXRlX2NsYXdiYWNrAAAAAQAAAAAAAAAFb3BfaWQAAAAAAAAGAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALT3JnVXNkRXJyb3IA",
        "AAAAAAAAADVDYW5jZWwgYSBwZW5kaW5nIGNsYXdiYWNrLiBPbmx5IHRoZSBhZG1pbiBtYXkgY2FuY2VsLgAAAAAAAA9jYW5jZWxfY2xhd2JhY2sAAAAAAQAAAAAAAAAFb3BfaWQAAAAAAAAGAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALT3JnVXNkRXJyb3IA",
        "AAAAAAAAAClRdWVyeSBhIHBlbmRpbmcgbWludCBieSBpdHMgb3BlcmF0aW9uIElELgAAAAAAABBnZXRfcGVuZGluZ19taW50AAAAAQAAAAAAAAAFb3BfaWQAAAAAAAAGAAAAAQAAA+kAAAfQAAAADVBlbmRpbmdNaW50T3AAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==",
        "AAAAAAAAAC1RdWVyeSBhIHBlbmRpbmcgY2xhd2JhY2sgYnkgaXRzIG9wZXJhdGlvbiBJRC4AAAAAAAAUZ2V0X3BlbmRpbmdfY2xhd2JhY2sAAAABAAAAAAAAAAVvcF9pZAAAAAAAAAYAAAABAAAD6QAAB9AAAAARUGVuZGluZ0NsYXdiYWNrT3AAAAAAAAfQAAAAC09yZ1VzZEVycm9yAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    initialize: this.txFromJSON<Result<void>>,
        name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        sep1_metadata: this.txFromJSON<Sep1AssetMetadata>,
        verify_sep1_metadata: this.txFromJSON<boolean>,
        total_supply: this.txFromJSON<Result<i128>>,
        balance: this.txFromJSON<Result<i128>>,
        is_authorized: this.txFromJSON<Result<boolean>>,
        is_frozen: this.txFromJSON<Result<boolean>>,
        authorize: this.txFromJSON<Result<void>>,
        revoke: this.txFromJSON<Result<void>>,
        freeze: this.txFromJSON<Result<void>>,
        unfreeze: this.txFromJSON<Result<void>>,
        mint: this.txFromJSON<Result<void>>,
        transfer: this.txFromJSON<Result<void>>,
        burn: this.txFromJSON<Result<void>>,
        clawback: this.txFromJSON<Result<void>>,
        propose_admin_transfer: this.txFromJSON<Result<void>>,
        accept_admin_transfer: this.txFromJSON<Result<void>>,
        cancel_admin_transfer: this.txFromJSON<Result<void>>,
        get_pending_admin: this.txFromJSON<Option<string>>,
        get_pending_admin_transfer: this.txFromJSON<Option<PendingAdminTransfer>>,
        bump_ttl: this.txFromJSON<Result<void>>,
        migrate: this.txFromJSON<Result<void>>,
        set_timelock_delay: this.txFromJSON<Result<void>>,
        propose_mint: this.txFromJSON<Result<u64>>,
        execute_mint: this.txFromJSON<Result<void>>,
        cancel_mint: this.txFromJSON<Result<void>>,
        propose_clawback: this.txFromJSON<Result<u64>>,
        execute_clawback: this.txFromJSON<Result<void>>,
        cancel_clawback: this.txFromJSON<Result<void>>,
        get_pending_mint: this.txFromJSON<Result<PendingMintOp>>,
        get_pending_clawback: this.txFromJSON<Result<PendingClawbackOp>>
  }
}