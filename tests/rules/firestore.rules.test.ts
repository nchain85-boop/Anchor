// Firestore Security Rules tests. Run with `npm run test:rules` (starts the emulator).
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { buildJoiningMember, buildMember, buildNewProperty } from '../../src/lib/propertyFactory';
import { defaultPermissions } from '../../src/lib/permissions';
import type { ExpenseDoc, MemberRole, PropertyMode, UtilityDoc } from '../../src/types/schema';

const NOW = Date.UTC(2026, 11, 1, 12, 0);
const PID = 'prop1';
const OTHER_PID = 'prop2';
const CODE = 'ABCD2345';
const MODES: PropertyMode[] = ['couple', 'family', 'housemates'];

let env: RulesTestEnvironment;
let idCounter = 0;
const newId = () => `id${++idCounter}`;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-anchor',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => env.clearFirestore());

// ------------------------------------------------------------------ helpers
type Db = Firestore;
const asUser = (uid: string): Db => env.authenticatedContext(uid).firestore() as unknown as Db;
const asKiosk = (pid = PID, uid = `kiosk-${pid}`): Db =>
  env.authenticatedContext(uid, { isKiosk: true, propertyId: pid }).firestore() as unknown as Db;
const asAnon = (): Db => env.unauthenticatedContext().firestore() as unknown as Db;

function bundle(mode: PropertyMode, pid = PID, code = CODE, creator = 'owner') {
  return buildNewProperty({
    propertyId: pid,
    name: '42 Oak Avenue',
    mode,
    currency: 'GBP',
    timezone: 'Europe/London',
    creatorUid: creator,
    creatorDisplayName: 'Olive Owner',
    inviteCode: code,
    nowMs: NOW,
    newId,
  });
}

async function writeBundle(db: Db, b: ReturnType<typeof bundle>) {
  const pid = b.property.id;
  const batch = writeBatch(db);
  batch.set(doc(db, 'properties', pid), b.property);
  batch.set(doc(db, 'properties', pid, 'members', b.member.uid), b.member);
  batch.set(doc(db, 'inviteCodes', b.inviteCode.code), b.inviteCode);
  for (const c of b.chores) batch.set(doc(db, 'properties', pid, 'chores', c.id), c);
  for (const s of b.shoppingItems) batch.set(doc(db, 'properties', pid, 'shoppingItems', s.id), s);
  for (const n of b.notes) batch.set(doc(db, 'properties', pid, 'notes', n.id), n);
  await batch.commit();
}

const utility: UtilityDoc = {
  id: 'u1',
  name: 'Octopus Energy',
  category: 'electricity',
  billingCycle: 'monthly',
  nextDueDate: NOW,
  estimatedAmount: 82.5,
  autoPay: true,
  meterReadings: [],
};
const expense = (paidByUid = 'owner'): ExpenseDoc => ({
  id: 'e1',
  title: 'Big shop',
  amount: 60,
  category: 'groceries',
  paidByUid,
  splitType: 'equal',
  shares: { owner: 30, m: 30 },
  date: NOW,
  settled: false,
});

/**
 * Seed a property in `mode` with an admin `owner`, plus a `member`, a `guest`
 * and the given extra members — bypassing rules. Also seeds finance docs.
 */
