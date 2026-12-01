import { describe, expect, it } from 'vitest';
import type { ExpenseDoc } from '../../src/types/schema';
import {
  calculateEqualSplit,
  calculateMemberBalances,
  fromMinor,
  simplifyDebts,
  sumMoney,
  toMinor,
  validateShares,
} from '../../src/lib/splitEngine';

function expense(p: Partial<ExpenseDoc>): ExpenseDoc {
  return {
    id: 'e',
    title: 'Groceries',
    amount: 0,
    category: 'groceries',
    paidByUid: 'a',
    splitType: 'equal',
    shares: {},
    date: 0,
    settled: false,
    ...p,
  };
}

const sumMinor = (r: Record<string, number>) => Object.values(r).reduce((s, v) => s + toMinor(v), 0);

describe('money helpers', () => {
  it('converts to and from minor units', () => {
    expect(toMinor(10.1)).toBe(1010);
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(fromMinor(1010)).toBe(10.1);
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
    expect(() => toMinor(Number.NaN)).toThrow(RangeError);
    expect(() => toMinor(Infinity)).toThrow(RangeError);
  });
});

describe('calculateEqualSplit', () => {
  it('splits evenly when possible', () => {
    expect(calculateEqualSplit(90, ['a', 'b', 'c'])).toEqual({ a: 30, b: 30, c: 30 });
  });

  it('gives the remainder pennies to the payer', () => {
    expect(calculateEqualSplit(100, ['a', 'b', 'c'], 'b')).toEqual({ a: 33.33, b: 33.34, c: 33.33 });
    expect(calculateEqualSplit(0.05, ['a', 'b', 'c'], 'c')).toEqual({ a: 0.01, b: 0.01, c: 0.03 });
  });

  it('falls back to the first participant when payer is not splitting', () => {
    expect(calculateEqualSplit(10, ['a', 'b', 'c'], 'z')).toEqual({ a: 3.34, b: 3.33, c: 3.33 });
    expect(calculateEqualSplit(10, ['a', 'b', 'c'])).toEqual({ a: 3.34, b: 3.33, c: 3.33 });
  });

  it('sums exactly to the total across many awkward amounts', () => {
    const people = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    for (let pence = 0; pence <= 5000; pence += 37) {
      for (let n = 1; n <= people.length; n++) {
        const total = pence / 100;
        const shares = calculateEqualSplit(total, people.slice(0, n), 'b');
        expect(sumMinor(shares)).toBe(pence);
        expect(validateShares(total, shares)).toBe(true);
        const values = Object.values(shares).map(toMinor);
        expect(Math.max(...values) - Math.min(...values)).toBeLessThan(n);
      }
    }
  });

  it('ignores duplicate participants', () => {
    expect(calculateEqualSplit(10, ['a', 'a', 'b'])).toEqual({ a: 5, b: 5 });
  });

  it('rejects empty participants and negative totals', () => {
    expect(() => calculateEqualSplit(10, [])).toThrow(RangeError);
    expect(() => calculateEqualSplit(-1, ['a'])).toThrow(RangeError);
  });
});

describe('validateShares', () => {
  it('accepts exact custom splits and rejects mismatches', () => {
    expect(validateShares(50, { a: 20, b: 30 })).toBe(true);
    expect(validateShares(0.3, { a: 0.1, b: 0.2 })).toBe(true);
    expect(validateShares(50, { a: 20, b: 29.99 })).toBe(false);
    expect(validateShares(50, {})).toBe(false);
    expect(validateShares(50, { a: 60, b: -10 })).toBe(false);
    expect(validateShares(50, { a: Number.NaN })).toBe(false);
  });
});

