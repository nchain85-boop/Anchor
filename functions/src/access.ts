// Resolves who is calling a callable function and what they may do, using the same
// permission rules as the app (functions/src/shared is generated from src/lib).
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';
import { memberPrincipal, resolveCapabilities, type Capabilities, type Principal } from './shared/lib/permissions';
import type { MemberDoc, PropertyDoc } from './shared/types/schema';
import { isValidDocId } from './pure';

export interface Caller {
  uid: string;
  principal: Principal;
  capabilities: Capabilities;
  property: PropertyDoc;
}

export async function loadCaller(req: CallableRequest<unknown>, propertyId: unknown): Promise<Caller> {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!isValidDocId(propertyId)) throw new HttpsError('invalid-argument', 'Missing household.');
  const db = getFirestore();
  const propertySnap = await db.doc(`properties/${propertyId}`).get();
  if (!propertySnap.exists) throw new HttpsError('permission-denied', 'Not a member of this household.');
  const property = propertySnap.data() as PropertyDoc;

  let principal: Principal;
  if (req.auth?.token.isKiosk === true) {
    const paired = req.auth.token.propertyId === propertyId && (await db.doc(`properties/${propertyId}/kiosks/${uid}`).get()).exists;
    if (!paired) throw new HttpsError('permission-denied', 'This tablet isn’t paired with this household.');
    principal = { kind: 'kiosk', kioskSettings: property.kioskSettings };
  } else {
    const member = await db.doc(`properties/${propertyId}/members/${uid}`).get();
    if (!member.exists) throw new HttpsError('permission-denied', 'Not a member of this household.');
    principal = memberPrincipal(member.data() as MemberDoc);
  }
  return { uid, principal, capabilities: resolveCapabilities(principal), property };
}

export async function requireManager(req: CallableRequest<unknown>, propertyId: unknown): Promise<Caller> {
  const caller = await loadCaller(req, propertyId);
  if (!caller.capabilities.manageProperty) throw new HttpsError('permission-denied', 'Only household admins can change this.');
  return caller;
}
