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
 * Stored under [`DataKey::PendingAdmin`] for two-step admin transfer with expiry.
 */
export interface PendingAdminTransfer {
  expires_after_ledger: u32;
  proposed: string;
}

export const ContractError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"NotInitialized"},
  3: {message:"Unauthorized"},
  4: {message:"InvalidAmount"},
  5: {message:"EscrowNotFound"},
  6: {message:"EscrowInactive"},
  7: {message:"MilestoneNotFound"},
  8: {message:"MilestoneAlreadyApproved"},
  9: {message:"MilestoneNotApproved"},
  10: {message:"InvalidMilestones"},
  11: {message:"ContractPaused"},
  12: {message:"LedgerReplayDetected"},
  13: {message:"SameAdmin"},
  14: {message:"NotVerifier"},
  15: {message:"InsufficientFunds"},
  16: {message:"InsufficientEscrowBalance"},
  17: {message:"NotProposedAdmin"},
  18: {message:"NoPendingAdminTransfer"},
  /**
   * Pending admin transfer proposal has passed its expiry ledger.
   */
  19: {message:"AdminTransferExpired"}
}

export type MilestoneStatus = {tag: "Pending", values: void} | {tag: "Approved", values: void} | {tag: "Released", values: void};


export interface Milestone {
  amount: i128;
  description: string;
  status: MilestoneStatus;
}


export interface EscrowRecord {
  beneficiary: string;
  created_at: u64;
  is_active: boolean;
  milestones: Array<Milestone>;
  released_amount: i128;
  sender: string;
  token: string;
  total_amount: i128;
  verifier: string;
}

export type DataKey = {tag: "Admin", values: void} | {tag: "Escrow", values: readonly [u64]} | {tag: "EscrowCount", values: void} | {tag: "LastReleaseLedger", values: readonly [u64]} | {tag: "LastCancelLedger", values: readonly [u64]} | {tag: "LastApproveLedger", values: readonly [u64]} | {tag: "Paused", values: void} | {tag: "StateVersion", values: void} | {tag: "PendingAdmin", values: void};










