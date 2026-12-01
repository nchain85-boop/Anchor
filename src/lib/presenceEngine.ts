// Hybrid presence precedence (CLAUDE.md §6.1). Pure functions only.
import type { MemberDoc, PresenceSource, PresenceStatus } from '../types/schema';
import { HOUR_MS, MINUTE_MS } from './time';

export const MANUAL_PRESENCE_TTL_MS = 12 * HOUR_MS;
export const AUTOMATED_PRESENCE_TTL_MS = 24 * HOUR_MS;
/** Window after a manual update during which automated updates are ignored (anti-flap). */
export const MANUAL_OVERRIDE_LOCK_MS = 15 * MINUTE_MS;

export type MemberPresence = MemberDoc['presence'];

export const PRESENCE_LABELS: Record<PresenceStatus, string> = {
  home: 'Home',
  away: 'Out',
  sleeping: 'Sleeping',
  busy: 'Busy',
  unknown: 'Unknown',
};

export function isAutomatedSource(source: PresenceSource): boolean {
  return source !== 'manual';
}

/** True when the presence has an expiry and `nowMs` is past it. */
export function isPresenceExpired(presence: MemberPresence, nowMs: number): boolean {
  return presence.expiresAt !== null && nowMs > presence.expiresAt;
}

export function resolveEffectivePresence(
  member: Pick<MemberDoc, 'presence'>,
  nowMs: number,
): { status: PresenceStatus; isStale: boolean; label: string } {
  if (isPresenceExpired(member.presence, nowMs)) {
    return { status: 'unknown', isStale: true, label: PRESENCE_LABELS.unknown };
  }
  const status = member.presence.status;
  return { status, isStale: false, label: PRESENCE_LABELS[status] };
}

/**
 * Whether an incoming update from `incomingSource` may overwrite `current`.
 * Manual updates always win. Automated updates (Wi-Fi, geofence, smart home,
 * system expiry) are rejected for 15 minutes after a manual update so a phone
 * briefly dropping Wi-Fi does not flip someone who just tapped "Home".
 */
export function shouldAcceptAutomatedPresenceUpdate(
  current: MemberPresence,
  incomingSource: PresenceSource,
  nowMs: number,
): boolean {
  if (!isAutomatedSource(incomingSource)) return true;
  if (current.source !== 'manual') return true;
  return nowMs - current.updatedAt >= MANUAL_OVERRIDE_LOCK_MS;
}

export interface PresenceUpdateInput {
  status: PresenceStatus;
  source: PresenceSource;
  note?: string;
  /** Manual only: custom duration, e.g. "Out for 2 hours". Defaults to 12h. */
  durationMs?: number;
}

/**
 * Build the next presence object. Does not check precedence; call
 * `shouldAcceptAutomatedPresenceUpdate` first. `deviceIdentifier` is kept.
 * Automated updates clear any manual note (it described the previous state).
 */
export function applyPresenceUpdate(
  current: MemberPresence,
  update: PresenceUpdateInput,
  nowMs: number,
): MemberPresence {
  const next: MemberPresence = {
    status: update.status,
    source: update.source,
    updatedAt: nowMs,
    expiresAt: null,
  };
  if (current.deviceIdentifier !== undefined) next.deviceIdentifier = current.deviceIdentifier;

  if (update.source === 'manual') {
    const duration = update.durationMs ?? MANUAL_PRESENCE_TTL_MS;
    if (!(duration > 0)) throw new RangeError('durationMs must be positive');
    next.expiresAt = nowMs + duration;
    const note = update.note?.trim();
    if (note) next.note = note;
  } else if (update.source === 'system_expiry') {
    next.status = 'unknown';
  } else {
    next.expiresAt = nowMs + AUTOMATED_PRESENCE_TTL_MS;
  }
  return next;
}

/** Members whose presence has expired but is still stored as a real status (for scheduled cleanup). */
export function findStalePresenceMembers<T extends Pick<MemberDoc, 'uid' | 'presence'>>(
  members: T[],
  nowMs: number,
): T[] {
  return members.filter((m) => m.presence.status !== 'unknown' && isPresenceExpired(m.presence, nowMs));
}
