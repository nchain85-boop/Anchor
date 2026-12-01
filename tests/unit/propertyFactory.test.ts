import { describe, expect, it } from 'vitest';
import {
  AVATAR_COLORS,
  DEFAULT_STAPLES,
  INVITE_CODE_ALPHABET,
  avatarColorForUid,
  buildJoiningMember,
  buildMember,
  buildNewProperty,
  cryptoRandomInt,
  generateInviteCode,
  isValidInviteCode,
  normalizeInviteCode,
  type NewPropertyInput,
} from '../../src/lib/propertyFactory';
import { defaultPermissions } from '../../src/lib/permissions';
import { toWallClock } from '../../src/lib/time';

const NOW = Date.UTC(2026, 11, 1, 12, 0); // 12:00 London

function input(p: Partial<NewPropertyInput> = {}): NewPropertyInput {
  let n = 0;
  return {
    propertyId: 'p1',
    name: '  42 Oak Avenue ',
    mode: 'housemates',
    currency: 'GBP',
    timezone: 'Europe/London',
    creatorUid: 'owner',
    creatorDisplayName: 'Olive Owner',
    inviteCode: 'ABCD2345',
    nowMs: NOW,
    newId: () => `id${++n}`,
    ...p,
  };
}

describe('invite codes', () => {
  it('generates 8-char codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateInviteCode();
      expect(isValidInviteCode(code)).toBe(true);
    }
    expect(INVITE_CODE_ALPHABET).not.toMatch(/[01ILO]/);
  });

  it('uses the injected random source', () => {
    expect(generateInviteCode(() => 0)).toBe('22222222');
    expect(generateInviteCode((n) => n - 1)).toBe('ZZZZZZZZ');
  });

  it('cryptoRandomInt stays in range', () => {
    for (let i = 0; i < 500; i++) {
      const v = cryptoRandomInt(31);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(31);
    }
  });

  it('cryptoRandomInt rejects biased samples', () => {
    // n = 3·2^30 → limit = n, so roughly 1 in 4 raw values is rejected and resampled.
    const n = 3 * 2 ** 30;
    for (let i = 0; i < 50; i++) expect(cryptoRandomInt(n)).toBeLessThan(n);
  });

  it('normalises and validates user input', () => {
    expect(normalizeInviteCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(isValidInviteCode('ABCD2345')).toBe(true);
    expect(isValidInviteCode('ABCD234')).toBe(false);
    expect(isValidInviteCode('ABCD0345')).toBe(false); // 0 is excluded
    expect(isValidInviteCode('ABCDO345')).toBe(false); // O is excluded
  });
});

describe('members', () => {
  it('builds a member with mode defaults and a short nickname', () => {
    const m = buildMember({ uid: 'u', displayName: ' Alexandria Longname ', mode: 'family', role: 'member', avatarColor: '#3b82f6', nowMs: NOW });
    expect(m).toEqual({
      uid: 'u',
      displayName: 'Alexandria Longname',
      nickname: 'Alexandria',
      avatarColor: '#3b82f6',
      role: 'member',
      permissions: defaultPermissions('family', 'member'),
      presence: { status: 'home', source: 'manual', updatedAt: NOW, expiresAt: null },
      joinedAt: NOW,
    });
  });

  it('falls back to a default display name', () => {
    expect(buildMember({ uid: 'u', displayName: '  ', mode: 'couple', role: 'admin', avatarColor: '#3b82f6', nowMs: NOW }).displayName).toBe(
      'Household member',
    );
  });

  it('joiners get the mode default role and record the invite code', () => {
    expect(buildJoiningMember({ code: 'ABCD2345', mode: 'couple' }, 'u', 'Sam', NOW)).toMatchObject({ role: 'admin', joinedViaInviteCode: 'ABCD2345' });
    expect(buildJoiningMember({ code: 'ABCD2345', mode: 'family' }, 'u', 'Sam', NOW).role).toBe('member');
    expect(buildJoiningMember({ code: 'ABCD2345', mode: 'housemates' }, 'u', 'Sam', NOW).permissions.canViewFinances).toBe(true);
  });

  it('assigns stable palette colours per uid', () => {
    expect(avatarColorForUid('abc')).toBe(avatarColorForUid('abc'));
    expect(AVATAR_COLORS).toContain(avatarColorForUid('xyz'));
    const spread = new Set(Array.from({ length: 50 }, (_, i) => avatarColorForUid(`user-${i}`)));
    expect(spread.size).toBeGreaterThan(4);
  });
});