async function seed(mode: PropertyMode, opts: { allowWallPresence?: boolean } = {}) {
  const b = bundle(mode);
  if (opts.allowWallPresence === false) b.property.kioskSettings.allowPresenceOverrideOnWall = false;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Db;
    await writeBundle(db, b);
    const add = (uid: string, role: MemberRole) =>
      setDoc(
        doc(db, 'properties', PID, 'members', uid),
        buildMember({ uid, displayName: uid, mode, role, avatarColor: '#3b82f6', nowMs: NOW }),
      );
    await add('m', 'member');
    await add('g', 'guest');
    await setDoc(doc(db, 'properties', PID, 'utilities', 'u1'), utility);
    await setDoc(doc(db, 'properties', PID, 'expenses', 'e1'), expense());
    await setDoc(doc(db, 'properties', PID, 'kioskSummary', 'nextBill'), {
      utilityName: 'Octopus Energy', category: 'electricity', nextDueDate: NOW, updatedAt: NOW,
    });
    await setDoc(doc(db, 'properties', PID, 'privateConfig', 'smartHome'), { homeAssistantUrl: 'http://ha', longLivedToken: 'secret' });
    await setDoc(doc(db, 'properties', PID, 'smartHome', 'light1'), {
      id: 'light1', name: 'Living Room', room: 'Living Room', kind: 'light', state: 'off', guestAccessible: true,
      externalRef: { provider: 'home_assistant', entityId: 'light.living_room' }, updatedAt: NOW,
    });
    await setDoc(doc(db, 'kioskPairings', '123456'), { code: '123456', propertyId: PID, createdByUid: 'owner', expiresAt: NOW });
    await setDoc(doc(db, 'properties', PID, 'kiosks', `kiosk-${PID}`), { uid: `kiosk-${PID}`, label: 'Wall tablet', pairedAt: NOW, pairedByUid: 'owner' });
  });
  return b;
}

const p = (db: Db, ...path: string[]) => doc(db, 'properties', PID, ...path);

// ------------------------------------------------------------------ creating a property
describe('creating a property', () => {
  it.each(MODES)('lets a signed-in user create a %s household with seed data in one batch', async (mode) => {
    await assertSucceeds(writeBundle(asUser('owner'), bundle(mode)));
  });

  it('rejects unauthenticated and kiosk creators', async () => {
    await assertFails(writeBundle(asAnon(), bundle('family')));
    await assertFails(writeBundle(asKiosk(), bundle('family')));
  });

  it('rejects creating a property on behalf of someone else', async () => {
    await assertFails(writeBundle(asUser('intruder'), bundle('family')));
  });

  it('rejects a founder without full admin permissions', async () => {
    const b = bundle('family');
    b.member.role = 'member';
    await assertFails(writeBundle(asUser('owner'), b));
  });

  it('rejects a property with a pre-set webhook secret or bad invite code', async () => {
    const b = bundle('family');
    b.property.webhookSecretHash = 'abc';
    await assertFails(writeBundle(asUser('owner'), b));
    const bad = bundle('family', PID, 'ABCD2345');
    bad.property.inviteCode = 'abcd0000';
    bad.inviteCode.code = 'abcd0000';
    await assertFails(writeBundle(asUser('owner'), bad));
  });

  it('rejects hijacking an invite code that already belongs to another property', async () => {
    await writeBundle(asUser('owner'), bundle('family'));
    await assertFails(writeBundle(asUser('other'), bundle('family', OTHER_PID, CODE, 'other')));
  });

  it('rejects overwriting an existing property', async () => {
    await writeBundle(asUser('owner'), bundle('family'));
    const db = asUser('owner');
    await assertFails(setDoc(doc(db, 'properties', PID), bundle('couple').property));
  });
});

