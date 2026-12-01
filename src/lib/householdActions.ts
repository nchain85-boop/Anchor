// Firestore writes for everyday household actions. Each returns the write promise,
// but callers should NOT await it for UI flow: offline, Firestore applies the change
// locally at once (listeners update) and the promise only settles once the server
// acknowledges — which may be much later. Use `fireAndReport` to surface failures.
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { ChoreDoc, MemberDoc, MemberRole, NoteDoc, PropertyMode, ShoppingItemDoc } from '../types/schema';
import { applyPresenceUpdate, type PresenceUpdateInput } from './presenceEngine';
import { findExisting, guessCategory, type ShoppingCategory } from './shoppingEngine';
import { buildPetLogWrite } from './notesEngine';
import { defaultPermissions } from './permissions';

const propRef = (db: Firestore, pid: string, ...path: string[]) => doc(db, 'properties', pid, ...path);
export const newDocId = (db: Firestore) => doc(collection(db, '_ids')).id;

/** Run a write without blocking the UI; report a failure (e.g. permission denied) later. */
export function fireAndReport(write: Promise<unknown>, onError: (message: string) => void, message = 'Couldn’t save that change.') {
  write.catch((err: unknown) => {
    console.error(err);
    onError(message);
  });
}

// ---------------------------------------------------------------- presence
export function setPresence(db: Firestore, pid: string, member: MemberDoc, update: PresenceUpdateInput) {
  return updateDoc(propRef(db, pid, 'members', member.uid), {
    presence: applyPresenceUpdate(member.presence, update, Date.now()),
  });
}

// ---------------------------------------------------------------- shopping
export interface NewShoppingInput {
  name: string;
  quantity: string;
  category?: ShoppingCategory;
}

/**
 * Add an item. If an item with the same name exists it's reused: a bought one
 * goes back on the list, an active one gets the new quantity.
 */
export function addShoppingItem(db: Firestore, pid: string, uid: string, items: ShoppingItemDoc[], input: NewShoppingInput) {
  const name = input.name.trim();
  const now = Date.now();
  const existing = findExisting(items, name);
  if (existing) {
    if (!existing.isPurchased) {
      return input.quantity ? updateDoc(propRef(db, pid, 'shoppingItems', existing.id), { quantity: input.quantity }) : Promise.resolve();
    }
    return updateDoc(propRef(db, pid, 'shoppingItems', existing.id), {
      isPurchased: false,
      quantity: input.quantity || existing.quantity,
      addedAt: now,
      addedByUid: uid,
      purchasedByUid: deleteField(),
      purchasedAt: deleteField(),
    });
  }
  const id = newDocId(db);
  const item: ShoppingItemDoc = {
    id,
    name,
    quantity: input.quantity,
    category: input.category ?? guessCategory(name),
    isPurchased: false,
    isStaple: false,
    addedByUid: uid,
    addedAt: now,
  };
  return setDoc(propRef(db, pid, 'shoppingItems', id), item);
}

export function setPurchased(db: Firestore, pid: string, uid: string, item: ShoppingItemDoc, purchased: boolean) {
  const ref = propRef(db, pid, 'shoppingItems', item.id);
  return purchased
    ? updateDoc(ref, { isPurchased: true, purchasedByUid: uid, purchasedAt: Date.now() })
    : updateDoc(ref, { isPurchased: false, purchasedByUid: deleteField(), purchasedAt: deleteField() });
}

/** Put a bought staple back on the list (also refreshes who added it and when). */
export function reAddItem(db: Firestore, pid: string, uid: string, item: ShoppingItemDoc) {
  return updateDoc(propRef(db, pid, 'shoppingItems', item.id), {
    isPurchased: false,
    addedAt: Date.now(),
    addedByUid: uid,
    purchasedByUid: deleteField(),
    purchasedAt: deleteField(),
  });
}

export function setStaple(db: Firestore, pid: string, item: ShoppingItemDoc, isStaple: boolean) {
  return updateDoc(propRef(db, pid, 'shoppingItems', item.id), { isStaple });
}

export function deleteShoppingItem(db: Firestore, pid: string, item: ShoppingItemDoc) {
  return deleteDoc(propRef(db, pid, 'shoppingItems', item.id));
}

/** Remove bought items, keeping staples for quick re-add. */
export function clearPurchased(db: Firestore, pid: string, items: ShoppingItemDoc[]) {
  const batch = writeBatch(db);
  for (const item of items) if (item.isPurchased && !item.isStaple) batch.delete(propRef(db, pid, 'shoppingItems', item.id));
  return batch.commit();
}

// ---------------------------------------------------------------- chores
/** Persist a completion computed by choreEngine.completeChore (only completion fields change). */
export function commitChoreCompletion(db: Firestore, pid: string, after: ChoreDoc) {
  return updateDoc(propRef(db, pid, 'chores', after.id), {
    lastCompletedByUid: after.lastCompletedByUid,
    lastCompletedAt: after.lastCompletedAt,
    dueAt: after.dueAt,
    currentAssigneeUid: after.currentAssigneeUid,
    isArchived: after.isArchived,
  });
}

export function claimChoreAction(db: Firestore, pid: string, chore: ChoreDoc, uid: string) {
  return updateDoc(propRef(db, pid, 'chores', chore.id), { currentAssigneeUid: uid });
}

export function saveChore(db: Firestore, pid: string, chore: ChoreDoc) {
  return setDoc(propRef(db, pid, 'chores', chore.id), chore);
}

export function deleteChore(db: Firestore, pid: string, chore: ChoreDoc) {
  return deleteDoc(propRef(db, pid, 'chores', chore.id));
}

// ---------------------------------------------------------------- notes
export function saveNote(db: Firestore, pid: string, note: NoteDoc) {
  return setDoc(propRef(db, pid, 'notes', note.id), note);
}

export function deleteNote(db: Firestore, pid: string, note: NoteDoc) {
  return deleteDoc(propRef(db, pid, 'notes', note.id));
}

export function logPetFed(db: Firestore, pid: string, notes: NoteDoc[], uid: string, name: string, timeZone: string) {
  const w = buildPetLogWrite(notes, uid, name, Date.now(), timeZone, () => newDocId(db));
  const ref = propRef(db, pid, 'notes', w.id);
  // Updating only body/author/time keeps this within the kiosk's quick-log permission too.
  return w.isNew ? setDoc(ref, w.note) : updateDoc(ref, { body: w.note.body, updatedByUid: uid, updatedAt: w.note.updatedAt });
}

// ---------------------------------------------------------------- members (admin)
export function updateMyProfile(db: Firestore, pid: string, uid: string, profile: { displayName: string; nickname: string }) {
  return updateDoc(propRef(db, pid, 'members', uid), {
    displayName: profile.displayName.trim(),
    nickname: profile.nickname.trim() || deleteField(),
  });
}

/** Change a member's role, resetting their permission flags to the mode's defaults for that role. */
export function setMemberRole(db: Firestore, pid: string, mode: PropertyMode, uid: string, role: MemberRole) {
  return updateDoc(propRef(db, pid, 'members', uid), { role, permissions: defaultPermissions(mode, role) });
}

export function removeMember(db: Firestore, pid: string, uid: string) {
  return deleteDoc(propRef(db, pid, 'members', uid));
}
