import { describe, it, expect } from 'vitest';
import { humanizeVariant, parseContractError } from '../contractErrorParser';
import contractErrorRegistry from '../../generated/contractErrorRegistry.json';

describe('contractErrorParser utils', () => {
  it('parses a known contract error code from simulation string', () => {
    const simulationError = 'Error(Contract, #3)'; // Unauthorized access
    const result = parseContractError(undefined, simulationError);
    expect(result.code).toBe('CONTRACT_ERR_3');
    expect(result.message).toBe('Unauthorized access');
  });

  it('parses a generic error pattern from simulation string', () => {
    const simulationError = 'transaction failed: insufficient funds';
    const result = parseContractError(undefined, simulationError);
    expect(result.code).toBe('INSUFFICIENT_FUNDS');
    expect(result.message).toContain('Insufficient balance');
  });

  it('handles unknown simulation errors gracefully', () => {
    const simulationError = 'something totally weird happened';
    const result = parseContractError(undefined, simulationError);
    expect(result.code).toBe('UNKNOWN_CONTRACT_ERROR');
    expect(result.message).toBe(simulationError);
  });

  it('returns a fallback for missing error information', () => {
    const result = parseContractError();
    expect(result.code).toBe('UNKNOWN_CONTRACT_ERROR');
    expect(result.suggestedAction).toContain('Check your network connection');
  });
});

describe('contractErrorParser with the generated contract error registry', () => {
  it.each(Object.entries(contractErrorRegistry.contracts))(
    '%s: resolves a registry code to that contract variant',
    (contractName, codes) => {
      const [code, variant] = Object.entries(codes)[0] ?? ['', ''];
      const result = parseContractError(undefined, `Error(Contract, #${code})`, contractName);

      expect(result.code).toBe(`CONTRACT_ERR_${code}`);
      expect(result.message).toBe(humanizeVariant(variant));
    }
  );

  it('resolves the same code differently for different contracts', () => {
    // Code 16 is InsufficientEscrowBalance in milestone_escrow and PaymentNotExpired in cross_asset_payment.
    const escrow = parseContractError(undefined, 'Error(Contract, #16)', 'milestone_escrow');
    const crossAsset = parseContractError(undefined, 'Error(Contract, #16)', 'cross_asset_payment');

    expect(escrow.message).toBe('Insufficient escrow balance');
    expect(crossAsset.message).toBe('Payment not expired');
  });

  it('describes an unregistered code for a known contract without guessing a variant', () => {
    const result = parseContractError(undefined, 'Error(Contract, #999)', 'milestone_escrow');

    expect(result.code).toBe('CONTRACT_ERR_999');
    expect(result.message).toBe('Contract milestone_escrow reverted with error code 999.');
  });

  it('turns Rust variant names into sentence-case messages', () => {
    expect(humanizeVariant('AlreadyInitialized')).toBe('Already initialized');
    expect(humanizeVariant('NoPendingAdminTransfer')).toBe('No pending admin transfer');
  });
});