// ------------------------------------------------------------------ invite codes & joining
describe('invite codes & joining', () => {
  it('lets any signed-in person resolve a code, but not list codes', async () => {
    await seed('family');
    await assertSucceeds(getDoc(doc(asUser('newbie'), 'inviteCodes', CODE)));
    await assertFails(getDocs(collection(asUser('newbie'), 'inviteCodes')));
    await assertFails(getDoc(doc(asAnon(), 'inviteCodes', CODE)));
  });

  it.each([
    ['couple', 'admin'],
    ['family', 'member'],
    ['housemates', 'member'],
  ] as const)('joins a %s household as %s with default permissions', async (mode, role) => {
    await seed(mode);
    const member = buildJoiningMember({ code: CODE, mode }, 'newbie', 'New Person', NOW);
    expect(member.role).toBe(role);
    const db = asUser('newbie');
    await assertSucceeds(setDoc(p(db, 'members', 'newbie'), member));
    await assertSucceeds(getDoc(p(db)));
  });

  it('rejects joining with a wrong or missing invite code', async () => {
    await seed('family');
    const db = asUser('newbie');
    const wrong = buildJoiningMember({ code: 'ZZZZ2345', mode: 'family' }, 'newbie', 'New', NOW);
    await assertFails(setDoc(p(db, 'members', 'newbie'), wrong));
    const { joinedViaInviteCode: _omit, ...missing } = buildJoiningMember({ code: CODE, mode: 'family' }, 'newbie', 'New', NOW);
    await assertFails(setDoc(p(db, 'members', 'newbie'), missing));
  });

  it('rejects joining with an elevated role or extra permissions', async () => {
    await seed('family');
    const db = asUser('newbie');
    const base = buildJoiningMember({ code: CODE, mode: 'family' }, 'newbie', 'New', NOW);
    await assertFails(setDoc(p(db, 'members', 'newbie'), { ...base, role: 'admin', permissions: defaultPermissions('family', 'admin') }));
    await assertFails(setDoc(p(db, 'members', 'newbie'), { ...base, permissions: { ...base.permissions, canViewFinances: true } }));
  });

  it('rejects creating a member doc for someone else', async () => {
    await seed('couple');
    const member = buildJoiningMember({ code: CODE, mode: 'couple' }, 'victim', 'Victim', NOW);
    await assertFails(setDoc(p(asUser('newbie'), 'members', 'victim'), member));
  });

  it('lets users find only their own memberships via collection group', async () => {
    await seed('family');
    const db = asUser('m');
    const mine = await assertSucceeds(getDocs(query(collectionGroup(db, 'members'), where('uid', '==', 'm'))));
    expect(mine.docs.map((d) => d.ref.parent.parent?.id)).toEqual([PID]);
    await assertFails(getDocs(query(collectionGroup(db, 'members'), where('uid', '==', 'owner'))));
    await assertFails(getDocs(collectionGroup(db, 'members')));
  });

  it('lets an admin rotate the invite code', async () => {
    await seed('family');
    const db = asUser('owner');
    const batch = writeBatch(db);
    batch.update(p(db), { inviteCode: 'WXYZ6789' });
    batch.set(doc(db, 'inviteCodes', 'WXYZ6789'), { code: 'WXYZ6789', propertyId: PID, propertyName: '42 Oak Avenue', mode: 'family', createdAt: NOW });
    batch.delete(doc(db, 'inviteCodes', CODE));
    await assertSucceeds(batch.commit());
  });

  it('prevents members from rotating the code or deleting invite docs', async () => {
    await seed('housemates');
    const db = asUser('m');
    await assertFails(updateDoc(p(db), { inviteCode: 'WXYZ6789' }));
    await assertFails(deleteDoc(doc(db, 'inviteCodes', CODE)));
  });
});

// ------------------------------------------------------------------ property doc
describe('property document', () => {
  it('is readable by members and its own kiosk only', async () => {
    await seed('family');
    await assertSucceeds(getDoc(p(asUser('g'))));
    await assertSucceeds(getDoc(p(asKiosk())));
    await assertFails(getDoc(p(asKiosk(OTHER_PID))));
    await assertFails(getDoc(p(asUser('stranger'))));
    await assertFails(getDocs(collection(asUser('owner'), 'properties')));
  });

  it('lets admins edit settings but not mode, ownership or the webhook hash', async () => {
    await seed('family');
    const db = asUser('owner');
    await assertSucceeds(updateDoc(p(db), { name: 'The Oaks', 'kioskSettings.maskFinancialAmounts': false }));
    await assertFails(updateDoc(p(db), { mode: 'couple' }));
    await assertFails(updateDoc(p(db), { createdBy: 'm' }));
    await assertFails(updateDoc(p(db), { webhookSecretHash: 'x' }));
    await assertFails(updateDoc(p(db), { 'kioskSettings.idleScreensaverSeconds': 1 }));
  });

  it('blocks non-admins and kiosks from editing settings', async () => {
    await seed('housemates');
    await assertFails(updateDoc(p(asUser('m')), { name: 'Mine now' }));
    await assertFails(updateDoc(p(asKiosk()), { name: 'Wall' }));
  });
});

