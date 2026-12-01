// Every 15 minutes: expire stale presence, roll over missed recurring chores, and clean
// up expired pairing codes and throttle records.
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { REGION } from './config';
import { THROTTLE_WINDOW_MS } from './pure';
import { applyPresenceUpdate } from './shared/lib/presenceEngine';
import { rolloverChore } from './shared/lib/choreEngine';
import type { ChoreDoc, MemberDoc } from './shared/types/schema';
import { DAY_MS } from './shared/lib/time';

const BATCH_LIMIT = 400;

export interface MaintenanceReport {
  presenceExpired: number;
  choresRolledOver: number;
  pairingsDeleted: number;
  throttlesDeleted: number;
}

export async function runMaintenance(db: Firestore, nowMs: number): Promise<MaintenanceReport> {
  const report: MaintenanceReport = { presenceExpired: 0, choresRolledOver: 0, pairingsDeleted: 0, throttlesDeleted: 0 };

  // 1. Presence past its expiry → 'unknown' (the UI already shows it as unknown; this keeps data honest).
  const stale = await db.collectionGroup('members').where('presence.expiresAt', '<', nowMs).limit(BATCH_LIMIT).get();
  let batch = db.batch();
  for (const d of stale.docs) {
    const m = d.data() as MemberDoc;
    if (m.presence.status === 'unknown') continue;
    // Precondition: skip if the doc changed since we read it (e.g. a fresh manual update).
    batch.update(d.ref, { presence: applyPresenceUpdate(m.presence, { status: 'unknown', source: 'system_expiry' }, nowMs) }, { lastUpdateTime: d.updateTime });
    report.presenceExpired++;
  }
  if (report.presenceExpired) await batch.commit().catch((e) => console.warn('presence expiry batch skipped', e));

  // 2. Recurring chores at least a day overdue: collapse missed cycles (never marks them done).
  const overdue = await db.collectionGroup('chores').where('dueAt', '<', nowMs - DAY_MS).limit(BATCH_LIMIT).get();
  const tzCache = new Map<string, string>();
  batch = db.batch();
  for (const d of overdue.docs) {
    const pid = d.ref.parent.parent!.id;
    if (!tzCache.has(pid)) tzCache.set(pid, ((await db.doc(`properties/${pid}`).get()).get('timezone') as string | undefined) ?? 'UTC');
    const rolled = rolloverChore(d.data() as ChoreDoc, nowMs, tzCache.get(pid));
    if (rolled) {
      batch.update(d.ref, { dueAt: rolled.dueAt }, { lastUpdateTime: d.updateTime });
      report.choresRolledOver++;
    }
  }
  if (report.choresRolledOver) await batch.commit().catch((e) => console.warn('chore rollover batch skipped', e));

  // 3. Housekeeping.
  const pairings = await db.collection('kioskPairings').where('expiresAt', '<', nowMs).limit(BATCH_LIMIT).get();
  const throttles = await db.collection('kioskPairingThrottle').where('windowStart', '<', nowMs - THROTTLE_WINDOW_MS).limit(BATCH_LIMIT).get();
  batch = db.batch();
  pairings.docs.forEach((d) => batch.delete(d.ref));
  throttles.docs.forEach((d) => batch.delete(d.ref));
  report.pairingsDeleted = pairings.size;
  report.throttlesDeleted = throttles.size;
  if (pairings.size + throttles.size) await batch.commit();

  return report;
}

export const scheduledMaintenance = onSchedule({ schedule: 'every 15 minutes', region: REGION, timeZone: 'Etc/UTC' }, async () => {
  const report = await runMaintenance(getFirestore(), Date.now());
  console.log('maintenance', report);
});
