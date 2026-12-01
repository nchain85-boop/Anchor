// Wall-tablet pairing (client side). See functions/src/kioskAuth.ts.
import { httpsCallable } from 'firebase/functions';
import { signInWithCustomToken, signOut } from 'firebase/auth';
import { deleteDoc, doc, updateDoc, type Firestore } from 'firebase/firestore';
import type { PropertyDoc } from '../types/schema';
import { auth, functions } from './firebase';

/** Set on a wall tablet so `/` always lands on the kiosk. */
export const DEVICE_MODE_KEY = 'anchor.deviceMode';

export function isKioskDevice(): boolean {
  try {
    return localStorage.getItem(DEVICE_MODE_KEY) === 'kiosk';
  } catch {
    return false;
  }
}

export function setKioskDevice(on: boolean) {
  try {
    if (on) localStorage.setItem(DEVICE_MODE_KEY, 'kiosk');
    else localStorage.removeItem(DEVICE_MODE_KEY);
  } catch {
    /* storage unavailable */
  }
}

export interface KioskRecord {
  uid: string;
  label: string;
  pairedAt: number;
  pairedByUid: string;
}

export async function createPairingCode(propertyId: string): Promise<{ code: string; expiresAt: number }> {
  const fn = httpsCallable<{ propertyId: string }, { code: string; expiresAt: number }>(functions, 'createKioskPairingCode');
  return (await fn({ propertyId })).data;
}

/** Exchange a code for a kiosk session on this device. */
export async function pairThisDevice(code: string): Promise<{ propertyName: string }> {
  const fn = httpsCallable<{ code: string }, { token: string; propertyId: string; propertyName: string }>(functions, 'exchangeKioskPairingCode');
  const { token, propertyName } = (await fn({ code })).data;
  await signInWithCustomToken(auth, token);
  setKioskDevice(true);
  return { propertyName };
}

/** Leave wall mode on this device (admins can also revoke it remotely). */
export async function exitKioskMode() {
  setKioskDevice(false);
  await signOut(auth);
}

export function unpairKiosk(db: Firestore, propertyId: string, kioskUid: string) {
  return deleteDoc(doc(db, 'properties', propertyId, 'kiosks', kioskUid));
}

export function updateKioskSettings(db: Firestore, propertyId: string, patch: Partial<PropertyDoc['kioskSettings']>) {
  const update: Record<string, string | number | boolean | string[]> = {};
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) update[`kioskSettings.${k}`] = v;
  return updateDoc(doc(db, 'properties', propertyId), update);
}

/** Friendly message from a callable error. */
export function callableErrorMessage(err: unknown): string {
  const e = err as { code?: string; message?: string };
  if (e?.code === 'functions/unavailable' || e?.code === 'functions/internal') return 'Couldn’t reach Anchor. Check the tablet’s connection.';
  if (e?.message && e.code?.startsWith('functions/')) return e.message;
  return 'Something went wrong. Please try again.';
}