// ------------------------------------------------------------------ finances
describe('finances: expenses & utilities', () => {
  it('blocks family members, guests and kiosks from expenses; allows admins', async () => {
    await seed('family');
    await assertSucceeds(getDoc(p(asUser('owner'), 'expenses', 'e1')));
    await assertFails(getDoc(p(asUser('m'), 'expenses', 'e1')));
    await assertFails(getDocs(collection(asUser('m'), 'properties', PID, 'expenses')));
    await assertFails(getDoc(p(asUser('g'), 'expenses', 'e1')));
    await assertFails(getDoc(p(asKiosk(), 'expenses', 'e1')));
    await assertFails(setDoc(p(asUser('m'), 'expenses', 'e2'), { ...expense('m'), id: 'e2' }));
  });

  it('lets housemates members read and log expenses', async () => {
    await seed('housemates');
    const db = asUser('m');
    await assertSucceeds(getDocs(collection(db, 'properties', PID, 'expenses')));
    await assertSucceeds(setDoc(p(db, 'expenses', 'e2'), { ...expense('m'), id: 'e2' }));
  });

  it('lets couple members read expenses', async () => {
    await seed('couple');
    await assertSucceeds(getDoc(p(asUser('m'), 'expenses', 'e1')));
  });

  it('blocks guests and kiosks from expenses in every mode', async () => {
    for (const mode of MODES) {
      await env.clearFirestore();
      await seed(mode);
      await assertFails(getDoc(p(asUser('g'), 'expenses', 'e1')));
      await assertFails(getDoc(p(asKiosk(), 'expenses', 'e1')));
      await assertFails(getDoc(p(asKiosk(), 'utilities', 'u1')));
    }
  });

  it('rejects expenses paid by a non-member or with a bad amount', async () => {
    await seed('housemates');
    const db = asUser('m');
    await assertFails(setDoc(p(db, 'expenses', 'e2'), { ...expense('stranger'), id: 'e2' }));
    await assertFails(setDoc(p(db, 'expenses', 'e3'), { ...expense('m'), id: 'e3', amount: -5 }));
  });

  it('respects admin overrides of finance flags', async () => {
    await seed('family');
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Db, 'properties', PID, 'members', 'm'), { 'permissions.canViewFinances': true });
    });
    const db = asUser('m');
    await assertSucceeds(getDoc(p(db, 'expenses', 'e1')));
    await assertFails(setDoc(p(db, 'expenses', 'e2'), { ...expense('m'), id: 'e2' })); // view without edit
  });

  it('gates utilities the same way', async () => {
    await seed('family');
    await assertFails(getDoc(p(asUser('m'), 'utilities', 'u1')));
    await assertSucceeds(updateDoc(p(asUser('owner'), 'utilities', 'u1'), { estimatedAmount: 90 }));
    await env.clearFirestore();
    await seed('housemates');
    await assertSucceeds(getDoc(p(asUser('m'), 'utilities', 'u1')));
    await assertSucceeds(updateDoc(p(asUser('m'), 'utilities', 'u1'), {
      meterReadings: [{ id: 'r1', readingValue: 1234, unit: 'kWh', recordedAt: NOW, recordedByUid: 'm' }],
    }));
  });

  it('lets the kiosk read only the server-made next-bill summary', async () => {
    await seed('family');
    await assertSucceeds(getDoc(p(asKiosk(), 'kioskSummary', 'nextBill')));
    await assertFails(getDoc(p(asUser('m'), 'kioskSummary', 'nextBill')));
    await assertFails(setDoc(p(asUser('owner'), 'kioskSummary', 'nextBill'), { utilityName: 'x' }));
  });
});

