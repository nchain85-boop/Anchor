import { describe, expect, it } from 'vitest';
import type { ChoreDoc } from '../../src/types/schema';
import {
  categorizeChores,
  choresAssignedTo,
  claimChore,
  completeChore,
  nextAssignee,
  nextDueAt,
  rolloverChore,
} from '../../src/lib/choreEngine';
import { toWallClock } from '../../src/lib/time';

const LONDON = 'Europe/London';

function chore(p: Partial<ChoreDoc> = {}): ChoreDoc {
  return {
    id: 'c1',
    title: 'Take out bins',
    room: 'Kitchen',
    recurrence: 'weekly',
    assignmentMode: 'rotate',
    assigneeOrder: ['a', 'b', 'c'],
    currentAssigneeUid: 'a',
    dueAt: Date.UTC(2026, 0, 5, 19, 0),
    isArchived: false,
    ...p,
  };
}

describe('nextDueAt', () => {
  const base = Date.UTC(2026, 0, 31, 9, 30); // Sat 31 Jan 2026 09:30 UTC

  it('handles every recurrence in UTC', () => {
    expect(nextDueAt(base, 'once', undefined)).toBeNull();
    expect(nextDueAt(base, 'daily', undefined)).toBe(Date.UTC(2026, 1, 1, 9, 30));
    expect(nextDueAt(base, 'weekly', undefined)).toBe(Date.UTC(2026, 1, 7, 9, 30));
    expect(nextDueAt(base, 'biweekly', undefined)).toBe(Date.UTC(2026, 1, 14, 9, 30));
    expect(nextDueAt(base, 'interval_days', 3)).toBe(Date.UTC(2026, 1, 3, 9, 30));
  });

  it('monthly clamps to the end of shorter months', () => {
    expect(nextDueAt(base, 'monthly', undefined)).toBe(Date.UTC(2026, 1, 28, 9, 30));
    expect(nextDueAt(Date.UTC(2028, 0, 31, 9, 30), 'monthly', undefined)).toBe(Date.UTC(2028, 1, 29, 9, 30)); // leap year
    expect(nextDueAt(Date.UTC(2026, 11, 15), 'monthly', undefined)).toBe(Date.UTC(2027, 0, 15)); // year wrap
  });

  it('rejects missing or invalid intervalDays', () => {
    expect(() => nextDueAt(base, 'interval_days', undefined)).toThrow(RangeError);
    expect(() => nextDueAt(base, 'interval_days', 0)).toThrow(RangeError);
    expect(() => nextDueAt(base, 'interval_days', 1.5)).toThrow(RangeError);
  });

  it('preserves local time-of-day across DST changes', () => {
    // Sat 28 Mar 2026 19:00 GMT → Sun 29 Mar is BST (UTC+1): still 19:00 local, only 23h later.
    const beforeSpring = Date.UTC(2026, 2, 28, 19, 0);
    const afterSpring = nextDueAt(beforeSpring, 'daily', undefined, LONDON)!;
    expect(afterSpring - beforeSpring).toBe(23 * 3600_000);
    expect(toWallClock(afterSpring, LONDON)).toMatchObject({ day: 29, hour: 19, minute: 0 });

    // Weekly across autumn change (Sun 25 Oct 2026): Sat 24 Oct 19:00 BST → Sat 31 Oct 19:00 GMT.
    const autumn = Date.UTC(2026, 9, 24, 18, 0); // 19:00 BST
    const afterAutumn = nextDueAt(autumn, 'weekly', undefined, LONDON)!;
    expect(afterAutumn - autumn).toBe((7 * 24 + 1) * 3600_000);
    expect(toWallClock(afterAutumn, LONDON)).toMatchObject({ month: 10, day: 31, hour: 19 });

    // Monthly across spring change.
    const monthly = nextDueAt(Date.UTC(2026, 2, 15, 8, 0), 'monthly', undefined, LONDON)!;
    expect(toWallClock(monthly, LONDON)).toMatchObject({ month: 4, day: 15, hour: 8 });
  });

  it('works in timezones far from UTC', () => {
    const tokyo = Date.UTC(2026, 0, 31, 23, 0); // 08:00 Sun 1 Feb in Tokyo
    const next = nextDueAt(tokyo, 'monthly', undefined, 'Asia/Tokyo')!;
    expect(toWallClock(next, 'Asia/Tokyo')).toMatchObject({ month: 3, day: 1, hour: 8 });
  });
});

