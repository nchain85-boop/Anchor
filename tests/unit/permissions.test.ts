import { describe, expect, it } from 'vitest';
import type { MemberPermissions, MemberRole, PropertyMode } from '../../src/types/schema';
import {
  canCompleteChore,
  canControlEntity,
  canPostNote,
  canSetPresenceFor,
  defaultAssignmentMode,
  defaultKioskSettings,
  defaultPermissions,
  defaultRoleForJoiner,
  defaultSplitType,
  memberPrincipal,
  resolveCapabilities,
  type Principal,
} from '../../src/lib/permissions';

const MODES: PropertyMode[] = ['couple', 'family', 'housemates'];

function member(mode: PropertyMode, role: MemberRole, overrides: Partial<MemberPermissions> = {}): Principal {
  return memberPrincipal({ uid: `${role}-uid`, role, permissions: { ...defaultPermissions(mode, role), ...overrides } });
}

function kiosk(mode: PropertyMode, overrides: Partial<ReturnType<typeof defaultKioskSettings>> = {}): Principal {
  return { kind: 'kiosk', kioskSettings: { ...defaultKioskSettings(mode), ...overrides } };
}

describe('mode defaults', () => {
  it('assigns joiner roles per mode', () => {
    expect(defaultRoleForJoiner('couple')).toBe('admin');
    expect(defaultRoleForJoiner('family')).toBe('member');
    expect(defaultRoleForJoiner('housemates')).toBe('member');
  });

  it('gives admins every flag in every mode', () => {
    for (const mode of MODES) {
      expect(Object.values(defaultPermissions(mode, 'admin')).every(Boolean)).toBe(true);
    }
  });

  it('isolates family members from finances', () => {
    const p = defaultPermissions('family', 'member');
    expect(p.canViewFinances).toBe(false);
    expect(p.canEditFinances).toBe(false);
    expect(p.canManageChores).toBe(false);
    expect(p.canControlSmartHome).toBe(true);
  });

  it('lets housemates see and log finances', () => {
    const p = defaultPermissions('housemates', 'member');
    expect(p).toMatchObject({ canViewFinances: true, canEditFinances: true, canManageChores: true, canManageProperty: false });
  });

  it('keeps couple members on full visibility without property admin', () => {
    expect(defaultPermissions('couple', 'member')).toMatchObject({ canViewFinances: true, canManageProperty: false });
  });

  it('gives guests smart-home access only', () => {
    for (const mode of MODES) {
      expect(defaultPermissions(mode, 'guest')).toEqual({
        canViewFinances: false,
        canEditFinances: false,
        canManageChores: false,
        canControlSmartHome: true,
        canManageProperty: false,
      });
    }
  });

  it('returns a fresh object each call', () => {
    const a = defaultPermissions('couple', 'admin');
    a.canViewFinances = false;
    expect(defaultPermissions('couple', 'admin').canViewFinances).toBe(true);
  });

  it('masks kiosk amounts for family & housemates and hides utilities for family', () => {
    expect(defaultKioskSettings('couple').maskFinancialAmounts).toBe(false);
    expect(defaultKioskSettings('family').maskFinancialAmounts).toBe(true);
    expect(defaultKioskSettings('housemates').maskFinancialAmounts).toBe(true);
    expect(defaultKioskSettings('family').enabledWidgets).not.toContain('utilities');
    expect(defaultKioskSettings('housemates').enabledWidgets).toContain('utilities');
    expect(defaultKioskSettings('couple').idleScreensaverSeconds).toBe(120);
  });

  it('picks split and assignment defaults', () => {
    expect(defaultSplitType('couple')).toBe('household_pot');
    expect(defaultSplitType('family')).toBe('equal');
    expect(defaultSplitType('housemates')).toBe('equal');
    expect(defaultAssignmentMode('couple')).toBe('claimable');
    expect(defaultAssignmentMode('family')).toBe('fixed');
    expect(defaultAssignmentMode('housemates')).toBe('rotate');
  });
});