// ------------------------------------------------------------------ members & presence
describe('members & presence', () => {
  const manual = (status: string) => ({ status, source: 'manual', updatedAt: NOW, expiresAt: NOW + 1 });

  it('lets members set their own manual presence and profile', async () => {
    await seed('family');
    const db = asUser('m');
    await assertSucceeds(updateDoc(p(db, 'members', 'm'), { presence: manual('away'), nickname: 'Em' }));
  });

  it('lets members map their Wi-Fi device even while presence is automated', async () => {
    await seed('family');
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Db, 'properties', PID, 'members', 'm'), {
        presence: { status: 'home', source: 'wifi_webhook', updatedAt: NOW, expiresAt: NOW + 1 },
      });
    });
    const db = asUser('m');
    await assertSucceeds(updateDoc(p(db, 'members', 'm'), { 'presence.deviceIdentifier': 'aa:bb:cc:dd:ee:ff' }));
    await assertFails(updateDoc(p(db, 'members', 'm'), { 'presence.status': 'away' })); // still can't fake automated status
  });

  it('blocks spoofing automated presence sources from clients', async () => {
    await seed('family');
    await assertFails(updateDoc(p(asUser('m'), 'members', 'm'), { presence: { ...manual('home'), source: 'wifi_webhook' } }));
  });

  it('blocks members from changing their own role or permissions, or other members', async () => {
    await seed('family');
    const db = asUser('m');
    await assertFails(updateDoc(p(db, 'members', 'm'), { role: 'admin' }));
    await assertFails(updateDoc(p(db, 'members', 'm'), { 'permissions.canViewFinances': true }));
    await assertFails(updateDoc(p(db, 'members', 'g'), { presence: manual('away') }));
  });

  it('lets admins change other members but not their own role', async () => {
    await seed('family');
    const db = asUser('owner');
    await assertSucceeds(updateDoc(p(db, 'members', 'm'), { role: 'admin', permissions: defaultPermissions('family', 'admin') }));
    await assertSucceeds(updateDoc(p(db, 'members', 'g'), { 'permissions.canControlSmartHome': false }));
    await assertFails(updateDoc(p(db, 'members', 'owner'), { role: 'member' }));
  });

  it('lets admins remove members and anyone leave', async () => {
    await seed('housemates');
    await assertFails(deleteDoc(p(asUser('m'), 'members', 'g')));
    await assertSucceeds(deleteDoc(p(asUser('g'), 'members', 'g')));
    await assertSucceeds(deleteDoc(p(asUser('owner'), 'members', 'm')));
  });

  it('lets the kiosk toggle presence only when allowed by settings', async () => {
    await seed('family');
    await assertSucceeds(updateDoc(p(asKiosk(), 'members', 'm'), { presence: manual('away') }));
    await assertFails(updateDoc(p(asKiosk(), 'members', 'm'), { displayName: 'Hacked' }));
    await assertFails(updateDoc(p(asKiosk(OTHER_PID), 'members', 'm'), { presence: manual('away') }));
    await env.clearFirestore();
    await seed('family', { allowWallPresence: false });
    await assertFails(updateDoc(p(asKiosk(), 'members', 'm'), { presence: manual('away') }));
  });
});

// ------------------------------------------------------------------ chores
describe('chores', () => {
  const choreId = async (b: Awaited<ReturnType<typeof seed>>) => b.chores[0]!.id;
  const completion = (uid: string) => ({ lastCompletedByUid: uid, lastCompletedAt: NOW, dueAt: NOW + 7 * 86_400_000 });

  it('family members complete but cannot create chores', async () => {
    const b = await seed('family');
    const db = asUser('m');
    await assertSucceeds(updateDoc(p(db, 'chores', await choreId(b)), completion('m')));
    await assertFails(updateDoc(p(db, 'chores', await choreId(b)), { title: 'Renamed' }));
    await assertFails(setDoc(p(db, 'chores', 'new'), { ...b.chores[0]!, id: 'new' }));
  });

  it('housemates members can create and edit chore rules', async () => {
    const b = await seed('housemates');
    const db = asUser('m');
    await assertSucceeds(setDoc(p(db, 'chores', 'new'), { ...b.chores[0]!, id: 'new', title: 'Water plants' }));
    await assertSucceeds(updateDoc(p(db, 'chores', 'new'), { title: 'Water the plants' }));
  });

  it('members cannot record completions as someone else', async () => {
    const b = await seed('family');
    await assertFails(updateDoc(p(asUser('m'), 'chores', await choreId(b)), completion('owner')));
  });

  it('guests can only claim and complete claimable chores', async () => {
    const b = await seed('family'); // family seeds 'fixed' chores
    const db = asUser('g');
    await assertFails(updateDoc(p(db, 'chores', await choreId(b)), completion('g')));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Db, 'properties', PID, 'chores', 'claim'), {
        ...b.chores[0]!, id: 'claim', assignmentMode: 'claimable', currentAssigneeUid: null,
      });
    });
    await assertSucceeds(updateDoc(p(db, 'chores', 'claim'), { currentAssigneeUid: 'g' }));
    await assertSucceeds(updateDoc(p(db, 'chores', 'claim'), { ...completion('g'), currentAssigneeUid: null }));
  });

  it('the kiosk can mark chores done on behalf of a real member only', async () => {
    const b = await seed('housemates');
    await assertSucceeds(updateDoc(p(asKiosk(), 'chores', await choreId(b)), completion('m')));
    await assertFails(updateDoc(p(asKiosk(), 'chores', await choreId(b)), completion('stranger')));
    await assertFails(setDoc(p(asKiosk(), 'chores', 'new'), { ...b.chores[0]!, id: 'new' }));
  });
});

