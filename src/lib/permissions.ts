// Role- and property-mode-aware capability resolution (CLAUDE.md §4). Pure functions only.
//
// Model:
//   - A property's mode decides the *default* role and permission flags for new members.
//   - Admins may later override any member's flags; the resolver reads the flags,
//     so overrides take effect without code changes.
//   - `admin` always has every capability regardless of stored flags.
//   - `guest` has hard limits (claimable chores only, read-only notes, no finances,
//     guest-accessible smart-home entities only) that flags cannot lift.
//   - The wall `kiosk` is a device principal, configured by `kioskSettings`.
import type {
  ChoreDoc,
  ExpenseDoc,
  MemberDoc,
  MemberPermissions,
  MemberRole,
  NoteDoc,
  PropertyDoc,
  PropertyMode,
  SmartHomeEntityDoc,
} from '../types/schema';

export type KioskSettings = PropertyDoc['kioskSettings'];
export type KioskWidget = KioskSettings['enabledWidgets'][number];

export type Principal =
  | { kind: 'member'; uid: string; role: MemberRole; permissions: MemberPermissions }
  | { kind: 'kiosk'; kioskSettings: KioskSettings };

export interface Capabilities {
  updateOwnPresence: boolean;
  /** Set any member's presence (kiosk only, when enabled on the wall). */
  updateOthersPresence: boolean;
  viewShopping: boolean;
  editShopping: boolean;
  viewChores: boolean;
  /** 'all' = any chore; 'claimable' = only claimable chores (guests). */
  completeChores: 'all' | 'claimable' | 'none';
  manageChoreRules: boolean;
  readNotes: boolean;
  /** 'all' = any note type; 'pet_log' = quick pet logs only (kiosk). */
  postNotes: 'all' | 'pet_log' | 'none';
  /** 'full' = amounts & readings; 'next_due' = only the next due-date alert (kiosk). */
  viewUtilities: 'full' | 'next_due' | 'none';
  logMeterReadings: boolean;
  viewExpenses: boolean;
  addExpenses: boolean;
  /** Whether currency amounts may be rendered (kiosk respects maskFinancialAmounts). */
  showFinancialAmounts: boolean;
  /** 'guest_subset' = only entities with guestAccessible === true. */
  controlSmartHome: 'all' | 'guest_subset' | 'none';
  configureSmartHome: boolean;
  /** Webhooks, roles, invites, kiosk pairing, property settings. */
  manageProperty: boolean;
}

// ---------------------------------------------------------------------------
// Mode defaults
// ---------------------------------------------------------------------------

const ALL_PERMISSIONS: MemberPermissions = {
  canViewFinances: true,
  canEditFinances: true,
  canManageChores: true,
  canControlSmartHome: true,
  canManageProperty: true,
};

/** Role assigned to someone joining via invite code (creator is always `admin`). */
export function defaultRoleForJoiner(mode: PropertyMode): MemberRole {
  return mode === 'couple' ? 'admin' : 'member';
}

/** Default permission flags for a role within a property mode. */
export function defaultPermissions(mode: PropertyMode, role: MemberRole): MemberPermissions {
  if (role === 'admin') return { ...ALL_PERMISSIONS };
  if (role === 'guest') {
    return {
      canViewFinances: false,
      canEditFinances: false,
      canManageChores: false,
      canControlSmartHome: true, // limited to guestAccessible entities by the resolver
      canManageProperty: false,
    };
  }
  switch (mode) {
    case 'couple':
      // A demoted partner still shares full visibility; only property admin is withheld.
      return { ...ALL_PERMISSIONS, canManageProperty: false };
    case 'family':
      return {
        canViewFinances: false,
        canEditFinances: false,
        canManageChores: false,
        canControlSmartHome: true,
        canManageProperty: false,
      };
    case 'housemates':
      return {
        canViewFinances: true,
        canEditFinances: true,
        canManageChores: true,
        canControlSmartHome: true,
        canManageProperty: false,
      };
  }
}

