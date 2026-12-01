// Bills, meter readings and settle-up helpers. Pure functions only.
import type { ExpenseDoc, MeterReading, UtilityDoc } from '../types/schema';
import { addCalendarMonths, DAY_MS } from './time';
import { calculateMemberBalances, simplifyDebts, type Transfer } from './splitEngine';

const CYCLE_MONTHS: Record<UtilityDoc['billingCycle'], number> = { monthly: 1, quarterly: 3, annual: 12 };

/** Next due date after paying a bill, keeping the local day/time in `timeZone`. */
export function advanceBillDueDate(nextDueDate: number, cycle: UtilityDoc['billingCycle'], timeZone = 'UTC'): number {
  return addCalendarMonths(nextDueDate, CYCLE_MONTHS[cycle], timeZone);
}

/** Bills sorted by due date (soonest first). */
export function sortUtilities(utilities: UtilityDoc[]): UtilityDoc[] {
  return [...utilities].sort((a, b) => a.nextDueDate - b.nextDueDate || a.name.localeCompare(b.name));
}

export const DEFAULT_METER_UNITS: Partial<Record<UtilityDoc['category'], string>> = {
  electricity: 'kWh',
  gas: 'm³',
  water: 'm³',
};

export interface ReadingWithUsage extends MeterReading {
  /** Change since the previous reading (null for the first). */
  delta: number | null;
  /** Average use per day since the previous reading (null if under a day apart). */
  perDay: number | null;
}

/** Readings newest first, each annotated with usage since the previous one. */
export function meterHistory(readings: MeterReading[]): ReadingWithUsage[] {
  const asc = [...readings].sort((a, b) => a.recordedAt - b.recordedAt);
  const withUsage = asc.map((r, i): ReadingWithUsage => {
    const prev = asc[i - 1];
    if (!prev) return { ...r, delta: null, perDay: null };
    const delta = round3(r.readingValue - prev.readingValue);
    const days = (r.recordedAt - prev.recordedAt) / DAY_MS;
    // A rate over less than a day (e.g. two readings minutes apart) is meaningless.
    return { ...r, delta, perDay: days >= 1 ? round3(delta / days) : null };
  });
  return withUsage.reverse();
}

/** Problems with a new reading, e.g. lower than the last one (meters only go up). */
export function validateReading(readings: MeterReading[], value: number): string | null {
  if (!Number.isFinite(value) || value < 0) return 'Enter the number shown on the meter.';
  // Latest reading; same-time ties resolve to the higher value (meters only go up).
  const last = [...readings].sort((a, b) => b.recordedAt - a.recordedAt || b.readingValue - a.readingValue)[0];
  if (last && value < last.readingValue) return `That’s lower than the last reading (${last.readingValue}). Check the digits.`;
  return null;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function formatMoney(amount: number, currency: string, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
}

export interface SettleUpPlan {
  balances: Record<string, number>;
  transfers: Transfer[];
  allSquare: boolean;
}

export function settleUpPlan(expenses: ExpenseDoc[], memberUids: string[]): SettleUpPlan {
  const balances = calculateMemberBalances(expenses, memberUids);
  const transfers = simplifyDebts(balances);
  return { balances, transfers, allSquare: transfers.length === 0 };
}

/**
 * Expense recording a settle-up payment: `fromUid` paid `toUid`, so the payer is
 * credited and the recipient's share equals the amount, cancelling that debt.
 */
export function buildSettlementExpense(
  id: string,
  transfer: Transfer,
  names: { from: string; to: string },
  nowMs: number,
): ExpenseDoc {
  return {
    id,
    title: `Settle up: ${names.from} → ${names.to}`,
    amount: transfer.amount,
    category: 'other',
    paidByUid: transfer.fromUid,
    splitType: 'custom',
    shares: { [transfer.toUid]: transfer.amount },
    date: nowMs,
    settled: false,
  };
}
