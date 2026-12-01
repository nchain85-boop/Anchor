// Side-effect-free helpers for Cloud Functions. Kept free of firebase-admin imports
// so they can be unit-tested from the root Vitest suite (tests/unit/functionsPure.test.ts).

export const PAIRING_TTL_MS = 10 * 60 * 1000;
export const THROTTLE_WINDOW_MS = 10 * 60 * 1000;
export const THROTTLE_MAX_FAILURES = 10;

export interface MemberLike {
  role?: unknown;
  permissions?: { canManageProperty?: unknown } | null;
}

/** Mirrors permissions.ts: admins, or non-guests with canManageProperty. */
export function canManageProperty(member: MemberLike | undefined): boolean {
  if (!member) return false;
  if (member.role === 'admin') return true;
  return member.role === 'member' && member.permissions?.canManageProperty === true;
}

export function normalizePairingCode(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const digits = String(input).replace(/\D/g, '');
  return digits.length === 6 ? digits : null;
}

export function isValidDocId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

export function formatPairingCode(n: number): string {
  return String(n).padStart(6, '0');
}

export interface ThrottleState {
  failures: number;
  windowStart: number;
}

/** Whether another pairing attempt is allowed for a caller with `state`. */
export function isThrottled(state: ThrottleState | undefined, nowMs: number): boolean {
  if (!state) return false;
  if (nowMs - state.windowStart >= THROTTLE_WINDOW_MS) return false;
  return state.failures >= THROTTLE_MAX_FAILURES;
}

/** Next throttle state after a failed attempt. */
export function recordFailure(state: ThrottleState | undefined, nowMs: number): ThrottleState {
  if (!state || nowMs - state.windowStart >= THROTTLE_WINDOW_MS) return { failures: 1, windowStart: nowMs };
  return { failures: state.failures + 1, windowStart: state.windowStart };
}

export interface UtilityLike {
  name: string;
  category: string;
  nextDueDate: number;
  estimatedAmount: number;
}

export interface NextBillSummary {
  utilityName: string;
  category: string;
  nextDueDate: number;
  estimatedAmount?: number;
  updatedAt: number;
}

/**
 * The bill the wall tablet should show: the one due soonest. The amount is
 * omitted when the household masks financial amounts on the wall.
 */
export function computeNextBill(utilities: UtilityLike[], maskAmounts: boolean, nowMs: number): NextBillSummary | null {
  const valid = utilities.filter((u) => typeof u.nextDueDate === 'number' && Number.isFinite(u.nextDueDate));
  if (valid.length === 0) return null;
  const next = valid.reduce((a, b) => (b.nextDueDate < a.nextDueDate ? b : a));
  const summary: NextBillSummary = {
    utilityName: next.name,
    category: next.category,
    nextDueDate: next.nextDueDate,
    updatedAt: nowMs,
  };
  if (!maskAmounts) summary.estimatedAmount = next.estimatedAmount;
  return summary;
}
