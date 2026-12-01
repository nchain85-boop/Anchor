// Expense splitting & debt simplification (CLAUDE.md §6.3). Pure functions only.
// All arithmetic is done in integer minor units (pence/cents) so sums are exact;
// public functions accept and return major-unit numbers rounded to 2 dp.
import type { ExpenseDoc } from '../types/schema';

const MINOR_FACTOR = 100;

export function toMinor(amount: number): number {
  if (!Number.isFinite(amount)) throw new RangeError('Amount must be a finite number');
  return Math.round(amount * MINOR_FACTOR);
}

export function fromMinor(minor: number): number {
  return minor / MINOR_FACTOR;
}

/** Exact sum of money values (sums in minor units). */
export function sumMoney(values: number[]): number {
  return fromMinor(values.reduce((acc, v) => acc + toMinor(v), 0));
}

/**
 * Split `totalAmount` equally. Any leftover cents go to `payerUid` when they
 * are a participant, otherwise to the first participant, so the shares always
 * sum exactly to `totalAmount`. Duplicate UIDs are ignored.
 */
export function calculateEqualSplit(
  totalAmount: number,
  participantUids: string[],
  payerUid?: string,
): Record<string, number> {
  const uids = [...new Set(participantUids)];
  if (uids.length === 0) throw new RangeError('At least one participant is required');
  const totalMinor = toMinor(totalAmount);
  if (totalMinor < 0) throw new RangeError('Amount must not be negative');

  const base = Math.floor(totalMinor / uids.length);
  const remainder = totalMinor - base * uids.length;
  const remainderUid = payerUid !== undefined && uids.includes(payerUid) ? payerUid : uids[0]!;

  const shares: Record<string, number> = {};
  for (const uid of uids) {
    shares[uid] = fromMinor(base + (uid === remainderUid ? remainder : 0));
  }
  return shares;
}

/** True when every share is non-negative and they sum exactly to `totalAmount`. */
export function validateShares(totalAmount: number, shares: Record<string, number>): boolean {
  const values = Object.values(shares);
  if (values.length === 0) return false;
  if (values.some((v) => !Number.isFinite(v) || v < 0)) return false;
  return values.reduce((acc, v) => acc + toMinor(v), 0) === toMinor(totalAmount);
}

/**
 * Net balance per member: positive = is owed money, negative = owes money.
 * Settled expenses and `household_pot` expenses are ignored. UIDs that appear
 * in expenses but not in `memberUids` (e.g. a former housemate) are included
 * so the balances still net to zero.
 */
export function calculateMemberBalances(expenses: ExpenseDoc[], memberUids: string[]): Record<string, number> {
  const minor: Record<string, number> = {};
  for (const uid of memberUids) minor[uid] = 0;

  for (const e of expenses) {
    if (e.settled || e.splitType === 'household_pot') continue;
    minor[e.paidByUid] = (minor[e.paidByUid] ?? 0) + toMinor(e.amount);
    for (const [uid, share] of Object.entries(e.shares)) {
      minor[uid] = (minor[uid] ?? 0) - toMinor(share);
    }
  }

  const balances: Record<string, number> = {};
  for (const [uid, v] of Object.entries(minor)) balances[uid] = fromMinor(v);
  return balances;
}

export interface Transfer {
  fromUid: string;
  toUid: string;
  amount: number;
}

/**
 * Greedy two-pointer settlement: repeatedly match the largest debtor with the
 * largest creditor, transferring the smaller of the two amounts. Produces at
 * most (n - 1) transfers. Deterministic: ties are broken by UID.
 */
export function simplifyDebts(balances: Record<string, number>): Transfer[] {
  type Entry = { uid: string; minor: number };
  const byMagnitude = (a: Entry, b: Entry) => b.minor - a.minor || a.uid.localeCompare(b.uid);

  const creditors: Entry[] = [];
  const debtors: Entry[] = [];
  for (const [uid, amount] of Object.entries(balances)) {
    const m = toMinor(amount);
    if (m > 0) creditors.push({ uid, minor: m });
    else if (m < 0) debtors.push({ uid, minor: -m });
  }
  creditors.sort(byMagnitude);
  debtors.sort(byMagnitude);

  const transfers: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i]!;
    const creditor = creditors[j]!;
    const amount = Math.min(debtor.minor, creditor.minor);
    transfers.push({ fromUid: debtor.uid, toUid: creditor.uid, amount: fromMinor(amount) });
    debtor.minor -= amount;
    creditor.minor -= amount;
    if (debtor.minor === 0) i++;
    if (creditor.minor === 0) j++;
  }
  return transfers;
}