export interface Client {
  /**
   * Construct and simulate a name transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  name: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a author transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  author: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a initialize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  initialize: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_admin: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Result<string>>>

  /**
   * Construct and simulate a propose_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  propose_admin_transfer: ({proposed_admin}: {proposed_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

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
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a bump_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  bump_ttl: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a create_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  create_escrow: ({sender, beneficiary, verifier, token, milestones}: {sender: string, beneficiary: string, verifier: string, token: string, milestones: Array<Milestone>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a approve_milestone transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  approve_milestone: ({escrow_id, milestone_index}: {escrow_id: u64, milestone_index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a release_milestone transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Release funds for an approved milestone.
   * 
   * Soroban executes each transaction atomically within a single thread, so
   * two concurrent releases for the *same* escrow cannot interleave within a
   * single execution.  However, we defensively re-derive the remaining
   * balance from milestone state before transferring so that future changes
   * (e.g. batched or cross-contract calls) cannot cause a double-spend.
   * 
   * Optimized for resource efficiency: when releasing multiple milestones,
   * use `release_milestones_batch` to reduce storage operations cost.
   */
  release_milestone: ({escrow_id, milestone_index}: {escrow_id: u64, milestone_index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a release_milestones_batch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Release multiple approved milestones in a single transaction for reduced resource cost.
   * This is optimized for escrows with many milestones where sequential single releases
   * would incur high cumulative storage access fees.
   * 
   * # Arguments
   * * `escrow_id` - The escrow ID
   * * `milestone_indices` - Vec of milestone indices to release (must be sorted for optimization)
   */
  release_milestones_batch: ({escrow_id, milestone_indices}: {escrow_id: u64, milestone_indices: Array<u32>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  cancel_escrow: ({escrow_id}: {escrow_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_escrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_escrow: ({escrow_id}: {escrow_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<EscrowRecord>>>

  /**
   * Construct and simulate a get_escrow_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_escrow_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_releasable_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_releasable_amount: ({escrow_id}: {escrow_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only state migration entrypoint (Issue #1755).
   * 
   * Advances `StateVersion` to `to_version`. Rejects downgrades, no-ops,
   * and targets exceeding the compiled constant.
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
      new ContractSpec([ "AAAAAQAAAE9TdG9yZWQgdW5kZXIgW2BEYXRhS2V5OjpQZW5kaW5nQWRtaW5gXSBmb3IgdHdvLXN0ZXAgYWRtaW4gdHJhbnNmZXIgd2l0aCBleHBpcnkuAAAAAAAAAAAUUGVuZGluZ0FkbWluVHJhbnNmZXIAAAACAAAAAAAAABRleHBpcmVzX2FmdGVyX2xlZGdlcgAAAAQAAAAAAAAACHByb3Bvc2VkAAAAEw==",
        "AAAABAAAAAAAAAAAAAAADUNvbnRyYWN0RXJyb3IAAAAAAAATAAAAAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAAAAEAAAAAAAAADk5vdEluaXRpYWxpemVkAAAAAAACAAAAAAAAAAxVbmF1dGhvcml6ZWQAAAADAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAABAAAAAAAAAAORXNjcm93Tm90Rm91bmQAAAAAAAUAAAAAAAAADkVzY3Jvd0luYWN0aXZlAAAAAAAGAAAAAAAAABFNaWxlc3RvbmVOb3RGb3VuZAAAAAAAAAcAAAAAAAAAGE1pbGVzdG9uZUFscmVhZHlBcHByb3ZlZAAAAAgAAAAAAAAAFE1pbGVzdG9uZU5vdEFwcHJvdmVkAAAACQAAAAAAAAARSW52YWxpZE1pbGVzdG9uZXMAAAAAAAAKAAAAAAAAAA5Db250cmFjdFBhdXNlZAAAAAAACwAAAAAAAAAUTGVkZ2VyUmVwbGF5RGV0ZWN0ZWQAAAAMAAAAAAAAAAlTYW1lQWRtaW4AAAAAAAANAAAAAAAAAAtOb3RWZXJpZmllcgAAAAAOAAAAAAAAABFJbnN1ZmZpY2llbnRGdW5kcwAAAAAAAA8AAAAAAAAAGUluc3VmZmljaWVudEVzY3Jvd0JhbGFuY2UAAAAAAAAQAAAAAAAAABBOb3RQcm9wb3NlZEFkbWluAAAAEQAAAAAAAAAWTm9QZW5kaW5nQWRtaW5UcmFuc2ZlcgAAAAAAEgAAAD1QZW5kaW5nIGFkbWluIHRyYW5zZmVyIHByb3Bvc2FsIGhhcyBwYXNzZWQgaXRzIGV4cGlyeSBsZWRnZXIuAAAAAAAAFEFkbWluVHJhbnNmZXJFeHBpcmVkAAAAEw==",
        "AAAAAgAAAAAAAAAAAAAAD01pbGVzdG9uZVN0YXR1cwAAAAADAAAAAAAAAAAAAAAHUGVuZGluZwAAAAAAAAAAAAAAAAhBcHByb3ZlZAAAAAAAAAAAAAAACFJlbGVhc2Vk",
        "AAAAAQAAAAAAAAAAAAAACU1pbGVzdG9uZQAAAAAAAAMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAALZGVzY3JpcHRpb24AAAAAEAAAAAAAAAAGc3RhdHVzAAAAAAfQAAAAD01pbGVzdG9uZVN0YXR1cwA=",
        "AAAAAQAAAAAAAAAAAAAADEVzY3Jvd1JlY29yZAAAAAkAAAAAAAAAC2JlbmVmaWNpYXJ5AAAAABMAAAAAAAAACmNyZWF0ZWRfYXQAAAAAAAYAAAAAAAAACWlzX2FjdGl2ZQAAAAAAAAEAAAAAAAAACm1pbGVzdG9uZXMAAAAAA+oAAAfQAAAACU1pbGVzdG9uZQAAAAAAAAAAAAAPcmVsZWFzZWRfYW1vdW50AAAAAAsAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAx0b3RhbF9hbW91bnQAAAALAAAAAAAAAAh2ZXJpZmllcgAAABM=",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAACQAAAAAAAAAAAAAABUFkbWluAAAAAAAAAQAAAAAAAAAGRXNjcm93AAAAAAABAAAABgAAAAAAAAAAAAAAC0VzY3Jvd0NvdW50AAAAAAEAAAAAAAAAEUxhc3RSZWxlYXNlTGVkZ2VyAAAAAAAAAQAAAAYAAAABAAAAAAAAABBMYXN0Q2FuY2VsTGVkZ2VyAAAAAQAAAAYAAAABAAAAAAAAABFMYXN0QXBwcm92ZUxlZGdlcgAAAAAAAAEAAAAGAAAAAAAAAAAAAAAGUGF1c2VkAAAAAAAAAAAAAAAAAAxTdGF0ZVZlcnNpb24AAAAAAAAAAAAAAAxQZW5kaW5nQWRtaW4=",
        "AAAABQAAAAAAAAAAAAAAEkVzY3Jvd0NyZWF0ZWRFdmVudAAAAAAAAQAAABRlc2Nyb3dfY3JlYXRlZF9ldmVudAAAAAcAAAAAAAAACWVzY3Jvd19pZAAAAAAAAAYAAAABAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAAAAAAAAtiZW5lZmljaWFyeQAAAAATAAAAAAAAAAAAAAAIdmVyaWZpZXIAAAATAAAAAAAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAAAAAAMdG90YWxfYW1vdW50AAAACwAAAAAAAAAAAAAAD21pbGVzdG9uZV9jb3VudAAAAAAEAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAFk1pbGVzdG9uZUFwcHJvdmVkRXZlbnQAAAAAAAEAAAAYbWlsZXN0b25lX2FwcHJvdmVkX2V2ZW50AAAABAAAAAAAAAAJZXNjcm93X2lkAAAAAAAABgAAAAEAAAAAAAAAD21pbGVzdG9uZV9pbmRleAAAAAAEAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAAIdmVyaWZpZXIAAAATAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAFk1pbGVzdG9uZVJlbGVhc2VkRXZlbnQAAAAAAAEAAAAYbWlsZXN0b25lX3JlbGVhc2VkX2V2ZW50AAAABAAAAAAAAAAJZXNjcm93X2lkAAAAAAAABgAAAAEAAAAAAAAAD21pbGVzdG9uZV9pbmRleAAAAAAEAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAALYmVuZWZpY2lhcnkAAAAAEwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAHE1pbGVzdG9uZXNCYXRjaFJlbGVhc2VkRXZlbnQAAAABAAAAH21pbGVzdG9uZXNfYmF0Y2hfcmVsZWFzZWRfZXZlbnQAAAAABAAAAAAAAAAJZXNjcm93X2lkAAAAAAAABgAAAAEAAAAAAAAAD21pbGVzdG9uZV9jb3VudAAAAAAEAAAAAAAAAAAAAAAMdG90YWxfYW1vdW50AAAACwAAAAAAAAAAAAAAC2JlbmVmaWNpYXJ5AAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAFEVzY3Jvd0NhbmNlbGxlZEV2ZW50AAAAAQAAABZlc2Nyb3dfY2FuY2VsbGVkX2V2ZW50AAAAAAAEAAAAAAAAAAllc2Nyb3dfaWQAAAAAAAAGAAAAAQAAAAAAAAAGc2VuZGVyAAAAAAATAAAAAAAAAAAAAAAQcmVjb3ZlcmVkX2Ftb3VudAAAAAsAAAAAAAAAAAAAAA9yZWxlYXNlZF9hbW91bnQAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAGkFkbWluVHJhbnNmZXJQcm9wb3NlZEV2ZW50AAAAAAABAAAAHWFkbWluX3RyYW5zZmVyX3Byb3Bvc2VkX2V2ZW50AAAAAAAAAgAAAAAAAAANY3VycmVudF9hZG1pbgAAAAAAABMAAAAAAAAAAAAAAA5wcm9wb3NlZF9hZG1pbgAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAGkFkbWluVHJhbnNmZXJBY2NlcHRlZEV2ZW50AAAAAAABAAAAHWFkbWluX3RyYW5zZmVyX2FjY2VwdGVkX2V2ZW50AAAAAAAAAgAAAAAAAAAJb2xkX2FkbWluAAAAAAAAEwAAAAAAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAG0FkbWluVHJhbnNmZXJDYW5jZWxsZWRFdmVudAAAAAABAAAAHmFkbWluX3RyYW5zZmVyX2NhbmNlbGxlZF9ldmVudAAAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAPY2FuY2VsbGVkX2FkbWluAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAGkNvbnRyYWN0U3RhdHVzQ2hhbmdlZEV2ZW50AAAAAAABAAAAHWNvbnRyYWN0X3N0YXR1c19jaGFuZ2VkX2V2ZW50AAAAAAAAAgAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAI=",
        "AAAAAAAAAAAAAAAEbmFtZQAAAAAAAAABAAAAEA==",
        "AAAAAAAAAAAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAAAAAAAAGYXV0aG9yAAAAAAAAAAAAAQAAABA=",
        "AAAAAAAAAAAAAAAKaW5pdGlhbGl6ZQAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAJc2V0X2FkbWluAAAAAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAJZ2V0X2FkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAWcHJvcG9zZV9hZG1pbl90cmFuc2ZlcgAAAAAAAQAAAAAAAAAOcHJvcG9zZWRfYWRtaW4AAAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAAAAAAAVYWNjZXB0X2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAVY2FuY2VsX2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAARZ2V0X3BlbmRpbmdfYWRtaW4AAAAAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAAAAAAAKc2V0X3BhdXNlZAAAAAAAAQAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAJaXNfcGF1c2VkAAAAAAAAAAAAAAEAAAAB",
        "AAAAAAAAAAAAAAAIYnVtcF90dGwAAAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAANY3JlYXRlX2VzY3JvdwAAAAAAAAUAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAALYmVuZWZpY2lhcnkAAAAAEwAAAAAAAAAIdmVyaWZpZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACm1pbGVzdG9uZXMAAAAAA+oAAAfQAAAACU1pbGVzdG9uZQAAAAAAAAEAAAPpAAAABgAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAARYXBwcm92ZV9taWxlc3RvbmUAAAAAAAACAAAAAAAAAAllc2Nyb3dfaWQAAAAAAAAGAAAAAAAAAA9taWxlc3RvbmVfaW5kZXgAAAAABAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAhNSZWxlYXNlIGZ1bmRzIGZvciBhbiBhcHByb3ZlZCBtaWxlc3RvbmUuCgpTb3JvYmFuIGV4ZWN1dGVzIGVhY2ggdHJhbnNhY3Rpb24gYXRvbWljYWxseSB3aXRoaW4gYSBzaW5nbGUgdGhyZWFkLCBzbwp0d28gY29uY3VycmVudCByZWxlYXNlcyBmb3IgdGhlICpzYW1lKiBlc2Nyb3cgY2Fubm90IGludGVybGVhdmUgd2l0aGluIGEKc2luZ2xlIGV4ZWN1dGlvbi4gIEhvd2V2ZXIsIHdlIGRlZmVuc2l2ZWx5IHJlLWRlcml2ZSB0aGUgcmVtYWluaW5nCmJhbGFuY2UgZnJvbSBtaWxlc3RvbmUgc3RhdGUgYmVmb3JlIHRyYW5zZmVycmluZyBzbyB0aGF0IGZ1dHVyZSBjaGFuZ2VzCihlLmcuIGJhdGNoZWQgb3IgY3Jvc3MtY29udHJhY3QgY2FsbHMpIGNhbm5vdCBjYXVzZSBhIGRvdWJsZS1zcGVuZC4KCk9wdGltaXplZCBmb3IgcmVzb3VyY2UgZWZmaWNpZW5jeTogd2hlbiByZWxlYXNpbmcgbXVsdGlwbGUgbWlsZXN0b25lcywKdXNlIGByZWxlYXNlX21pbGVzdG9uZXNfYmF0Y2hgIHRvIHJlZHVjZSBzdG9yYWdlIG9wZXJhdGlvbnMgY29zdC4AAAAAEXJlbGVhc2VfbWlsZXN0b25lAAAAAAAAAgAAAAAAAAAJZXNjcm93X2lkAAAAAAAABgAAAAAAAAAPbWlsZXN0b25lX2luZGV4AAAAAAQAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAWVSZWxlYXNlIG11bHRpcGxlIGFwcHJvdmVkIG1pbGVzdG9uZXMgaW4gYSBzaW5nbGUgdHJhbnNhY3Rpb24gZm9yIHJlZHVjZWQgcmVzb3VyY2UgY29zdC4KVGhpcyBpcyBvcHRpbWl6ZWQgZm9yIGVzY3Jvd3Mgd2l0aCBtYW55IG1pbGVzdG9uZXMgd2hlcmUgc2VxdWVudGlhbCBzaW5nbGUgcmVsZWFzZXMKd291bGQgaW5jdXIgaGlnaCBjdW11bGF0aXZlIHN0b3JhZ2UgYWNjZXNzIGZlZXMuCgojIEFyZ3VtZW50cwoqIGBlc2Nyb3dfaWRgIC0gVGhlIGVzY3JvdyBJRAoqIGBtaWxlc3RvbmVfaW5kaWNlc2AgLSBWZWMgb2YgbWlsZXN0b25lIGluZGljZXMgdG8gcmVsZWFzZSAobXVzdCBiZSBzb3J0ZWQgZm9yIG9wdGltaXphdGlvbikAAAAAAAAYcmVsZWFzZV9taWxlc3RvbmVzX2JhdGNoAAAAAgAAAAAAAAAJZXNjcm93X2lkAAAAAAAABgAAAAAAAAARbWlsZXN0b25lX2luZGljZXMAAAAAAAPqAAAABAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAANY2FuY2VsX2VzY3JvdwAAAAAAAAEAAAAAAAAACWVzY3Jvd19pZAAAAAAAAAYAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAAAAAAAKZ2V0X2VzY3JvdwAAAAAAAQAAAAAAAAAJZXNjcm93X2lkAAAAAAAABgAAAAEAAAPpAAAH0AAAAAxFc2Nyb3dSZWNvcmQAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAQZ2V0X2VzY3Jvd19jb3VudAAAAAAAAAABAAAABg==",
        "AAAAAAAAAAAAAAAVZ2V0X3JlbGVhc2FibGVfYW1vdW50AAAAAAAAAQAAAAAAAAAJZXNjcm93X2lkAAAAAAAABgAAAAEAAAPpAAAACwAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAKdBZG1pbi1vbmx5IHN0YXRlIG1pZ3JhdGlvbiBlbnRyeXBvaW50IChJc3N1ZSAjMTc1NSkuCgpBZHZhbmNlcyBgU3RhdGVWZXJzaW9uYCB0byBgdG9fdmVyc2lvbmAuIFJlamVjdHMgZG93bmdyYWRlcywgbm8tb3BzLAphbmQgdGFyZ2V0cyBleGNlZWRpbmcgdGhlIGNvbXBpbGVkIGNvbnN0YW50LgAAAAAHbWlncmF0ZQAAAAABAAAAAAAAAAp0b192ZXJzaW9uAAAAAAAEAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        initialize: this.txFromJSON<Result<void>>,
        set_admin: this.txFromJSON<Result<void>>,
        get_admin: this.txFromJSON<Result<string>>,
        propose_admin_transfer: this.txFromJSON<Result<void>>,
        accept_admin_transfer: this.txFromJSON<Result<void>>,
        cancel_admin_transfer: this.txFromJSON<Result<void>>,
        get_pending_admin: this.txFromJSON<Option<string>>,
        set_paused: this.txFromJSON<Result<void>>,
        is_paused: this.txFromJSON<boolean>,
        bump_ttl: this.txFromJSON<Result<void>>,
        create_escrow: this.txFromJSON<Result<u64>>,
        approve_milestone: this.txFromJSON<Result<void>>,
        release_milestone: this.txFromJSON<Result<void>>,
        release_milestones_batch: this.txFromJSON<Result<void>>,
        cancel_escrow: this.txFromJSON<Result<void>>,
        get_escrow: this.txFromJSON<Result<EscrowRecord>>,
        get_escrow_count: this.txFromJSON<u64>,
        get_releasable_amount: this.txFromJSON<Result<i128>>,
        migrate: this.txFromJSON<Result<void>>
  }
}