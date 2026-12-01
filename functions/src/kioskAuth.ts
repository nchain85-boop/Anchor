// Wall-tablet pairing (CLAUDE.md §7.1).
//
// 1. An admin's phone calls createKioskPairingCode → a 6-digit code valid for 10 minutes.
// 2. The tablet calls exchangeKioskPairingCode with that code (no sign-in needed). The code
//    is single-use; the tablet gets a custom token with { isKiosk, propertyId } claims and a
//    record under properties/{pid}/kiosks/{kioskUid}. Security rules require that record,
//    so deleting it (Settings → Unpair) revokes the tablet immediately.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { REGION } from './config';
import {
  PAIRING_TTL_MS,
  canManageProperty,
  formatPairingCode,
  isThrottled,
  isValidDocId,
  normalizePairingCode,
  recordFailure,
  type ThrottleState,
} from './pure';

interface PairingDoc {
  code: string;
  propertyId: string;
  createdByUid: string;
  expiresAt: number;
}

export const createKioskPairingCode = onCall({ region: REGION }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid || req.auth?.token.isKiosk === true) throw new HttpsError('unauthenticated', 'Sign in on your phone to pair a tablet.');
  const propertyId = (req.data as { propertyId?: unknown } | undefined)?.propertyId;
  if (!isValidDocId(propertyId)) throw new HttpsError('invalid-argument', 'Missing household.');

  const db = getFirestore();
  const member = await db.doc(`properties/${propertyId}/members/${uid}`).get();
  if (!canManageProperty(member.data())) throw new HttpsError('permission-denied', 'Only household admins can pair a wall tablet.');

  const now = Date.now();
  const expiresAt = now + PAIRING_TTL_MS;
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = formatPairingCode(randomInt(0, 1_000_000));
    const ref = db.doc(`kioskPairings/${code}`);
    const created = await db.runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists && (existing.data() as PairingDoc).expiresAt > now) return false;
      const doc: PairingDoc = { code, propertyId, createdByUid: uid, expiresAt };
      tx.set(ref, doc);
      return true;
    });
    if (created) return { code, expiresAt };
  }
  throw new HttpsError('resource-exhausted', 'Couldn’t create a code. Please try again.');
});

export const exchangeKioskPairingCode = onCall({ region: REGION }, async (req) => {
  const code = normalizePairingCode((req.data as { code?: unknown } | undefined)?.code);
  if (!code) throw new HttpsError('invalid-argument', 'Enter the 6-digit code shown on your phone.');

  const db = getFirestore();
  const now = Date.now();
  // Throttle failed guesses per caller IP (hashed; raw IPs are never stored).
  const ip = req.rawRequest.ip ?? 'unknown';
  const throttleRef = db.doc(`kioskPairingThrottle/${createHash('sha256').update(ip).digest('hex')}`);
  const throttle = (await throttleRef.get()).data() as ThrottleState | undefined;
  if (isThrottled(throttle, now)) throw new HttpsError('resource-exhausted', 'Too many attempts. Wait a few minutes and try again.');

  const pairingRef = db.doc(`kioskPairings/${code}`);
  const pairing = await db.runTransaction(async (tx) => {
    const snap = await tx.get(pairingRef);
    if (!snap.exists) return null;
    tx.delete(pairingRef); // single use, even if expired
    const data = snap.data() as PairingDoc;
    return data.expiresAt >= now ? data : null;
  });
  if (!pairing) {
    await throttleRef.set(recordFailure(throttle, now));
    throw new HttpsError('not-found', 'That code is wrong or has expired. Create a new one on your phone.');
  }

  const property = await db.doc(`properties/${pairing.propertyId}`).get();
  if (!property.exists) throw new HttpsError('not-found', 'That household no longer exists.');

  const kioskUid = `kiosk_${randomBytes(12).toString('hex')}`;
  await db.doc(`properties/${pairing.propertyId}/kiosks/${kioskUid}`).set({
    uid: kioskUid,
    label: 'Wall tablet',
    pairedAt: now,
    pairedByUid: pairing.createdByUid,
  });
  const token = await getAuth().createCustomToken(kioskUid, { isKiosk: true, propertyId: pairing.propertyId });
  return { token, propertyId: pairing.propertyId, propertyName: property.get('name') as string };
});
