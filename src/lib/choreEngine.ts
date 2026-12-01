// Chore rotation, recurrence & grouping (CLAUDE.md §6.2). Pure functions only.
import type { ChoreDoc } from '../types/schema';
import { addCalendarDays, addCalendarMonths, startOfLocalDay, startOfNextLocalDay } from './time';

/** Safety cap so a corrupt dueAt far in the past can't spin forever. */
const MAX_CATCH_UP_STEPS = 10_000;

/**
 * Next occurrence after `dueAt` for a recurrence, preserving the local
 * time-of-day in `timeZone`. Returns `null` for `once`.
 */
export function nextDueAt(
  dueAt: number,
  recurrence: ChoreDoc['recurrence'],
  intervalDays: number | undefined,
  timeZone = 'UTC',
): number | null {
  switch (recurrence) {
    case 'once':
      return null;
    case 'daily':
      return addCalendarDays(dueAt, 1, timeZone);
    case 'weekly':
      return addCalendarDays(dueAt, 7, timeZone);
    case 'biweekly':
      return addCalendarDays(dueAt, 14, timeZone);
    case 'monthly':
      return addCalendarMonths(dueAt, 1, timeZone);
    case 'interval_days': {
      if (intervalDays === undefined || !Number.isInteger(intervalDays) || intervalDays < 1) {
        throw new RangeError('interval_days recurrence requires a positive integer intervalDays');
      }
      return addCalendarDays(dueAt, intervalDays, timeZone);
    }
  }
}

/** Next UID in `order` after `currentUid`, wrapping to index 0. Unknown/null current → first. */
export function nextAssignee(order: string[], currentUid: string | null): string | null {
  if (order.length === 0) return currentUid;
  const idx = currentUid === null ? -1 : order.indexOf(currentUid);
  return order[(idx + 1) % order.length]!;
}

/**
 * Apply a completion and return the updated chore (input is not mutated).
 *
 * - Records who/when completed.
 * - `once` → archived; `dueAt` unchanged.
 * - Recurring → advances `dueAt` by the recurrence at least once, and keeps
 *   advancing while it is still at or before `nowMs`, so completing a chore
 *   that was missed for several cycles lands on the next future slot.
 * - `rotate` → hands off to the next person in `assigneeOrder`.
 * - `claimable` → releases the claim for the next occurrence.
 */
export function completeChore(
  chore: ChoreDoc,
  completedByUid: string,
  nowMs: number,
  timeZone = 'UTC',
): ChoreDoc {
  const next: ChoreDoc = {
    ...chore,
    assigneeOrder: [...chore.assigneeOrder],
    lastCompletedByUid: completedByUid,
    lastCompletedAt: nowMs,
  };

  if (chore.recurrence === 'once') {
    next.isArchived = true;
    return next;
  }

  let due = chore.dueAt;
  let steps = 0;
  do {
    // Non-null: recurrence !== 'once' here.
    due = nextDueAt(due, chore.recurrence, chore.intervalDays, timeZone) as number;
    steps++;
  } while (due <= nowMs && steps < MAX_CATCH_UP_STEPS);
  next.dueAt = due;

  if (chore.assignmentMode === 'rotate' && chore.assigneeOrder.length > 0) {
    next.currentAssigneeUid = nextAssignee(chore.assigneeOrder, chore.currentAssigneeUid);
  } else if (chore.assignmentMode === 'claimable') {
    next.currentAssigneeUid = null;
  }
  return next;
}

/** Claim an unclaimed `claimable` chore. Returns null if it can't be claimed. */
export function claimChore(chore: ChoreDoc, uid: string): ChoreDoc | null {
  if (chore.assignmentMode !== 'claimable' || chore.isArchived) return null;
  if (chore.currentAssigneeUid !== null && chore.currentAssigneeUid !== uid) return null;
  return { ...chore, currentAssigneeUid: uid };
}

export interface CategorizedChores {
  overdue: ChoreDoc[];
  dueToday: ChoreDoc[];
  upcoming: ChoreDoc[];
}

/**
 * Group non-archived chores by local calendar day in `timeZone`:
 * overdue = due before today, dueToday = due any time today, upcoming = after today.
 * Each group is sorted by `dueAt`, then title.
 */
export function categorizeChores(chores: ChoreDoc[], nowMs: number, timeZone = 'UTC'): CategorizedChores {
  const todayStart = startOfLocalDay(nowMs, timeZone);
  const tomorrowStart = startOfNextLocalDay(nowMs, timeZone);
  const result: CategorizedChores = { overdue: [], dueToday: [], upcoming: [] };

  for (const chore of chores) {
    if (chore.isArchived) continue;
    if (chore.dueAt < todayStart) result.overdue.push(chore);
    else if (chore.dueAt < tomorrowStart) result.dueToday.push(chore);
    else result.upcoming.push(chore);
  }

  const byDue = (a: ChoreDoc, b: ChoreDoc) => a.dueAt - b.dueAt || a.title.localeCompare(b.title);
  result.overdue.sort(byDue);
  result.dueToday.sort(byDue);
  result.upcoming.sort(byDue);
  return result;
}

/** Chores currently assigned to `uid` (excludes archived). */
export function choresAssignedTo(chores: ChoreDoc[], uid: string): ChoreDoc[] {
  return chores.filter((c) => !c.isArchived && c.currentAssigneeUid === uid);
}

/**
 * Scheduled rollover for missed recurring chores: collapse missed cycles into the most
 * recent one so a daily chore shows "Today" rather than "Overdue · 12 days". The chore
 * stays due (nothing is recorded as completed and the assignee doesn't change).
 * Returns the updated chore, or null when nothing needs to change.
 */
export function rolloverChore(chore: ChoreDoc, nowMs: number, timeZone = 'UTC'): ChoreDoc | null {
  if (chore.isArchived || chore.recurrence === 'once') return null;
  let due = chore.dueAt;
  let steps = 0;
  for (;;) {
    const next = nextDueAt(due, chore.recurrence, chore.intervalDays, timeZone) as number;
    if (next > nowMs || steps >= MAX_CATCH_UP_STEPS) break;
    due = next;
    steps++;
  }
  return due === chore.dueAt ? null : { ...chore, dueAt: due };
}
