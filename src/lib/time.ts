// Timezone-aware calendar arithmetic built on Intl (no external date library).
// Recurring chores must keep their wall-clock time-of-day in the property's
// IANA timezone, so "+1 day" across a DST change is 23h or 25h, not 24h.

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export interface WallClock {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** Wall-clock components of an instant as seen in `timeZone`. */
export function toWallClock(epochMs: number, timeZone: string): WallClock {
  const parts = formatterFor(timeZone).formatToParts(new Date(epochMs));
  const byType: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const p of parts) byType[p.type] = p.value;
  const get = (type: Intl.DateTimeFormatPartTypes): number => Number(byType[type]);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
    millisecond: ((epochMs % 1000) + 1000) % 1000,
  };
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
export function timeZoneOffsetMs(epochMs: number, timeZone: string): number {
  const w = toWallClock(epochMs, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, w.millisecond);
  return asUtc - epochMs;
}

/**
 * Epoch ms for a wall-clock time in `timeZone`. Components may overflow
 * (e.g. day 32) and are normalised like `Date.UTC`. DST handling matches
 * Temporal's "compatible" disambiguation: a repeated time (autumn fall-back)
 * resolves to the earlier instant; a skipped time (spring-forward gap)
 * resolves forward by the gap length (01:30 → 02:30).
 */
export function fromWallClock(w: WallClock, timeZone: string): number {
  const naive = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, w.millisecond);
  const offsetBefore = timeZoneOffsetMs(naive - DAY_MS, timeZone);
  const offsetAfter = timeZoneOffsetMs(naive + DAY_MS, timeZone);
  const candidates = [naive - offsetBefore, naive - offsetAfter].filter(
    (t) => t + timeZoneOffsetMs(t, timeZone) === naive,
  );
  if (candidates.length > 0) return Math.min(...candidates);
  // In a gap: interpret with the pre-transition offset, which lands after the jump.
  return naive - offsetBefore;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Add whole calendar days, preserving local time-of-day. */
export function addCalendarDays(epochMs: number, days: number, timeZone: string): number {
  const w = toWallClock(epochMs, timeZone);
  return fromWallClock({ ...w, day: w.day + days }, timeZone);
}

/**
 * Add whole calendar months, preserving local time-of-day. The day-of-month is
 * clamped to the target month's length (31 Jan + 1 month → 28/29 Feb).
 */
export function addCalendarMonths(epochMs: number, months: number, timeZone: string): number {
  const w = toWallClock(epochMs, timeZone);
  const monthIndex = w.month - 1 + months;
  const year = w.year + Math.floor(monthIndex / 12);
  const month = (((monthIndex % 12) + 12) % 12) + 1;
  const day = Math.min(w.day, daysInMonth(year, month));
  return fromWallClock({ ...w, year, month, day }, timeZone);
}

/** Start (00:00 local) of the calendar day containing `epochMs`. */
export function startOfLocalDay(epochMs: number, timeZone: string): number {
  const w = toWallClock(epochMs, timeZone);
  return fromWallClock({ ...w, hour: 0, minute: 0, second: 0, millisecond: 0 }, timeZone);
}

/** Start (00:00 local) of the following calendar day. */
export function startOfNextLocalDay(epochMs: number, timeZone: string): number {
  const w = toWallClock(epochMs, timeZone);
  return fromWallClock({ ...w, day: w.day + 1, hour: 0, minute: 0, second: 0, millisecond: 0 }, timeZone);
}
