// Builds the documents written when a household is created or joined. Pure:
// ids, randomness and time are injected so the output is deterministic in tests
// and identical to what the security-rules tests validate.
import type {
  ChoreDoc,
  InviteCodeDoc,
  MemberDoc,
  MemberRole,
  NoteDoc,
  PropertyDoc,
  PropertyMode,
  ShoppingItemDoc,
} from '../types/schema';
import { defaultAssignmentMode, defaultKioskSettings, defaultPermissions, defaultRoleForJoiner } from './permissions';
import { addCalendarDays, fromWallClock, toWallClock } from './time';

/** Unambiguous alphabet: no 0/O, 1/I/L. 31^8 ≈ 8.5e11 combinations. */
export const INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const INVITE_CODE_LENGTH = 8;

export const AVATAR_COLORS = ['#f59e0b', '#10b981', '#3b82f6', '#ec4899', '#8b5cf6', '#ef4444', '#14b8a6', '#f97316'];

export const DEFAULT_STAPLES: Array<Pick<ShoppingItemDoc, 'name' | 'quantity' | 'category'>> = [
  { name: 'Milk', quantity: '2L', category: 'dairy_fridge' },
  { name: 'Bread', quantity: '1 loaf', category: 'bakery' },
  { name: 'Eggs', quantity: '12', category: 'dairy_fridge' },
  { name: 'Coffee', quantity: '1 bag', category: 'pantry' },
  { name: 'Bin Bags', quantity: '1 roll', category: 'household' },
];

/** `randomInt(n)` must return a uniform integer in [0, n). */
export type RandomInt = (n: number) => number;

export function cryptoRandomInt(n: number): number {
  // Rejection sampling avoids modulo bias.
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % n;
  }
}

export function generateInviteCode(randomInt: RandomInt = cryptoRandomInt): string {
  let code = '';
  for (let i = 0; i < INVITE_CODE_LENGTH; i++) code += INVITE_CODE_ALPHABET[randomInt(INVITE_CODE_ALPHABET.length)];
  return code;
}

/** Uppercases and strips spaces/dashes so "abcd-2345" and "ABCD 2345" both work. */
export function normalizeInviteCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

export function isValidInviteCode(code: string): boolean {
  return code.length === INVITE_CODE_LENGTH && [...code].every((c) => INVITE_CODE_ALPHABET.includes(c));
}