export function defaultKioskSettings(mode: PropertyMode): KioskSettings {
  const all: KioskWidget[] = ['presence', 'chores', 'shopping', 'notes', 'utilities', 'smartHome'];
  return {
    maskFinancialAmounts: mode !== 'couple',
    allowPresenceOverrideOnWall: true,
    idleScreensaverSeconds: 120,
    // Family kiosks hide all financial summaries by default.
    enabledWidgets: mode === 'family' ? all.filter((w) => w !== 'utilities') : all,
  };
}

export function defaultSplitType(mode: PropertyMode): ExpenseDoc['splitType'] {
  return mode === 'couple' ? 'household_pot' : 'equal';
}

export function defaultAssignmentMode(mode: PropertyMode): ChoreDoc['assignmentMode'] {
  switch (mode) {
    case 'couple':
      return 'claimable';
    case 'family':
      return 'fixed';
    case 'housemates':
      return 'rotate';
  }
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export function memberPrincipal(member: Pick<MemberDoc, 'uid' | 'role' | 'permissions'>): Principal {
  return { kind: 'member', uid: member.uid, role: member.role, permissions: member.permissions };
}

export function resolveCapabilities(principal: Principal): Capabilities {
  if (principal.kind === 'kiosk') {
    const s = principal.kioskSettings;
    return {
      updateOwnPresence: false,
      updateOthersPresence: s.allowPresenceOverrideOnWall,
      viewShopping: true,
      editShopping: true,
      viewChores: true,
      completeChores: 'all',
      manageChoreRules: false,
      readNotes: true,
      postNotes: 'pet_log',
      viewUtilities: s.enabledWidgets.includes('utilities') ? 'next_due' : 'none',
      logMeterReadings: false,
      viewExpenses: false,
      addExpenses: false,
      showFinancialAmounts: !s.maskFinancialAmounts,
      controlSmartHome: 'all',
      configureSmartHome: false,
      manageProperty: false,
    };
  }

  const { role } = principal;
  const p = role === 'admin' ? ALL_PERMISSIONS : principal.permissions;
  const isGuest = role === 'guest';
  const canViewFinances = !isGuest && p.canViewFinances;
  const canEditFinances = canViewFinances && p.canEditFinances;

  return {
    updateOwnPresence: true,
    updateOthersPresence: false,
    viewShopping: true,
    editShopping: true,
    viewChores: true,
    completeChores: isGuest ? 'claimable' : 'all',
    manageChoreRules: !isGuest && p.canManageChores,
    readNotes: true,
    postNotes: isGuest ? 'none' : 'all',
    viewUtilities: canViewFinances ? 'full' : 'none',
    logMeterReadings: canEditFinances,
    viewExpenses: canViewFinances,
    addExpenses: canEditFinances,
    showFinancialAmounts: canViewFinances,
    controlSmartHome: p.canControlSmartHome ? (isGuest ? 'guest_subset' : 'all') : 'none',
    configureSmartHome: role === 'admin',
    manageProperty: !isGuest && p.canManageProperty,
  };
}

// ---------------------------------------------------------------------------
// Per-document checks
// ---------------------------------------------------------------------------

export function canCompleteChore(caps: Capabilities, chore: Pick<ChoreDoc, 'assignmentMode' | 'isArchived'>): boolean {
  if (chore.isArchived) return false;
  if (caps.completeChores === 'all') return true;
  return caps.completeChores === 'claimable' && chore.assignmentMode === 'claimable';
}

export function canPostNote(caps: Capabilities, type: NoteDoc['type']): boolean {
  if (caps.postNotes === 'all') return true;
  return caps.postNotes === 'pet_log' && type === 'pet_log';
}

export function canControlEntity(caps: Capabilities, entity: Pick<SmartHomeEntityDoc, 'guestAccessible'>): boolean {
  if (caps.controlSmartHome === 'all') return true;
  return caps.controlSmartHome === 'guest_subset' && entity.guestAccessible;
}

/** Whether `principal` may set presence for member `targetUid`. */
export function canSetPresenceFor(principal: Principal, targetUid: string): boolean {
  const caps = resolveCapabilities(principal);
  if (principal.kind === 'kiosk') return caps.updateOthersPresence;
  return principal.uid === targetUid;
}
