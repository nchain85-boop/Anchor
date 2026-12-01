import { describe, expect, it } from 'vitest';
import type { ExpenseDoc, MeterReading, UtilityDoc } from '../../src/types/schema';
import {
  advanceBillDueDate,
  buildSettlementExpense,
  formatMoney,
  meterHistory,
  settleUpPlan,
  sortUtilities,
  validateReading,
} from '../../src/lib/financeEngine';
import { calculateMemberBalances } from '../../src/lib/splitEngine';
import { toWallClock } from '../../src/lib/time';

const DAY = 86_400_000;

describe('bills', () => {
  it('advances due dates by billing cycle, clamping month ends', () => {
    expect(advanceBillDueDate(Date.UTC(2026, 0, 31, 9), 'monthly')).toBe(Date.UTC(2026, 1, 28, 9));
    expect(advanceBillDueDate(Date.UTC(2026, 0, 15), 'quarterly')).toBe(Date.UTC(2026, 3, 15));
    expect(advanceBillDueDate(Date.UTC(2026, 0, 15), 'annual')).toBe(Date.UTC(2027, 0, 15));
    const london = advanceBillDueDate(Date.UTC(2026, 2, 1, 9), 'monthly', 'Europe/London');
    expect(toWallClock(london, 'Europe/London')).toMatchObject({ month: 4, day: 1, hour: 9 });
  });

  it('sorts bills soonest first, then by name', () => {
    const u = (name: string, nextDueDate: number) => ({ name, nextDueDate }) as UtilityDoc;
    expect(sortUtilities([u('Water', 5), u('Gas', 1), u('Broadband', 5)]).map((x) => x.name)).toEqual(['Gas', 'Broadband', 'Water']);
  });

  it('formats money in the household currency', () => {
    expect(formatMoney(82.5, 'GBP', 'en-GB')).toBe('£82.50');
    expect(formatMoney(1234, 'EUR', 'en-GB')).toBe('€1,234.00');
  });
});

describe('meter readings', () => {
  const r = (id: string, readingValue: number, recordedAt: number): MeterReading => ({ id, readingValue, unit: 'kWh', recordedAt, recordedByUid: 'u' });
  const readings = [r('b', 1100, 10 * DAY), r('a', 1000, 0), r('c', 1100.5, 10 * DAY)];

  it('annotates usage since the previous reading, newest first', () => {
    expect(meterHistory(readings).map(({ id, delta, perDay }) => ({ id, delta, perDay }))).toEqual([
      { id: 'c', delta: 0.5, perDay: null }, // same timestamp → no rate
      { id: 'b', delta: 100, perDay: 10 },
      { id: 'a', delta: null, perDay: null },
    ]);
    expect(meterHistory([])).toEqual([]);
    expect(meterHistory([r('x', 1, 0), r('y', 2, DAY / 2)])[0]!.perDay).toBeNull(); // under a day apart
  });

  it('validates new readings', () => {
    expect(validateReading(readings, 1200)).toBeNull();
    expect(validateReading(readings, 1100.5)).toBeNull();
    expect(validateReading(readings, 900)).toContain('lower than the last reading (1100.5)');
    expect(validateReading(readings, Number.NaN)).toContain('Enter');
    expect(validateReading(readings, -1)).toContain('Enter');
    expect(validateReading([], 0)).toBeNull();
  });
});

describe('settle up', () => {
  const expense = (p: Partial<ExpenseDoc>): ExpenseDoc => ({
    id: 'e', title: 'x', amount: 0, category: 'groceries', paidByUid: 'a', splitType: 'equal', shares: {}, date: 0, settled: false, ...p,
  });

  it('plans minimal transfers', () => {
    const plan = settleUpPlan([expense({ amount: 90, paidByUid: 'a', shares: { a: 30, b: 30, c: 30 } })], ['a', 'b', 'c']);
    expect(plan.allSquare).toBe(false);
    expect(plan.transfers).toEqual([
      { fromUid: 'b', toUid: 'a', amount: 30 },
      { fromUid: 'c', toUid: 'a', amount: 30 },
    ]);
    expect(settleUpPlan([], ['a']).allSquare).toBe(true);
  });

  it('a settlement expense cancels exactly that debt', () => {
    const base = [expense({ amount: 60, paidByUid: 'a', shares: { a: 30, b: 30 } })];
    const plan = settleUpPlan(base, ['a', 'b']);
    const s = buildSettlementExpense('s1', plan.transfers[0]!, { from: 'Sam', to: 'Alex' }, 123);
    expect(s).toEqual({
      id: 's1', title: 'Settle up: Sam → Alex', amount: 30, category: 'other', paidByUid: 'b',
      splitType: 'custom', shares: { a: 30 }, date: 123, settled: false,
    });
    expect(calculateMemberBalances([...base, s], ['a', 'b'])).toEqual({ a: 0, b: 0 });
  });
});