/** Stable colour per uid (joiners can't read other members yet, so this can't avoid clashes). */
export function avatarColorForUid(uid: string): string {
  let hash = 0;
  for (const ch of uid) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

export interface NewMemberInput {
  uid: string;
  displayName: string;
  mode: PropertyMode;
  role: MemberRole;
  avatarColor: string;
  nowMs: number;
  joinedViaInviteCode?: string;
}

export function buildMember(input: NewMemberInput): MemberDoc {
  const displayName = input.displayName.trim() || 'Household member';
  const member: MemberDoc = {
    uid: input.uid,
    displayName,
    nickname: displayName.split(/\s+/)[0]!.slice(0, 12),
    avatarColor: input.avatarColor,
    role: input.role,
    permissions: defaultPermissions(input.mode, input.role),
    presence: { status: 'home', source: 'manual', updatedAt: input.nowMs, expiresAt: null },
    joinedAt: input.nowMs,
  };
  if (input.joinedViaInviteCode !== undefined) member.joinedViaInviteCode = input.joinedViaInviteCode;
  return member;
}

/** Member doc for someone joining an existing property with its invite code. */
export function buildJoiningMember(
  invite: Pick<InviteCodeDoc, 'code' | 'mode'>,
  uid: string,
  displayName: string,
  nowMs: number,
): MemberDoc {
  return buildMember({
    uid,
    displayName,
    mode: invite.mode,
    role: defaultRoleForJoiner(invite.mode),
    avatarColor: avatarColorForUid(uid),
    nowMs,
    joinedViaInviteCode: invite.code,
  });
}

export interface NewPropertyInput {
  propertyId: string;
  name: string;
  mode: PropertyMode;
  currency: string;
  timezone: string;
  creatorUid: string;
  creatorDisplayName: string;
  inviteCode: string;
  nowMs: number;
  /** Generates ids for seeded subcollection docs. */
  newId: () => string;
}

export interface NewPropertyBundle {
  property: PropertyDoc;
  member: MemberDoc;
  inviteCode: InviteCodeDoc;
  chores: ChoreDoc[];
  shoppingItems: ShoppingItemDoc[];
  notes: NoteDoc[];
}

/** Today at `hour`:00 local time in `timeZone`, or tomorrow if that has passed. */
function nextLocalHour(nowMs: number, hour: number, timeZone: string): number {
  const today = fromWallClock({ ...toWallClock(nowMs, timeZone), hour, minute: 0, second: 0, millisecond: 0 }, timeZone);
  return today > nowMs ? today : addCalendarDays(today, 1, timeZone);
}

export function buildNewProperty(input: NewPropertyInput): NewPropertyBundle {
  const { propertyId, mode, creatorUid, nowMs, timezone } = input;
  const name = input.name.trim();
  if (!name) throw new Error('Property name is required');
  if (!isValidInviteCode(input.inviteCode)) throw new Error('Invalid invite code');

  const property: PropertyDoc = {
    id: propertyId,
    name,
    mode,
    currency: input.currency,
    timezone,
    inviteCode: input.inviteCode,
    webhookSecretHash: '',
    kioskSettings: defaultKioskSettings(mode),
    createdAt: nowMs,
    createdBy: creatorUid,
  };

  const member = buildMember({
    uid: creatorUid,
    displayName: input.creatorDisplayName,
    mode,
    role: 'admin',
    avatarColor: AVATAR_COLORS[0]!,
    nowMs,
  });

  const assignmentMode = defaultAssignmentMode(mode);
  const evening = nextLocalHour(nowMs, 19, timezone);
  const morning = nextLocalHour(nowMs, 9, timezone);
  const seedChores: Array<Pick<ChoreDoc, 'title' | 'room' | 'recurrence' | 'dueAt'> & { points: number }> = [
    { title: 'Take out the bins', room: 'Kitchen', recurrence: 'weekly', dueAt: evening, points: 2 },
    { title: 'Clean the bathroom', room: 'Bathroom', recurrence: 'weekly', dueAt: addCalendarDays(morning, 2, timezone), points: 3 },
    { title: 'Run the dishwasher', room: 'Kitchen', recurrence: 'daily', dueAt: evening, points: 1 },
    { title: 'Hoover living room', room: 'General', recurrence: 'biweekly', dueAt: addCalendarDays(morning, 4, timezone), points: 2 },
  ];
  const chores: ChoreDoc[] = seedChores.map((c) => ({
    id: input.newId(),
    ...c,
    assignmentMode,
    assigneeOrder: [creatorUid],
    currentAssigneeUid: assignmentMode === 'claimable' ? null : creatorUid,
    isArchived: false,
  }));

  // Staples start as "purchased" so they sit in the quick re-add bar rather than on the active list.
  const shoppingItems: ShoppingItemDoc[] = DEFAULT_STAPLES.map((s) => ({
    id: input.newId(),
    ...s,
    isPurchased: true,
    isStaple: true,
    addedByUid: creatorUid,
    addedAt: nowMs,
  }));

  const notes: NoteDoc[] = [
    {
      id: input.newId(),
      type: 'announcement',
      title: `Welcome to ${name}`,
      // Never put the invite code in a note: pinned notes show on the wall tablet, where
      // any visitor could read it (and in couple mode, joiners become admins).
      body: 'Invite everyone from Settings on your phone. Pin notes like this one to show them on the wall tablet.',
      isPinnedToKiosk: true,
      updatedByUid: creatorUid,
      updatedAt: nowMs,
    },
  ];

  return {
    property,
    member,
    inviteCode: { code: input.inviteCode, propertyId, propertyName: name, mode, createdAt: nowMs },
    chores,
    shoppingItems,
    notes,
  };
}