describe('nextAssignee', () => {
  it('advances and wraps around', () => {
    expect(nextAssignee(['a', 'b', 'c'], 'a')).toBe('b');
    expect(nextAssignee(['a', 'b', 'c'], 'c')).toBe('a');
  });

  it('starts from the first UID when current is unknown or null', () => {
    expect(nextAssignee(['a', 'b'], 'zz')).toBe('a');
    expect(nextAssignee(['a', 'b'], null)).toBe('a');
  });

  it('keeps current with an empty order', () => {
    expect(nextAssignee([], 'x')).toBe('x');
  });
});

describe('completeChore', () => {
  const now = Date.UTC(2026, 0, 5, 20, 0); // an hour after due

  it('records completion and advances weekly rotation', () => {
    const c = chore();
    const next = completeChore(c, 'a', now);
    expect(next.lastCompletedByUid).toBe('a');
    expect(next.lastCompletedAt).toBe(now);
    expect(next.dueAt).toBe(Date.UTC(2026, 0, 12, 19, 0));
    expect(next.currentAssigneeUid).toBe('b');
    expect(next.isArchived).toBe(false);
  });

  it('wraps the rotation back to index 0', () => {
    expect(completeChore(chore({ currentAssigneeUid: 'c' }), 'c', now).currentAssigneeUid).toBe('a');
  });

  it('rotates even when someone else completes it', () => {
    expect(completeChore(chore({ currentAssigneeUid: 'b' }), 'a', now).currentAssigneeUid).toBe('c');
  });

  it('archives one-off chores without moving dueAt', () => {
    const c = chore({ recurrence: 'once' });
    const next = completeChore(c, 'a', now);
    expect(next.isArchived).toBe(true);
    expect(next.dueAt).toBe(c.dueAt);
    expect(next.currentAssigneeUid).toBe('a');
  });

  it('advances by one step when completed early', () => {
    const early = Date.UTC(2026, 0, 3);
    expect(completeChore(chore(), 'a', early).dueAt).toBe(Date.UTC(2026, 0, 12, 19, 0));
  });

  it('catches up past missed cycles to the next future slot', () => {
    const c = chore({ recurrence: 'daily', dueAt: Date.UTC(2026, 0, 1, 8, 0) });
    const late = Date.UTC(2026, 0, 4, 12, 0);
    expect(completeChore(c, 'a', late).dueAt).toBe(Date.UTC(2026, 0, 5, 8, 0));
  });

  it('stops catching up after a bounded number of steps', () => {
    const c = chore({ recurrence: 'daily', dueAt: 0 });
    const next = completeChore(c, 'a', Date.UTC(2100, 0, 1));
    expect(next.dueAt).toBe(10_000 * 86_400_000);
  });

  it('leaves fixed assignments alone', () => {
    expect(completeChore(chore({ assignmentMode: 'fixed' }), 'a', now).currentAssigneeUid).toBe('a');
  });

  it('keeps assignee for rotate mode with an empty order', () => {
    expect(completeChore(chore({ assigneeOrder: [] }), 'a', now).currentAssigneeUid).toBe('a');
  });

  it('releases claimable chores for the next occurrence', () => {
    expect(completeChore(chore({ assignmentMode: 'claimable' }), 'a', now).currentAssigneeUid).toBeNull();
  });

  it('uses intervalDays and the property timezone', () => {
    const c = chore({ recurrence: 'interval_days', intervalDays: 10, dueAt: Date.UTC(2026, 2, 20, 9, 0) });
    const next = completeChore(c, 'a', Date.UTC(2026, 2, 20, 10, 0), LONDON);
    expect(toWallClock(next.dueAt, LONDON)).toMatchObject({ month: 3, day: 30, hour: 9 });
  });

  it('does not mutate the input', () => {
    const c = chore();
    const copy = structuredClone(c);
    const next = completeChore(c, 'a', now);
    expect(c).toEqual(copy);
    expect(next.assigneeOrder).not.toBe(c.assigneeOrder);
  });
});

describe('claimChore', () => {
  const claimable = chore({ assignmentMode: 'claimable', currentAssigneeUid: null });

  it('claims an unclaimed chore', () => {
    expect(claimChore(claimable, 'g')?.currentAssigneeUid).toBe('g');
  });

  it('is idempotent for the current claimant and refuses others', () => {
    const claimed = claimChore(claimable, 'g')!;
    expect(claimChore(claimed, 'g')?.currentAssigneeUid).toBe('g');
    expect(claimChore(claimed, 'h')).toBeNull();
  });

  it('refuses non-claimable or archived chores', () => {
    expect(claimChore(chore(), 'g')).toBeNull();
    expect(claimChore({ ...claimable, isArchived: true }, 'g')).toBeNull();
  });
});

