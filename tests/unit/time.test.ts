import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  addCalendarMonths,
  daysInMonth,
  fromWallClock,
  startOfLocalDay,
  startOfNextLocalDay,
  timeZoneOffsetMs,
  toWallClock,
} from '../../src/lib/time';

const LONDON = 'Europe/London';
const NY = 'America/New_York';

describe('time helpers', () => {
  it('reads wall-clock components in a timezone', () => {
    expect(toWallClock(Date.UTC(2026, 6, 1, 12, 34, 56, 789), LONDON)).toEqual({
      year: 2026, month: 7, day: 1, hour: 13, minute: 34, second: 56, millisecond: 789,
    });
    expect(toWallClock(Date.UTC(2026, 0, 1, 0, 0), NY)).toMatchObject({ year: 2025, month: 12, day: 31, hour: 19 });
  });

  it('handles pre-1970 instants', () => {
    expect(toWallClock(-1, 'UTC')).toMatchObject({ year: 1969, second: 59, millisecond: 999 });
  });

  it('reports offsets', () => {
    expect(timeZoneOffsetMs(Date.UTC(2026, 0, 15), LONDON)).toBe(0);
    expect(timeZoneOffsetMs(Date.UTC(2026, 6, 15), LONDON)).toBe(3600_000);
    expect(timeZoneOffsetMs(Date.UTC(2026, 6, 15), NY)).toBe(-4 * 3600_000);
  });

  it('round-trips wall clock ↔ epoch', () => {
    const t = Date.UTC(2026, 6, 4, 18, 45);
    expect(fromWallClock(toWallClock(t, LONDON), LONDON)).toBe(t);
    const s = Date.UTC(2026, 2, 8, 15, 0);
    expect(fromWallClock(toWallClock(s, NY), NY)).toBe(s);
  });

  it('resolves repeated fall-back times to the earlier instant', () => {
    // 01:30 on 25 Oct 2026 happens twice in London: 00:30Z (BST) and 01:30Z (GMT).
    const w = { year: 2026, month: 10, day: 25, hour: 1, minute: 30, second: 0, millisecond: 0 };
    expect(fromWallClock(w, LONDON)).toBe(Date.UTC(2026, 9, 25, 0, 30));
  });

  it('pushes non-existent spring-forward times forward', () => {
    // 01:30 on 29 Mar 2026 does not exist in London (clocks jump 01:00 → 02:00).
    const t = fromWallClock({ year: 2026, month: 3, day: 29, hour: 1, minute: 30, second: 0, millisecond: 0 }, LONDON);
    expect(toWallClock(t, LONDON)).toMatchObject({ hour: 2, minute: 30 });
  });

  it('counts days in month', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('adds days and months, including negative months', () => {
    expect(addCalendarDays(Date.UTC(2026, 0, 31), 1, 'UTC')).toBe(Date.UTC(2026, 1, 1));
    expect(addCalendarMonths(Date.UTC(2026, 0, 15), -1, 'UTC')).toBe(Date.UTC(2025, 11, 15));
    expect(addCalendarMonths(Date.UTC(2026, 2, 31), -1, 'UTC')).toBe(Date.UTC(2026, 1, 28));
  });

  it('finds local day boundaries', () => {
    const t = Date.UTC(2026, 5, 10, 23, 30); // 00:30 on 11 June in London
    expect(startOfLocalDay(t, LONDON)).toBe(Date.UTC(2026, 5, 10, 23, 0));
    expect(startOfNextLocalDay(t, LONDON)).toBe(Date.UTC(2026, 5, 11, 23, 0));
    expect(startOfLocalDay(t, 'UTC')).toBe(Date.UTC(2026, 5, 10));
  });
});
