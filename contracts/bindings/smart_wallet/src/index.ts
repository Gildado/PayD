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




export const WalletError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"NotInitialized"},
  3: {message:"InvalidThreshold"},
  4: {message:"DuplicateSigner"},
  5: {message:"UnknownSigner"},
  6: {message:"InvalidSignature"},
  7: {message:"NotEnoughSignatures"},
  /**
   * Caller attempted to migrate to a version ≤ the current stored version.
   */
  8: {message:"StateVersionDowngrade"}
}





export type SignerKey = {tag: "Ed25519", values: readonly [Buffer]} | {tag: "Secp256k1", values: readonly [Buffer]};

export type SignatureProof = {tag: "Ed25519", values: readonly [Ed25519Proof]} | {tag: "Secp256k1", values: readonly [Secp256k1Proof]};


export interface Ed25519Proof {
  public_key: Buffer;
  signature: Buffer;
}


export interface Secp256k1Proof {
  public_key: Buffer;
  recovery_id: u32;
  signature: Buffer;
}

export type DataKey = {tag: "Signers", values: void} | {tag: "Threshold", values: void} | {tag: "StateVersion", values: void};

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
   * Initializes the wallet with a signer set and a signature threshold.
   */
  init: ({signers, threshold}: {signers: Array<SignerKey>, threshold: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a threshold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the configured threshold.
   */
  threshold: (options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a signer_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the number of configured signers.
   */
  signer_count: (options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a set_threshold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Example admin operation that uses the contract account as the auth source.
   */
  set_threshold: ({threshold}: {threshold: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a add_signer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Adds a new signer key to the wallet. The new key must not duplicate an
   * existing signer. Requires the contract account to authorise (i.e. the
   * current threshold of existing signers must sign this call).
   */
  add_signer: ({new_signer}: {new_signer: SignerKey}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a remove_signer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes an existing signer key from the wallet.
   * Returns `WalletError::UnknownSigner` if the key is not registered, or
   * `WalletError::InvalidThreshold` if removal would drop below the current
   * threshold. Requires the contract account to authorise.
   */
  remove_signer: ({signer}: {signer: SignerKey}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Migration entrypoint for `smart_wallet` (Issue #1755).
   * 
   * Uses `env.current_contract_address().require_auth()` because
   * `smart_wallet` has no separate admin role — the multisig signers
   * collectively authorise changes via `CustomAccountInterface`.
   * Downgrades are rejected with `WalletError::StateVersionDowngrade`.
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
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAAC1dhbGxldEVycm9yAAAAAAgAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAAQAAAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAAAIAAAAAAAAAEEludmFsaWRUaHJlc2hvbGQAAAADAAAAAAAAAA9EdXBsaWNhdGVTaWduZXIAAAAABAAAAAAAAAANVW5rbm93blNpZ25lcgAAAAAAAAUAAAAAAAAAEEludmFsaWRTaWduYXR1cmUAAAAGAAAAAAAAABNOb3RFbm91Z2hTaWduYXR1cmVzAAAAAAcAAABIQ2FsbGVyIGF0dGVtcHRlZCB0byBtaWdyYXRlIHRvIGEgdmVyc2lvbiDiiaQgdGhlIGN1cnJlbnQgc3RvcmVkIHZlcnNpb24uAAAAFVN0YXRlVmVyc2lvbkRvd25ncmFkZQAAAAAAAAg=",
        "AAAABQAAADtFbWl0dGVkIHdoZW4gdGhlIHdhbGxldCBpcyBpbml0aWFsaXplZCB3aXRoIGl0cyBzaWduZXIgc2V0LgAAAAAAAAAAFldhbGxldEluaXRpYWxpemVkRXZlbnQAAAAAAAEAAAAYd2FsbGV0X2luaXRpYWxpemVkX2V2ZW50AAAAAgAAAAAAAAAMc2lnbmVyX2NvdW50AAAABAAAAAAAAAAAAAAACXRocmVzaG9sZAAAAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAADFFbWl0dGVkIHdoZW4gYSBuZXcgc2lnbmVyIGlzIGFkZGVkIHRvIHRoZSB3YWxsZXQuAAAAAAAAAAAAABBTaWduZXJBZGRlZEV2ZW50AAAAAQAAABJzaWduZXJfYWRkZWRfZXZlbnQAAAAAAAIAAAAAAAAABWFkZGVkAAAAAAAH0AAAAAlTaWduZXJLZXkAAAAAAAAAAAAAAAAAAA10b3RhbF9zaWduZXJzAAAAAAAABAAAAAAAAAAC",
        "AAAABQAAADFFbWl0dGVkIHdoZW4gYSBzaWduZXIgaXMgcmVtb3ZlZCBmcm9tIHRoZSB3YWxsZXQuAAAAAAAAAAAAABJTaWduZXJSZW1vdmVkRXZlbnQAAAAAAAEAAAAUc2lnbmVyX3JlbW92ZWRfZXZlbnQAAAACAAAAAAAAAAdyZW1vdmVkAAAAB9AAAAAJU2lnbmVyS2V5AAAAAAAAAAAAAAAAAAANdG90YWxfc2lnbmVycwAAAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAC5FbWl0dGVkIHdoZW4gdGhlIHNpZ25pbmcgdGhyZXNob2xkIGlzIGNoYW5nZWQuAAAAAAAAAAAAFVRocmVzaG9sZENoYW5nZWRFdmVudAAAAAAAAAEAAAAXdGhyZXNob2xkX2NoYW5nZWRfZXZlbnQAAAAAAgAAAAAAAAANb2xkX3RocmVzaG9sZAAAAAAAAAQAAAAAAAAAAAAAAA1uZXdfdGhyZXNob2xkAAAAAAAABAAAAAAAAAAC",
        "AAAAAgAAAAAAAAAAAAAACVNpZ25lcktleQAAAAAAAAIAAAABAAAAAAAAAAdFZDI1NTE5AAAAAAEAAAPuAAAAIAAAAAEAAAAAAAAACVNlY3AyNTZrMQAAAAAAAAEAAAPuAAAAQQ==",
        "AAAAAgAAAAAAAAAAAAAADlNpZ25hdHVyZVByb29mAAAAAAACAAAAAQAAAAAAAAAHRWQyNTUxOQAAAAABAAAH0AAAAAxFZDI1NTE5UHJvb2YAAAABAAAAAAAAAAlTZWNwMjU2azEAAAAAAAABAAAH0AAAAA5TZWNwMjU2azFQcm9vZgAA",
        "AAAAAQAAAAAAAAAAAAAADEVkMjU1MTlQcm9vZgAAAAIAAAAAAAAACnB1YmxpY19rZXkAAAAAA+4AAAAgAAAAAAAAAAlzaWduYXR1cmUAAAAAAAPuAAAAQA==",
        "AAAAAQAAAAAAAAAAAAAADlNlY3AyNTZrMVByb29mAAAAAAADAAAAAAAAAApwdWJsaWNfa2V5AAAAAAPuAAAAQQAAAAAAAAALcmVjb3ZlcnlfaWQAAAAABAAAAAAAAAAJc2lnbmF0dXJlAAAAAAAD7gAAAEA=",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAAAwAAAAAAAAAAAAAAB1NpZ25lcnMAAAAAAAAAAAAAAAAJVGhyZXNob2xkAAAAAAAAAAAAAAAAAAAMU3RhdGVWZXJzaW9u",
        "AAAAAAAAADRSZXR1cm5zIHRoZSBodW1hbi1yZWFkYWJsZSBjb250cmFjdCBuYW1lIChTRVAtMDAzNCkuAAAABG5hbWUAAAAAAAAAAQAAABA=",
        "AAAAAAAAAC9SZXR1cm5zIHRoZSBjb250cmFjdCB2ZXJzaW9uIHN0cmluZyAoU0VQLTAwMzQpLgAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjb250cmFjdCBhdXRob3IgLyBvcmdhbml6YXRpb24gKFNFUC0wMDM0KS4AAAAAAAZhdXRob3IAAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAENJbml0aWFsaXplcyB0aGUgd2FsbGV0IHdpdGggYSBzaWduZXIgc2V0IGFuZCBhIHNpZ25hdHVyZSB0aHJlc2hvbGQuAAAAAARpbml0AAAAAgAAAAAAAAAHc2lnbmVycwAAAAPqAAAH0AAAAAlTaWduZXJLZXkAAAAAAAAAAAAACXRocmVzaG9sZAAAAAAAAAQAAAABAAAD6QAAA+0AAAAAAAAH0AAAAAtXYWxsZXRFcnJvcgA=",
        "AAAAAAAAACFSZXR1cm5zIHRoZSBjb25maWd1cmVkIHRocmVzaG9sZC4AAAAAAAAJdGhyZXNob2xkAAAAAAAAAAAAAAEAAAPpAAAABAAAB9AAAAALV2FsbGV0RXJyb3IA",
        "AAAAAAAAAClSZXR1cm5zIHRoZSBudW1iZXIgb2YgY29uZmlndXJlZCBzaWduZXJzLgAAAAAAAAxzaWduZXJfY291bnQAAAAAAAAAAQAAA+kAAAAEAAAH0AAAAAtXYWxsZXRFcnJvcgA=",
        "AAAAAAAAAEpFeGFtcGxlIGFkbWluIG9wZXJhdGlvbiB0aGF0IHVzZXMgdGhlIGNvbnRyYWN0IGFjY291bnQgYXMgdGhlIGF1dGggc291cmNlLgAAAAAADXNldF90aHJlc2hvbGQAAAAAAAABAAAAAAAAAAl0aHJlc2hvbGQAAAAAAAAEAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALV2FsbGV0RXJyb3IA",
        "AAAAAAAAAMhBZGRzIGEgbmV3IHNpZ25lciBrZXkgdG8gdGhlIHdhbGxldC4gVGhlIG5ldyBrZXkgbXVzdCBub3QgZHVwbGljYXRlIGFuCmV4aXN0aW5nIHNpZ25lci4gUmVxdWlyZXMgdGhlIGNvbnRyYWN0IGFjY291bnQgdG8gYXV0aG9yaXNlIChpLmUuIHRoZQpjdXJyZW50IHRocmVzaG9sZCBvZiBleGlzdGluZyBzaWduZXJzIG11c3Qgc2lnbiB0aGlzIGNhbGwpLgAAAAphZGRfc2lnbmVyAAAAAAABAAAAAAAAAApuZXdfc2lnbmVyAAAAAAfQAAAACVNpZ25lcktleQAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAC1dhbGxldEVycm9yAA==",
        "AAAAAAAAAPRSZW1vdmVzIGFuIGV4aXN0aW5nIHNpZ25lciBrZXkgZnJvbSB0aGUgd2FsbGV0LgpSZXR1cm5zIGBXYWxsZXRFcnJvcjo6VW5rbm93blNpZ25lcmAgaWYgdGhlIGtleSBpcyBub3QgcmVnaXN0ZXJlZCwgb3IKYFdhbGxldEVycm9yOjpJbnZhbGlkVGhyZXNob2xkYCBpZiByZW1vdmFsIHdvdWxkIGRyb3AgYmVsb3cgdGhlIGN1cnJlbnQKdGhyZXNob2xkLiBSZXF1aXJlcyB0aGUgY29udHJhY3QgYWNjb3VudCB0byBhdXRob3Jpc2UuAAAADXJlbW92ZV9zaWduZXIAAAAAAAABAAAAAAAAAAZzaWduZXIAAAAAB9AAAAAJU2lnbmVyS2V5AAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALV2FsbGV0RXJyb3IA",
        "AAAAAAAAATdNaWdyYXRpb24gZW50cnlwb2ludCBmb3IgYHNtYXJ0X3dhbGxldGAgKElzc3VlICMxNzU1KS4KClVzZXMgYGVudi5jdXJyZW50X2NvbnRyYWN0X2FkZHJlc3MoKS5yZXF1aXJlX2F1dGgoKWAgYmVjYXVzZQpgc21hcnRfd2FsbGV0YCBoYXMgbm8gc2VwYXJhdGUgYWRtaW4gcm9sZSDigJQgdGhlIG11bHRpc2lnIHNpZ25lcnMKY29sbGVjdGl2ZWx5IGF1dGhvcmlzZSBjaGFuZ2VzIHZpYSBgQ3VzdG9tQWNjb3VudEludGVyZmFjZWAuCkRvd25ncmFkZXMgYXJlIHJlamVjdGVkIHdpdGggYFdhbGxldEVycm9yOjpTdGF0ZVZlcnNpb25Eb3duZ3JhZGVgLgAAAAAHbWlncmF0ZQAAAAABAAAAAAAAAAp0b192ZXJzaW9uAAAAAAAEAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAALV2FsbGV0RXJyb3IA" ]),
      options
    )
  }
  public readonly fromJSON = {
    name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        init: this.txFromJSON<Result<void>>,
        threshold: this.txFromJSON<Result<u32>>,
        signer_count: this.txFromJSON<Result<u32>>,
        set_threshold: this.txFromJSON<Result<void>>,
        add_signer: this.txFromJSON<Result<void>>,
        remove_signer: this.txFromJSON<Result<void>>,
        migrate: this.txFromJSON<Result<void>>
  }
}