// ------------------------------------------------------------------ shopping
describe('shopping', () => {
  const item = (uid: string) => ({
    id: 'i1', name: 'Oat milk', quantity: '1L', category: 'dairy_fridge', isPurchased: false, isStaple: false, addedByUid: uid, addedAt: NOW,
  });

  it('members and their kiosk can add and tick off items', async () => {
    await seed('family');
    await assertSucceeds(setDoc(p(asUser('m'), 'shoppingItems', 'i1'), item('m')));
    const kiosk = asKiosk();
    await assertSucceeds(setDoc(p(kiosk, 'shoppingItems', 'i2'), { ...item('kiosk-prop1'), id: 'i2' }));
    await assertSucceeds(updateDoc(p(kiosk, 'shoppingItems', 'i1'), { isPurchased: true, purchasedByUid: 'kiosk-prop1', purchasedAt: NOW }));
  });

  it('guests can tick off but not rename or delete', async () => {
    await seed('family');
    await setDoc(p(asUser('m'), 'shoppingItems', 'i1'), item('m'));
    const db = asUser('g');
    await assertSucceeds(updateDoc(p(db, 'shoppingItems', 'i1'), { isPurchased: true, purchasedByUid: 'g', purchasedAt: NOW }));
    await assertFails(updateDoc(p(db, 'shoppingItems', 'i1'), { name: 'Beer' }));
    await assertFails(deleteDoc(p(db, 'shoppingItems', 'i1')));
  });

  it('outsiders and other kiosks are locked out', async () => {
    await seed('family');
    await assertFails(getDocs(collection(asUser('stranger'), 'properties', PID, 'shoppingItems')));
    await assertFails(getDocs(collection(asKiosk(OTHER_PID), 'properties', PID, 'shoppingItems')));
    await assertFails(setDoc(p(asUser('stranger'), 'shoppingItems', 'i1'), item('stranger')));
  });

  it('rejects malformed items and spoofed authors', async () => {
    await seed('family');
    const db = asUser('m');
    await assertFails(setDoc(p(db, 'shoppingItems', 'i1'), { ...item('m'), category: 'snacks' }));
    await assertFails(setDoc(p(db, 'shoppingItems', 'i1'), { ...item('owner') }));
    await assertFails(setDoc(p(db, 'shoppingItems', 'i1'), { ...item('m'), extra: true }));
  });
});

