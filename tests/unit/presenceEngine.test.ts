import { describe, expect, it } from 'vitest';
import type { MemberDoc } from '../../src/types/schema';
import {
  AUTOMATED_PRESENCE_TTL_MS,
  MANUAL_OVERRIDE_LOCK_MS,
  MANUAL_PRESENCE_TTL_MS,
  applyPresenceUpdate,
  findStalePresenceMembers,
  isAutomatedSource,
  isPresenceExpired,
  resolveEffectivePresence,
  shouldAcceptAutomatedPresenceUpdate,
  type MemberPresence,
} from '../../src/lib/presenceEngine';
import { HOUR_MS, MINUTE_MS } from '../../src/lib/time';

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

function presence(p: Partial<MemberPresence> = {}): MemberPresence {
  return { status: 'home', source: 'manual', updatedAt: NOW, expiresAt: NOW + MANUAL_PRESENCE_TTL_MS, ...p };
}

describe('constants', () => {
  it('match the spec', () => {
    expect(MANUAL_PRESENCE_TTL_MS).toBe(12 * HOUR_MS);
    expect(AUTOMATED_PRESENCE_TTL_MS).toBe(24 * HOUR_MS);
    expect(MANUAL_OVERRIDE_LOCK_MS).toBe(15 * MINUTE_MS);
  });
});

describe('resolveEffectivePresence', () => {
  it('returns stored status while fresh', () => {
    expect(resolveEffectivePresence({ presence: presence({ status: 'away' }) }, NOW)).toEqual({
      status: 'away',
      isStale: false,
      label: 'Out',
    });
  });

  it('labels every status', () => {
    const labels = (['home', 'away', 'sleeping', 'busy', 'unknown'] as const).map(
      (status) => resolveEffectivePresence({ presence: presence({ status }) }, NOW).label,
    );
    expect(labels).toEqual(['Home', 'Out', 'Sleeping', 'Busy', 'Unknown']);
  });

  it('is still valid exactly at expiresAt and stale 1ms after', () => {
    const p = presence({ expiresAt: NOW });
    expect(resolveEffectivePresence({ presence: p }, NOW).isStale).toBe(false);
    expect(resolveEffectivePresence({ presence: p }, NOW + 1)).toEqual({ status: 'unknown', isStale: true, label: 'Unknown' });
  });

  it('never expires when expiresAt is null', () => {
    const p = presence({ expiresAt: null, status: 'sleeping' });
    expect(resolveEffectivePresence({ presence: p }, NOW + 365 * 24 * HOUR_MS).status).toBe('sleeping');
    expect(isPresenceExpired(p, Number.MAX_SAFE_INTEGER)).toBe(false);
  });
});

describe('shouldAcceptAutomatedPresenceUpdate', () => {
  it('always accepts manual updates', () => {
    expect(shouldAcceptAutomatedPresenceUpdate(presence(), 'manual', NOW)).toBe(true);
  });

  it('blocks wifi updates for 15 minutes after a manual update', () => {
    const p = presence({ updatedAt: NOW });
    expect(shouldAcceptAutomatedPresenceUpdate(p, 'wifi_webhook', NOW)).toBe(false);
    expect(shouldAcceptAutomatedPresenceUpdate(p, 'wifi_webhook', NOW + MANUAL_OVERRIDE_LOCK_MS - 1)).toBe(false);
    expect(shouldAcceptAutomatedPresenceUpdate(p, 'wifi_webhook', NOW + MANUAL_OVERRIDE_LOCK_MS)).toBe(true);
  });

  it('applies the anti-flap window to every automated source', () => {
    for (const src of ['geofence', 'smart_home', 'system_expiry'] as const) {
      expect(shouldAcceptAutomatedPresenceUpdate(presence(), src, NOW + 60_000)).toBe(false);
    }
  });

  it('lets automated updates replace other automated updates immediately', () => {
    const p = presence({ source: 'wifi_webhook' });
    expect(shouldAcceptAutomatedPresenceUpdate(p, 'geofence', NOW)).toBe(true);
  });

  it('classifies sources', () => {
    expect(isAutomatedSource('manual')).toBe(false);
    expect(isAutomatedSource('wifi_webhook')).toBe(true);
  });
});

describe('applyPresenceUpdate', () => {
  it('manual update expires in 12h by default and keeps a trimmed note', () => {
    const next = applyPresenceUpdate(presence({ source: 'wifi_webhook' }), { status: 'busy', source: 'manual', note: '  WFH - on calls ' }, NOW);
    expect(next).toEqual({ status: 'busy', source: 'manual', updatedAt: NOW, expiresAt: NOW + 12 * HOUR_MS, note: 'WFH - on calls' });
  });

  it('manual update honours a custom duration and drops blank notes', () => {
    const next = applyPresenceUpdate(presence(), { status: 'away', source: 'manual', durationMs: 2 * HOUR_MS, note: '   ' }, NOW);
    expect(next.expiresAt).toBe(NOW + 2 * HOUR_MS);
    expect(next).not.toHaveProperty('note');
  });

  it('rejects non-positive durations', () => {
    expect(() => applyPresenceUpdate(presence(), { status: 'away', source: 'manual', durationMs: 0 }, NOW)).toThrow(RangeError);
  });

  it('automated update expires in 24h, clears the note and keeps the device id', () => {
    const current = presence({ note: 'Back at 7pm', deviceIdentifier: 'aa:bb:cc' });
    const next = applyPresenceUpdate(current, { status: 'home', source: 'wifi_webhook', note: 'ignored' }, NOW);
    expect(next).toEqual({
      status: 'home',
      source: 'wifi_webhook',
      updatedAt: NOW,
      expiresAt: NOW + 24 * HOUR_MS,
      deviceIdentifier: 'aa:bb:cc',
    });
  });

  it('system expiry resets to unknown with no expiry', () => {
    const next = applyPresenceUpdate(presence(), { status: 'home', source: 'system_expiry' }, NOW);
    expect(next).toMatchObject({ status: 'unknown', source: 'system_expiry', expiresAt: null });
  });

  it('does not mutate the input', () => {
    const current = presence();
    const copy = structuredClone(current);
    applyPresenceUpdate(current, { status: 'away', source: 'geofence' }, NOW + 1);
    expect(current).toEqual(copy);
  });
});

describe('findStalePresenceMembers', () => {
  it('returns only expired members that are not already unknown', () => {
    const members = [
      { uid: 'fresh', presence: presence() },
      { uid: 'expired', presence: presence({ expiresAt: NOW - 1 }) },
      { uid: 'already-unknown', presence: presence({ status: 'unknown', expiresAt: NOW - 1 }) },
      { uid: 'no-expiry', presence: presence({ expiresAt: null }) },
    ] satisfies Pick<MemberDoc, 'uid' | 'presence'>[];
    expect(findStalePresenceMembers(members, NOW).map((m) => m.uid)).toEqual(['expired']);
  });
});
