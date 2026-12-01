// Human-friendly time labels in the property's timezone. Pure functions only.
import { DAY_MS, MINUTE_MS, HOUR_MS, fromWallClock, startOfLocalDay, toWallClock } from './time';

/** "08:15" (24-hour) in `timeZone`. */
export function formatClock(epochMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(epochMs);
}

/** Whole local calendar days from `nowMs`'s day to `epochMs`'s day (negative = past). */
export function calendarDayDiff(epochMs: number, nowMs: number, timeZone: string): number {
  // Round: DST days are 23h/25h long.
  return Math.round((startOfLocalDay(epochMs, timeZone) - startOfLocalDay(nowMs, timeZone)) / DAY_MS);
}

/** "Overdue · 2 days", "Overdue · yesterday", "Today 19:00", "Tomorrow 09:00", "Fri 12 Dec". */
export function formatDueLabel(dueAt: number, nowMs: number, timeZone: string): string {
  const diff = calendarDayDiff(dueAt, nowMs, timeZone);
  if (diff < -1) return `Overdue · ${-diff} days`;
  if (diff === -1) return 'Overdue · yesterday';
  if (diff === 0) return `Today ${formatClock(dueAt, timeZone)}`;
  if (diff === 1) return `Tomorrow ${formatClock(dueAt, timeZone)}`;
  if (diff < 7) return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long' }).format(dueAt);
  return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(dueAt);
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago". */
export function formatRelative(epochMs: number, nowMs: number): string {
  const delta = Math.max(0, nowMs - epochMs);
  if (delta < MINUTE_MS) return 'just now';
  if (delta < HOUR_MS) return `${Math.floor(delta / MINUTE_MS)} min ago`;
  if (delta < DAY_MS) return `${Math.floor(delta / HOUR_MS)} h ago`;
  const days = Math.floor(delta / DAY_MS);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** "back 19:30" / "until 08:00 tomorrow" helper for presence expiry. */
export function formatUntil(expiresAt: number, nowMs: number, timeZone: string): string {
  const diff = calendarDayDiff(expiresAt, nowMs, timeZone);
  const clock = formatClock(expiresAt, timeZone);
  if (diff === 0) return clock;
  if (diff === 1) return `${clock} tomorrow`;
  return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(expiresAt);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Values for `<input type="date">` and `<input type="time">` in `timeZone`. */
export function toDateTimeInputs(epochMs: number, timeZone: string): { date: string; time: string } {
  const w = toWallClock(epochMs, timeZone);
  return { date: `${w.year}-${pad(w.month)}-${pad(w.day)}`, time: `${pad(w.hour)}:${pad(w.minute)}` };
}

/** Parse date/time input values as a local time in `timeZone`. Returns null if malformed. */
export function fromDateTimeInputs(date: string, time: string, timeZone: string): number | null {
  const d = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const t = time.match(/^(\d{2}):(\d{2})$/);
  if (!d || !t) return null;
  return fromWallClock(
    { year: +d[1]!, month: +d[2]!, day: +d[3]!, hour: +t[1]!, minute: +t[2]!, second: 0, millisecond: 0 },
    timeZone,
  );
}
