import { describe, expect, it } from 'vitest';
import {
  THROTTLE_MAX_FAILURES,
  THROTTLE_WINDOW_MS,
  canManageProperty,
  computeNextBill,
  formatPairingCode,
  isThrottled,
  isValidDocId,
  normalizePairingCode,
  recordFailure,
} from '../../functions/src/pure';

const NOW = 1_800_000_000_000;

describe('canManageProperty', () => {
  it('allows admins and members with the flag, never guests', () => {
    expect(canManageProperty({ role: 'admin' })).toBe(true);
    expect(canManageProperty({ role: 'member', permissions: { canManageProperty: true } })).toBe(true);
    expect(canManageProperty({ role: 'member', permissions: { canManageProperty: false } })).toBe(false);
    expect(canManageProperty({ role: 'member', permissions: null })).toBe(false);
    expect(canManageProperty({ role: 'guest', permissions: { canManageProperty: true } })).toBe(false);
    expect(canManageProperty(undefined)).toBe(false);
  });
});

describe('pairing codes', () => {
  it('normalises user input to 6 digits', () => {
    expect(normalizePairingCode('123 456')).toBe('123456');
    expect(normalizePairingCode('12-34-56')).toBe('123456');
    expect(normalizePairingCode(42)).toBeNull();
    expect(normalizePairingCode(123456)).toBe('123456');
    expect(normalizePairingCode('12345')).toBeNull();
    expect(normalizePairingCode(null)).toBeNull();
  });

  it('zero-pads generated codes', () => {
    expect(formatPairingCode(42)).toBe('000042');
    expect(formatPairingCode(999999)).toBe('999999');
  });

  it('validates document ids', () => {
    expect(isValidDocId('abcXYZ_09-')).toBe(true);
    expect(isValidDocId('a/b')).toBe(false);
    expect(isValidDocId('')).toBe(false);
    expect(isValidDocId(5)).toBe(false);
  });
});

describe('throttle', () => {
  it('allows attempts until the failure limit within the window', () => {
    let state = recordFailure(undefined, NOW);
    expect(state).toEqual({ failures: 1, windowStart: NOW });
    for (let i = 1; i < THROTTLE_MAX_FAILURES; i++) state = recordFailure(state, NOW + i);
    expect(state.failures).toBe(THROTTLE_MAX_FAILURES);
    expect(isThrottled(state, NOW + 1000)).toBe(true);
    expect(isThrottled({ failures: THROTTLE_MAX_FAILURES - 1, windowStart: NOW }, NOW)).toBe(false);
    expect(isThrottled(undefined, NOW)).toBe(false);
  });

  it('resets after the window', () => {
    const state = { failures: 50, windowStart: NOW };
    expect(isThrottled(state, NOW + THROTTLE_WINDOW_MS)).toBe(false);
    expect(recordFailure(state, NOW + THROTTLE_WINDOW_MS)).toEqual({ failures: 1, windowStart: NOW + THROTTLE_WINDOW_MS });
  });
});

describe('computeNextBill', () => {
  const utilities = [
    { name: 'Thames Water', category: 'water', nextDueDate: NOW + 9e8, estimatedAmount: 40 },
    { name: 'Octopus Energy', category: 'electricity', nextDueDate: NOW + 3e8, estimatedAmount: 82.5 },
    { name: 'Broken', category: 'other', nextDueDate: Number.NaN, estimatedAmount: 1 },
  ];

  it('picks the soonest bill and hides the amount when masked', () => {
    expect(computeNextBill(utilities, true, NOW)).toEqual({
      utilityName: 'Octopus Energy',
      category: 'electricity',
      nextDueDate: NOW + 3e8,
      updatedAt: NOW,
    });
  });

  it('includes the amount when not masked', () => {
    expect(computeNextBill(utilities, false, NOW)?.estimatedAmount).toBe(82.5);
    expect(computeNextBill([...utilities].reverse(), false, NOW)?.utilityName).toBe('Octopus Energy');
  });

  it('returns null with no valid utilities', () => {
    expect(computeNextBill([], false, NOW)).toBeNull();
    expect(computeNextBill([utilities[2]!], false, NOW)).toBeNull();
  });
});