describe('calculateMemberBalances', () => {
  it('computes net balances that sum to zero', () => {
    const expenses = [
      expense({ amount: 90, paidByUid: 'a', shares: { a: 30, b: 30, c: 30 } }),
      expense({ amount: 30, paidByUid: 'b', shares: { a: 10, b: 10, c: 10 } }),
    ];
    const b = calculateMemberBalances(expenses, ['a', 'b', 'c']);
    expect(b).toEqual({ a: 50, b: -10, c: -40 });
    expect(sumMinor(b)).toBe(0);
  });

  it('ignores settled and household-pot expenses', () => {
    const expenses = [
      expense({ amount: 100, shares: { a: 50, b: 50 }, settled: true }),
      expense({ amount: 100, shares: { a: 50, b: 50 }, splitType: 'household_pot' }),
    ];
    expect(calculateMemberBalances(expenses, ['a', 'b'])).toEqual({ a: 0, b: 0 });
  });

  it('includes UIDs that are no longer members', () => {
    const b = calculateMemberBalances([expense({ amount: 20, paidByUid: 'gone', shares: { a: 10, gone: 10 } })], ['a']);
    expect(b).toEqual({ a: -10, gone: 10 });
    const owedByFormer = calculateMemberBalances([expense({ amount: 20, paidByUid: 'a', shares: { a: 10, left: 10 } })], ['a']);
    expect(owedByFormer).toEqual({ a: 10, left: -10 });
  });

  it('stays exact with floating-point-hostile amounts', () => {
    const expenses = Array.from({ length: 10 }, () => expense({ amount: 0.3, paidByUid: 'a', shares: { a: 0.1, b: 0.2 } }));
    expect(calculateMemberBalances(expenses, ['a', 'b'])).toEqual({ a: 2, b: -2 });
  });
});

describe('simplifyDebts', () => {
  it('returns no transfers when everyone is square', () => {
    expect(simplifyDebts({ a: 0, b: 0 })).toEqual([]);
    expect(simplifyDebts({})).toEqual([]);
  });

  it('settles a simple two-person debt', () => {
    expect(simplifyDebts({ a: 25, b: -25 })).toEqual([{ fromUid: 'b', toUid: 'a', amount: 25 }]);
  });

  it('matches largest debtor with largest creditor', () => {
    expect(simplifyDebts({ a: 50, b: -10, c: -40 })).toEqual([
      { fromUid: 'c', toUid: 'a', amount: 40 },
      { fromUid: 'b', toUid: 'a', amount: 10 },
    ]);
  });

  it('collapses a chain of debts into one transfer', () => {
    // a owes b 10, b owes c 10 → a pays c directly.
    expect(simplifyDebts({ a: -10, b: 0, c: 10 })).toEqual([{ fromUid: 'a', toUid: 'c', amount: 10 }]);
  });

  it('uses at most n-1 transfers and fully settles every balance', () => {
    const balances = { a: 120.5, b: -33.17, c: -40.01, d: 15, e: -62.32 };
    const transfers = simplifyDebts(balances);
    expect(transfers.length).toBeLessThanOrEqual(4);
    const after: Record<string, number> = Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, toMinor(v)]));
    for (const t of transfers) {
      expect(t.amount).toBeGreaterThan(0);
      after[t.fromUid]! += toMinor(t.amount);
      after[t.toUid]! -= toMinor(t.amount);
    }
    expect(Object.values(after).every((v) => v === 0)).toBe(true);
  });

  it('is deterministic for ties (ordered by UID)', () => {
    expect(simplifyDebts({ z: 10, y: 10, b: -10, a: -10 })).toEqual([
      { fromUid: 'a', toUid: 'y', amount: 10 },
      { fromUid: 'b', toUid: 'z', amount: 10 },
    ]);
  });

  it('round-trips with calculateMemberBalances', () => {
    const shares = calculateEqualSplit(100, ['a', 'b', 'c'], 'a');
    const balances = calculateMemberBalances([expense({ amount: 100, paidByUid: 'a', shares })], ['a', 'b', 'c']);
    expect(simplifyDebts(balances)).toEqual([
      { fromUid: 'b', toUid: 'a', amount: 33.33 },
      { fromUid: 'c', toUid: 'a', amount: 33.33 },
    ]);
  });
});