describe('capability matrix (CLAUDE.md §4.2)', () => {
  it('admin can do everything in every mode', () => {
    for (const mode of MODES) {
      const c = resolveCapabilities(member(mode, 'admin'));
      expect(c).toMatchObject({
        updateOwnPresence: true,
        editShopping: true,
        completeChores: 'all',
        manageChoreRules: true,
        postNotes: 'all',
        viewUtilities: 'full',
        logMeterReadings: true,
        viewExpenses: true,
        addExpenses: true,
        showFinancialAmounts: true,
        controlSmartHome: 'all',
        configureSmartHome: true,
        manageProperty: true,
      });
    }
  });

  it('admin ignores stored flags that were switched off', () => {
    const c = resolveCapabilities(member('family', 'admin', { canViewFinances: false, canManageProperty: false }));
    expect(c.viewExpenses).toBe(true);
    expect(c.manageProperty).toBe(true);
  });

  it('family member: chores & notes yes, finances & rules no', () => {
    const c = resolveCapabilities(member('family', 'member'));
    expect(c).toMatchObject({
      updateOwnPresence: true,
      viewShopping: true,
      completeChores: 'all',
      manageChoreRules: false,
      readNotes: true,
      postNotes: 'all',
      viewUtilities: 'none',
      logMeterReadings: false,
      viewExpenses: false,
      addExpenses: false,
      showFinancialAmounts: false,
      controlSmartHome: 'all',
      configureSmartHome: false,
      manageProperty: false,
    });
  });

  it('housemates member: finances & chore rules yes, configuration no', () => {
    const c = resolveCapabilities(member('housemates', 'member'));
    expect(c).toMatchObject({
      manageChoreRules: true,
      viewUtilities: 'full',
      logMeterReadings: true,
      viewExpenses: true,
      addExpenses: true,
      controlSmartHome: 'all',
      configureSmartHome: false,
      manageProperty: false,
    });
  });

  it('guest: claimable chores, read-only notes, guest smart-home subset, no finances', () => {
    for (const mode of MODES) {
      const c = resolveCapabilities(member(mode, 'guest'));
      expect(c).toMatchObject({
        updateOwnPresence: true,
        viewShopping: true,
        editShopping: true,
        completeChores: 'claimable',
        manageChoreRules: false,
        readNotes: true,
        postNotes: 'none',
        viewUtilities: 'none',
        viewExpenses: false,
        controlSmartHome: 'guest_subset',
        manageProperty: false,
      });
    }
  });

  it('guest hard limits cannot be lifted by flag overrides', () => {
    const c = resolveCapabilities(
      member('housemates', 'guest', { canViewFinances: true, canEditFinances: true, canManageChores: true, canManageProperty: true }),
    );
    expect(c.viewExpenses).toBe(false);
    expect(c.logMeterReadings).toBe(false);
    expect(c.manageChoreRules).toBe(false);
    expect(c.manageProperty).toBe(false);
  });

  it('admin overrides on member flags take effect', () => {
    const promoted = resolveCapabilities(member('family', 'member', { canViewFinances: true }));
    expect(promoted.viewExpenses).toBe(true);
    expect(promoted.viewUtilities).toBe('full');
    expect(promoted.addExpenses).toBe(false); // view without edit

    const noSmartHome = resolveCapabilities(member('housemates', 'member', { canControlSmartHome: false }));
    expect(noSmartHome.controlSmartHome).toBe('none');

    const editWithoutView = resolveCapabilities(member('family', 'member', { canEditFinances: true }));
    expect(editWithoutView.addExpenses).toBe(false);

    const guestNoSmartHome = resolveCapabilities(member('family', 'guest', { canControlSmartHome: false }));
    expect(guestNoSmartHome.controlSmartHome).toBe('none');
  });

  it('kiosk: operational widgets yes, expenses & configuration no', () => {
    for (const mode of MODES) {
      const c = resolveCapabilities(kiosk(mode));
      expect(c).toMatchObject({
        updateOwnPresence: false,
        updateOthersPresence: true,
        viewShopping: true,
        editShopping: true,
        completeChores: 'all',
        manageChoreRules: false,
        readNotes: true,
        postNotes: 'pet_log',
        logMeterReadings: false,
        viewExpenses: false,
        addExpenses: false,
        controlSmartHome: 'all',
        configureSmartHome: false,
        manageProperty: false,
      });
    }
  });

  it('kiosk utilities alert follows widget toggle and amount mask', () => {
    expect(resolveCapabilities(kiosk('family')).viewUtilities).toBe('none');
    expect(resolveCapabilities(kiosk('housemates')).viewUtilities).toBe('next_due');
    expect(resolveCapabilities(kiosk('housemates')).showFinancialAmounts).toBe(false);
    expect(resolveCapabilities(kiosk('couple')).showFinancialAmounts).toBe(true);
    expect(resolveCapabilities(kiosk('couple', { allowPresenceOverrideOnWall: false })).updateOthersPresence).toBe(false);
  });
});

describe('per-document checks', () => {
  const memberCaps = resolveCapabilities(member('family', 'member'));
  const guestCaps = resolveCapabilities(member('family', 'guest'));
  const kioskCaps = resolveCapabilities(kiosk('family'));

  it('canCompleteChore', () => {
    expect(canCompleteChore(memberCaps, { assignmentMode: 'fixed', isArchived: false })).toBe(true);
    expect(canCompleteChore(memberCaps, { assignmentMode: 'fixed', isArchived: true })).toBe(false);
    expect(canCompleteChore(guestCaps, { assignmentMode: 'claimable', isArchived: false })).toBe(true);
    expect(canCompleteChore(guestCaps, { assignmentMode: 'rotate', isArchived: false })).toBe(false);
    expect(canCompleteChore({ ...memberCaps, completeChores: 'none' }, { assignmentMode: 'claimable', isArchived: false })).toBe(false);
  });

  it('canPostNote', () => {
    expect(canPostNote(memberCaps, 'announcement')).toBe(true);
    expect(canPostNote(kioskCaps, 'pet_log')).toBe(true);
    expect(canPostNote(kioskCaps, 'announcement')).toBe(false);
    expect(canPostNote(guestCaps, 'pet_log')).toBe(false);
  });

  it('canControlEntity', () => {
    expect(canControlEntity(memberCaps, { guestAccessible: false })).toBe(true);
    expect(canControlEntity(guestCaps, { guestAccessible: true })).toBe(true);
    expect(canControlEntity(guestCaps, { guestAccessible: false })).toBe(false);
    expect(canControlEntity({ ...memberCaps, controlSmartHome: 'none' }, { guestAccessible: true })).toBe(false);
  });

  it('canSetPresenceFor', () => {
    const me = member('family', 'member');
    expect(canSetPresenceFor(me, 'member-uid')).toBe(true);
    expect(canSetPresenceFor(me, 'someone-else')).toBe(false);
    expect(canSetPresenceFor(member('family', 'admin'), 'someone-else')).toBe(false);
    expect(canSetPresenceFor(kiosk('family'), 'anyone')).toBe(true);
    expect(canSetPresenceFor(kiosk('family', { allowPresenceOverrideOnWall: false }), 'anyone')).toBe(false);
  });
});
