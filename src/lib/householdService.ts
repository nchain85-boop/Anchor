// Firestore side effects for creating and joining households. Document shapes
// come from the pure propertyFactory, which the security-rules tests also use.
import { collection, doc, getDoc, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import type { InviteCodeDoc, PropertyMode } from '../types/schema';
import {
  buildJoiningMember,
  buildNewProperty,
  generateInviteCode,
  isValidInviteCode,
  normalizeInviteCode,
} from './propertyFactory';

export interface CreateHouseholdInput {
  name: string;
  mode: PropertyMode;
  currency: string;
  timezone: string;
}

export interface Person {
  uid: string;
  displayName: string;
}

function isPermissionDenied(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'permission-denied';
}

/**
 * Creates the property, founder membership, invite-code lookup and seed data in
 * one atomic batch. If the random invite code is already taken the batch is
 * rejected by the rules, so retry with a fresh code.
 */
export async function createHousehold(db: Firestore, person: Person, input: CreateHouseholdInput): Promise<string> {
  const newId = () => doc(collection(db, '_ids')).id;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const propertyId = newId();
    const bundle = buildNewProperty({
      propertyId,
      name: input.name,
      mode: input.mode,
      currency: input.currency,
      timezone: input.timezone,
      creatorUid: person.uid,
      creatorDisplayName: person.displayName,
      inviteCode: generateInviteCode(),
      nowMs: Date.now(),
      newId,
    });
    const batch = writeBatch(db);
    const prop = doc(db, 'properties', propertyId);
    batch.set(prop, bundle.property);
    batch.set(doc(prop, 'members', person.uid), bundle.member);
    batch.set(doc(db, 'inviteCodes', bundle.inviteCode.code), bundle.inviteCode);
    for (const c of bundle.chores) batch.set(doc(prop, 'chores', c.id), c);
    for (const s of bundle.shoppingItems) batch.set(doc(prop, 'shoppingItems', s.id), s);
    for (const n of bundle.notes) batch.set(doc(prop, 'notes', n.id), n);
    try {
      await batch.commit();
      return propertyId;
    } catch (err) {
      lastError = err;
      if (!isPermissionDenied(err)) throw err;
    }
  }
  throw lastError;
}

export type InviteLookup =
  | { ok: true; invite: InviteCodeDoc }
  | { ok: false; reason: 'format' | 'not_found' };

export async function lookupInviteCode(db: Firestore, rawCode: string): Promise<InviteLookup> {
  const code = normalizeInviteCode(rawCode);
  if (!isValidInviteCode(code)) return { ok: false, reason: 'format' };
  const snap = await getDoc(doc(db, 'inviteCodes', code));
  if (!snap.exists()) return { ok: false, reason: 'not_found' };
  return { ok: true, invite: snap.data() as InviteCodeDoc };
}

export async function joinHousehold(db: Firestore, person: Person, invite: InviteCodeDoc): Promise<string> {
  const member = buildJoiningMember(invite, person.uid, person.displayName, Date.now());
  await setDoc(doc(db, 'properties', invite.propertyId, 'members', person.uid), member);
  return invite.propertyId;
}