describe('categorizeChores', () => {
  const now = Date.UTC(2026, 5, 10, 12, 0); // 13:00 BST on 10 June in London

  it('groups by local calendar day and sorts within groups', () => {
    const chores = [
      chore({ id: 'up', title: 'Up', dueAt: Date.UTC(2026, 5, 11, 9, 0) }),
      chore({ id: 'od2', title: 'B', dueAt: Date.UTC(2026, 5, 8, 9, 0) }),
      chore({ id: 'od1', title: 'A', dueAt: Date.UTC(2026, 5, 8, 9, 0) }),
      chore({ id: 'earlier-today', title: 'E', dueAt: Date.UTC(2026, 5, 10, 7, 0) }),
      chore({ id: 'later-today', title: 'L', dueAt: Date.UTC(2026, 5, 10, 20, 0) }),
      chore({ id: 'archived', dueAt: Date.UTC(2026, 5, 10, 8, 0), isArchived: true }),
    ];
    const r = categorizeChores(chores, now, LONDON);
    expect(r.overdue.map((c) => c.id)).toEqual(['od1', 'od2']);
    expect(r.dueToday.map((c) => c.id)).toEqual(['earlier-today', 'later-today']);
    expect(r.upcoming.map((c) => c.id)).toEqual(['up']);
  });

  it('uses the property timezone for the day boundary', () => {
    // 23:30 UTC on 10 June is already 11 June 00:30 in London.
    const c = chore({ dueAt: Date.UTC(2026, 5, 10, 23, 30) });
    expect(categorizeChores([c], now, 'UTC').dueToday).toHaveLength(1);
    expect(categorizeChores([c], now, LONDON).upcoming).toHaveLength(1);
  });

  it('handles an empty list', () => {
    expect(categorizeChores([], now)).toEqual({ overdue: [], dueToday: [], upcoming: [] });
  });
});

describe('choresAssignedTo', () => {
  it('filters by assignee and skips archived', () => {
    const list = [chore({ id: '1' }), chore({ id: '2', currentAssigneeUid: 'b' }), chore({ id: '3', isArchived: true })];
    expect(choresAssignedTo(list, 'a').map((c) => c.id)).toEqual(['1']);
  });
});

describe('rolloverChore', () => {
  it('collapses missed daily cycles into the latest past slot', () => {
    const c = chore({ recurrence: 'daily', dueAt: Date.UTC(2026, 0, 1, 8, 0) });
    const r = rolloverChore(c, Date.UTC(2026, 0, 13, 12, 0))!;
    expect(r.dueAt).toBe(Date.UTC(2026, 0, 13, 8, 0));
    expect(r.currentAssigneeUid).toBe(c.currentAssigneeUid);
    expect(r.lastCompletedAt).toBeUndefined();
  });

  it('leaves chores missed by less than a cycle alone', () => {
    expect(rolloverChore(chore({ dueAt: Date.UTC(2026, 0, 5, 19) }), Date.UTC(2026, 0, 8))).toBeNull();
  });

  it('ignores one-off, archived and future chores', () => {
    expect(rolloverChore(chore({ recurrence: 'once', dueAt: 0 }), Date.UTC(2026, 0, 8))).toBeNull();
    expect(rolloverChore(chore({ isArchived: true, dueAt: 0 }), Date.UTC(2026, 0, 8))).toBeNull();
    expect(rolloverChore(chore({ dueAt: Date.UTC(2027, 0, 1) }), Date.UTC(2026, 0, 8))).toBeNull();
  });

  it('respects the property timezone and the step cap', () => {
    const c = chore({ recurrence: 'weekly', dueAt: Date.UTC(2026, 2, 21, 19, 0) }); // 19:00 GMT
    const r = rolloverChore(c, Date.UTC(2026, 3, 10, 12, 0), LONDON)!;
    expect(toWallClock(r.dueAt, LONDON)).toMatchObject({ month: 4, day: 4, hour: 19 });
    expect(rolloverChore(chore({ recurrence: 'daily', dueAt: 0 }), Date.UTC(2100, 0, 1))!.dueAt).toBe(10_000 * 86_400_000);
  });
});