describe('buildNewProperty', () => {
  it('creates the property, admin founder and invite lookup', () => {
    const b = buildNewProperty(input());
    expect(b.property).toMatchObject({
      id: 'p1',
      name: '42 Oak Avenue',
      mode: 'housemates',
      inviteCode: 'ABCD2345',
      webhookSecretHash: '',
      createdBy: 'owner',
      createdAt: NOW,
    });
    expect(b.property.kioskSettings.maskFinancialAmounts).toBe(true);
    expect(b.member).toMatchObject({ uid: 'owner', role: 'admin', avatarColor: AVATAR_COLORS[0] });
    expect(b.member).not.toHaveProperty('joinedViaInviteCode');
    expect(b.inviteCode).toEqual({ code: 'ABCD2345', propertyId: 'p1', propertyName: '42 Oak Avenue', mode: 'housemates', createdAt: NOW });
  });

  it('seeds chores using the mode assignment default', () => {
    const rotate = buildNewProperty(input({ mode: 'housemates' })).chores;
    expect(rotate).toHaveLength(4);
    expect(rotate.every((c) => c.assignmentMode === 'rotate' && c.currentAssigneeUid === 'owner')).toBe(true);
    const claim = buildNewProperty(input({ mode: 'couple' })).chores;
    expect(claim.every((c) => c.assignmentMode === 'claimable' && c.currentAssigneeUid === null)).toBe(true);
    expect(buildNewProperty(input({ mode: 'family' })).chores[0]!.assignmentMode).toBe('fixed');
  });

  it('schedules seed chores in the future at local times', () => {
    const { chores } = buildNewProperty(input());
    expect(chores.every((c) => c.dueAt > NOW)).toBe(true);
    const bins = chores[0]!;
    expect(toWallClock(bins.dueAt, 'Europe/London')).toMatchObject({ day: 1, hour: 19 }); // tonight
    // After 19:00 the evening chore moves to tomorrow.
    const late = buildNewProperty(input({ nowMs: Date.UTC(2026, 11, 1, 20, 0) })).chores[0]!;
    expect(toWallClock(late.dueAt, 'Europe/London')).toMatchObject({ day: 2, hour: 19 });
  });

  it('seeds staples as purchased quick re-add items and a pinned welcome note', () => {
    const b = buildNewProperty(input());
    expect(b.shoppingItems.map((s) => s.name)).toEqual(DEFAULT_STAPLES.map((s) => s.name));
    expect(b.shoppingItems.every((s) => s.isStaple && s.isPurchased && s.addedByUid === 'owner')).toBe(true);
    expect(b.notes).toHaveLength(1);
    expect(b.notes[0]).toMatchObject({ type: 'announcement', isPinnedToKiosk: true, title: 'Welcome to 42 Oak Avenue' });
    expect(b.notes[0]!.body).not.toContain('ABCD2345'); // pinned notes are visible on the wall
  });

  it('gives every seeded doc a unique id', () => {
    const b = buildNewProperty(input());
    const ids = [...b.chores, ...b.shoppingItems, ...b.notes].map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('validates name and invite code', () => {
    expect(() => buildNewProperty(input({ name: '   ' }))).toThrow('name');
    expect(() => buildNewProperty(input({ inviteCode: 'bad' }))).toThrow('invite');
  });
});
