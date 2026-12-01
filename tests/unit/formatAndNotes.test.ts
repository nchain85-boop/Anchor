import { describe, expect, it } from 'vitest';
import type { NoteDoc } from '../../src/types/schema';
import { calendarDayDiff, formatClock, formatDueLabel, formatRelative, formatUntil, fromDateTimeInputs, toDateTimeInputs } from '../../src/lib/format';
import { buildPetLogWrite, findPetLog, petLogBody, pinnedNotes, sortNotes } from '../../src/lib/notesEngine';

const LONDON = 'Europe/London';
const NOW = Date.UTC(2026, 11, 2, 10, 0); // Wed 2 Dec 2026, 10:00 London

describe('format', () => {
  it('formats clocks in the property timezone', () => {
    expect(formatClock(Date.UTC(2026, 6, 1, 7, 15), LONDON)).toBe('08:15');
    expect(formatClock(Date.UTC(2026, 6, 1, 7, 15), 'UTC')).toBe('07:15');
  });

  it('counts calendar days across DST', () => {
    expect(calendarDayDiff(Date.UTC(2026, 2, 30, 8), Date.UTC(2026, 2, 28, 20), LONDON)).toBe(2);
  });

  it('labels due dates', () => {
    expect(formatDueLabel(NOW - 3 * 86_400_000, NOW, LONDON)).toBe('Overdue · 3 days');
    expect(formatDueLabel(NOW - 86_400_000, NOW, LONDON)).toBe('Overdue · yesterday');
    expect(formatDueLabel(Date.UTC(2026, 11, 2, 19, 0), NOW, LONDON)).toBe('Today 19:00');
    expect(formatDueLabel(Date.UTC(2026, 11, 2, 8, 0), NOW, LONDON)).toBe('Today 08:00');
    expect(formatDueLabel(Date.UTC(2026, 11, 3, 9, 0), NOW, LONDON)).toBe('Tomorrow 09:00');
    expect(formatDueLabel(Date.UTC(2026, 11, 5, 9, 0), NOW, LONDON)).toBe('Saturday');
    expect(formatDueLabel(Date.UTC(2026, 11, 18, 9, 0), NOW, LONDON)).toBe('Fri 18 Dec');
  });

  it('formats relative times', () => {
    expect(formatRelative(NOW - 10_000, NOW)).toBe('just now');
    expect(formatRelative(NOW + 10_000, NOW)).toBe('just now');
    expect(formatRelative(NOW - 5 * 60_000, NOW)).toBe('5 min ago');
    expect(formatRelative(NOW - 3 * 3_600_000, NOW)).toBe('3 h ago');
    expect(formatRelative(NOW - 30 * 3_600_000, NOW)).toBe('yesterday');
    expect(formatRelative(NOW - 4 * 86_400_000, NOW)).toBe('4 days ago');
  });

  it('round-trips date/time input values in the property timezone', () => {
    const t = Date.UTC(2026, 6, 4, 18, 5); // 19:05 BST
    expect(toDateTimeInputs(t, LONDON)).toEqual({ date: '2026-07-04', time: '19:05' });
    expect(fromDateTimeInputs('2026-07-04', '19:05', LONDON)).toBe(t);
    expect(fromDateTimeInputs('2026-7-4', '19:05', LONDON)).toBeNull();
    expect(fromDateTimeInputs('2026-07-04', '7pm', LONDON)).toBeNull();
  });

  it('formats presence expiry', () => {
    expect(formatUntil(Date.UTC(2026, 11, 2, 19, 30), NOW, LONDON)).toBe('19:30');
    expect(formatUntil(Date.UTC(2026, 11, 3, 8, 0), NOW, LONDON)).toBe('08:00 tomorrow');
    expect(formatUntil(Date.UTC(2026, 11, 5, 8, 0), NOW, LONDON)).toBe('Sat 08:00');
  });
});

function note(p: Partial<NoteDoc>): NoteDoc {
  return { id: 'n', type: 'announcement', title: 'T', body: '', isPinnedToKiosk: false, updatedByUid: 'u', updatedAt: 0, ...p };
}

describe('notes', () => {
  const notes = [
    note({ id: 'a', type: 'announcement', updatedAt: 1, isPinnedToKiosk: true }),
    note({ id: 'b', type: 'emergency', updatedAt: 0, isPinnedToKiosk: true }),
    note({ id: 'c', type: 'announcement', updatedAt: 5 }),
    note({ id: 'd', type: 'pet_log', updatedAt: 2, isPinnedToKiosk: true }),
    note({ id: 'e', type: 'pet_log', updatedAt: 9 }),
    note({ id: 'f', type: 'wifi_guest', updatedAt: 3, isPinnedToKiosk: true }),
  ];

  it('sorts emergency first, then type, then recency', () => {
    expect(sortNotes(notes).map((n) => n.id)).toEqual(['b', 'c', 'a', 'e', 'd', 'f']);
  });

  it('keeps only pinned notes', () => {
    expect(pinnedNotes(notes).map((n) => n.id)).toEqual(['b', 'a', 'd', 'f']);
  });

  it('finds the most recent pet log', () => {
    expect(findPetLog(notes)?.id).toBe('e');
    expect(findPetLog([])).toBeUndefined();
  });

  it('builds pet log text', () => {
    expect(petLogBody('Alex', Date.UTC(2026, 6, 1, 7, 15), LONDON)).toBe('Fed at 08:15 by Alex');
  });

  it('updates the existing pet log', () => {
    const w = buildPetLogWrite(notes, 'u2', 'Sam', NOW, LONDON, () => 'new');
    expect(w.isNew).toBe(false);
    expect(w.id).toBe('e');
    expect(w.note).toMatchObject({ body: 'Fed at 10:00 by Sam', updatedByUid: 'u2', updatedAt: NOW, type: 'pet_log' });
  });

  it('creates a pinned pet log when none exists', () => {
    const w = buildPetLogWrite([], 'u2', 'Sam', NOW, LONDON, () => 'new');
    expect(w).toEqual({
      id: 'new',
      isNew: true,
      note: { id: 'new', type: 'pet_log', title: 'Pet feeding', body: 'Fed at 10:00 by Sam', isPinnedToKiosk: true, updatedByUid: 'u2', updatedAt: NOW },
    });
  });
});
