// POST /homeWebhook?propertyId={pid} with `Authorization: Bearer <secret>` (CLAUDE.md §7.2).
// Presence from routers / Home Assistant / iOS Shortcuts / Android Tasker, and smart-home
// entity state sync. Presence follows the app's precedence rules (manual wins for 15 min).
import { onCall, onRequest } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';
import { REGION } from './config';
import { isValidDocId } from './pure';
import { newWebhookSecret, parseWebhookPayload, verifyBearer } from './webhookPure';
import { applyPresenceUpdate, shouldAcceptAutomatedPresenceUpdate } from './shared/lib/presenceEngine';
import type { MemberDoc } from './shared/types/schema';
import { requireManager } from './access';

export const homeWebhook = onRequest({ region: REGION }, async (req, res) => {
  if (req.method !== 'POST') {
    res.set('Allow', 'POST').status(405).json({ ok: false, error: 'Use POST' });
    return;
  }
  const propertyId = req.query.propertyId;
  if (!isValidDocId(propertyId)) {
    res.status(400).json({ ok: false, error: 'propertyId query parameter is required' });
    return;
  }

  const db = getFirestore();
  const property = await db.doc(`properties/${propertyId}`).get();
  // Same response for unknown households and bad secrets, so ids can't be probed.
  if (!property.exists || !verifyBearer(req.get('authorization'), property.get('webhookSecretHash') as string | undefined)) {
    res.status(401).json({ ok: false, error: 'Unauthorized' });
    return;
  }

  const parsed = parseWebhookPayload(req.body);
  if (!parsed.ok) {
    res.status(400).json({ ok: false, error: parsed.error });
    return;
  }
  const payload = parsed.payload;
  const now = Date.now();

  if (payload.type === 'presence') {
    const members = db.collection(`properties/${propertyId}/members`);
    let ref = payload.memberUid ? members.doc(payload.memberUid) : null;
    if (!ref && payload.deviceIdentifier) {
      const match = await members.where('presence.deviceIdentifier', '==', payload.deviceIdentifier).limit(1).get();
      ref = match.docs[0]?.ref ?? null;
    }
    if (!ref) {
      res.status(404).json({ ok: false, error: 'No member matches that memberUid or deviceIdentifier' });
      return;
    }
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref!);
      if (!snap.exists) return { found: false as const };
      const member = snap.data() as MemberDoc;
      if (!shouldAcceptAutomatedPresenceUpdate(member.presence, payload.source, now)) {
        return { found: true as const, applied: false, reason: 'manual_override_window' };
      }
      tx.update(ref!, { presence: applyPresenceUpdate(member.presence, { status: payload.status, source: payload.source }, now) });
      return { found: true as const, applied: true };
    });
    if (!result.found) {
      res.status(404).json({ ok: false, error: 'No member matches that memberUid' });
      return;
    }
    res.json({ ok: true, memberUid: ref.id, status: payload.status, applied: result.applied, ...(result.applied ? {} : { reason: result.reason }) });
    return;
  }

  // entity_state
  const matches = await db.collection(`properties/${propertyId}/smartHome`).where('externalRef.entityId', '==', payload.entityId).get();
  if (matches.empty) {
    res.status(404).json({ ok: false, error: `No smart-home tile uses entity ${payload.entityId}` });
    return;
  }
  const batch = db.batch();
  for (const d of matches.docs) {
    batch.update(d.ref, { state: payload.state, updatedAt: now, ...(payload.numericValue !== undefined ? { numericValue: payload.numericValue } : {}) });
  }
  await batch.commit();
  res.json({ ok: true, updated: matches.size });
});

/** Generate (or with { disable: true }, remove) the household's webhook secret. Shown once. */
export const rotateWebhookSecret = onCall({ region: REGION }, async (req) => {
  const data = (req.data ?? {}) as { propertyId?: unknown; disable?: unknown };
  await requireManager(req, data.propertyId);
  const ref = getFirestore().doc(`properties/${data.propertyId as string}`);
  if (data.disable === true) {
    await ref.update({ webhookSecretHash: '' });
    return { enabled: false };
  }
  const { secret, hash } = newWebhookSecret();
  await ref.update({ webhookSecretHash: hash });
  return { enabled: true, secret };
});