// ------------------------------------------------------------------ notes
describe('notes', () => {
  const note = (uid: string, type = 'announcement') => ({
    id: 'n1', type, title: 'Dog fed', body: '08:15', isPinnedToKiosk: true, updatedByUid: uid, updatedAt: NOW,
  });

  it('guests read but cannot post', async () => {
    await seed('family');
    await assertSucceeds(getDocs(collection(asUser('g'), 'properties', PID, 'notes')));
    await assertFails(setDoc(p(asUser('g'), 'notes', 'n1'), note('g')));
  });

  it('the kiosk can quick-log pet notes only', async () => {
    await seed('family');
    const kiosk = asKiosk();
    await assertSucceeds(setDoc(p(kiosk, 'notes', 'n1'), note('kiosk-prop1', 'pet_log')));
    await assertSucceeds(updateDoc(p(kiosk, 'notes', 'n1'), { body: '18:00', updatedByUid: 'kiosk-prop1', updatedAt: NOW + 1 }));
    await assertFails(updateDoc(p(kiosk, 'notes', 'n1'), { title: 'Cat fed', updatedByUid: 'kiosk-prop1', updatedAt: NOW + 2 }));
    await assertFails(setDoc(p(kiosk, 'notes', 'n2'), { ...note('kiosk-prop1'), id: 'n2' }));
  });

  it('members post notes under their own uid', async () => {
    await seed('family');
    await assertSucceeds(setDoc(p(asUser('m'), 'notes', 'n1'), note('m')));
    await assertFails(setDoc(p(asUser('m'), 'notes', 'n2'), { ...note('owner'), id: 'n2' }));
  });
});

// ------------------------------------------------------------------ wall tablet pairing records
describe('wall tablet pairing records', () => {
  it('an unpaired tablet loses access immediately, even with valid claims', async () => {
    await seed('family');
    await assertSucceeds(getDoc(p(asKiosk(), 'notes', 'whatever')));
    await assertSucceeds(deleteDoc(p(asUser('owner'), 'kiosks', 'kiosk-prop1')));
    await assertFails(getDoc(p(asKiosk())));
    await assertFails(getDocs(collection(asKiosk(), 'properties', PID, 'shoppingItems')));
  });

  it('a kiosk token without a pairing record is rejected', async () => {
    await seed('family');
    await assertFails(getDoc(p(asKiosk(PID, 'kiosk-forged'))));
  });

  it('admins list and unpair tablets; others cannot, and nobody can create records', async () => {
    await seed('housemates');
    await assertSucceeds(getDocs(collection(asUser('owner'), 'properties', PID, 'kiosks')));
    await assertFails(getDocs(collection(asUser('m'), 'properties', PID, 'kiosks')));
    await assertFails(deleteDoc(p(asUser('m'), 'kiosks', 'kiosk-prop1')));
    await assertFails(getDocs(collection(asKiosk(), 'properties', PID, 'kiosks')));
    await assertSucceeds(getDoc(p(asKiosk(), 'kiosks', 'kiosk-prop1'))); // its own record only
    await assertFails(getDoc(p(asKiosk(PID, 'kiosk-forged'), 'kiosks', 'kiosk-prop1')));
    await assertFails(setDoc(p(asUser('owner'), 'kiosks', 'new'), { uid: 'new' }));
  });

  it('throttle records are server-only', async () => {
    await assertFails(getDoc(doc(asUser('owner'), 'kioskPairingThrottle', 'x')));
  });
});

// ------------------------------------------------------------------ smart home & server-only data
describe('smart home & server-only data', () => {
  it('everyone in the household reads entities; only admins configure them', async () => {
    await seed('housemates');
    await assertSucceeds(getDoc(p(asUser('g'), 'smartHome', 'light1')));
    await assertSucceeds(getDoc(p(asKiosk(), 'smartHome', 'light1')));
    await assertFails(updateDoc(p(asUser('m'), 'smartHome', 'light1'), { name: 'Lamp' }));
    await assertSucceeds(updateDoc(p(asUser('owner'), 'smartHome', 'light1'), { name: 'Lamp' }));
  });

  it('nobody can read bridge secrets or pairing codes from a client', async () => {
    await seed('couple');
    await assertFails(getDoc(p(asUser('owner'), 'privateConfig', 'smartHome')));
    await assertFails(getDoc(p(asKiosk(), 'privateConfig', 'smartHome')));
    await assertFails(getDoc(doc(asUser('owner'), 'kioskPairings', '123456')));
    await assertFails(setDoc(doc(asUser('owner'), 'kioskPairings', '654321'), { code: '654321', propertyId: PID }));
  });
});
