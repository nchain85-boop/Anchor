// Household notes ordering and pet-feeding quick logs. Pure functions only.
import type { NoteDoc } from '../types/schema';
import { formatClock } from './format';

const TYPE_RANK: Record<NoteDoc['type'], number> = { emergency: 0, announcement: 1, pet_log: 2, wifi_guest: 3 };

/** Emergency first, then by type, then most recently updated. */
export function sortNotes(notes: NoteDoc[]): NoteDoc[] {
  return [...notes].sort((a, b) => TYPE_RANK[a.type] - TYPE_RANK[b.type] || b.updatedAt - a.updatedAt);
}

export function pinnedNotes(notes: NoteDoc[]): NoteDoc[] {
  return sortNotes(notes.filter((n) => n.isPinnedToKiosk));
}

/** The household's pet log note (most recently updated if several). */
export function findPetLog(notes: NoteDoc[]): NoteDoc | undefined {
  return notes.filter((n) => n.type === 'pet_log').sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

/** "Fed at 08:15 by Alex" */
export function petLogBody(actorName: string, nowMs: number, timeZone: string): string {
  return `Fed at ${formatClock(nowMs, timeZone)} by ${actorName}`;
}

export interface PetLogWrite {
  id: string;
  isNew: boolean;
  note: NoteDoc;
}

/**
 * The note to write when someone taps "Log fed now": updates the existing pet
 * log, or creates one titled after the pet (default "Pet feeding").
 */
export function buildPetLogWrite(
  notes: NoteDoc[],
  actorUid: string,
  actorName: string,
  nowMs: number,
  timeZone: string,
  newId: () => string,
): PetLogWrite {
  const existing = findPetLog(notes);
  const body = petLogBody(actorName, nowMs, timeZone);
  if (existing) {
    return { id: existing.id, isNew: false, note: { ...existing, body, updatedByUid: actorUid, updatedAt: nowMs } };
  }
  const id = newId();
  return {
    id,
    isNew: true,
    note: { id, type: 'pet_log', title: 'Pet feeding', body, isPinnedToKiosk: true, updatedByUid: actorUid, updatedAt: nowMs },
  };
}
