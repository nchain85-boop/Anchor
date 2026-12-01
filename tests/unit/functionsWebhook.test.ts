import { describe, expect, it } from 'vitest';
import { newWebhookSecret, parseWebhookPayload, sha256Hex, verifyBearer } from '../../functions/src/webhookPure';
import { COMMANDS, isSafeBridgeUrl, toServiceCall, type EntityLike } from '../../functions/src/smartHomePure';

describe('parseWebhookPayload', () => {
  it('accepts a presence event by member uid, defaulting the source', () => {
    expect(parseWebhookPayload({ type: 'presence', memberUid: 'uid_123', status: 'home' })).toEqual({
      ok: true,
      payload: { type: 'presence', memberUid: 'uid_123', deviceIdentifier: undefined, status: 'home', source: 'wifi_webhook' },
    });
  });

  it('accepts device identifiers and Home Assistant aliases', () => {
    const r = parseWebhookPayload({ type: 'presence', deviceIdentifier: ' AA:BB:CC ', status: 'not_home', source: 'geofence' });
    expect(r).toEqual({ ok: true, payload: { type: 'presence', memberUid: undefined, deviceIdentifier: 'aa:bb:cc', status: 'away', source: 'geofence' } });
    expect(parseWebhookPayload({ type: 'presence', memberUid: 'u', status: 'HOME' })).toMatchObject({ ok: true, payload: { status: 'home' } });
    expect(parseWebhookPayload({ type: 'presence', memberUid: 'u', status: 'sleeping', source: 'smart_home' })).toMatchObject({ ok: true });
  });

  it('rejects bad presence events', () => {
    expect(parseWebhookPayload({ type: 'presence', memberUid: 'u', status: 'dancing' })).toMatchObject({ ok: false, error: expect.stringContaining('status') });
    expect(parseWebhookPayload({ type: 'presence', memberUid: 'u', status: 5 })).toMatchObject({ ok: false });
    expect(parseWebhookPayload({ type: 'presence', memberUid: 'u', status: 'home', source: 'manual' })).toMatchObject({ ok: false, error: expect.stringContaining('source') });
    expect(parseWebhookPayload({ type: 'presence', memberUid: 'u', status: 'home', source: 7 })).toMatchObject({ ok: false });
    expect(parseWebhookPayload({ type: 'presence', status: 'home' })).toMatchObject({ ok: false, error: expect.stringContaining('memberUid') });
  });

  it('accepts entity state sync', () => {
    expect(parseWebhookPayload({ type: 'entity_state', entityId: 'climate.hall', state: 'on', numericValue: 21 })).toEqual({
      ok: true,
      payload: { type: 'entity_state', entityId: 'climate.hall', state: 'on', numericValue: 21 },
    });
    expect(parseWebhookPayload({ type: 'entity_state', entityId: 'light.x', state: 'off' })).toMatchObject({ ok: true });
    expect(parseWebhookPayload({ type: 'entity_state', entityId: 'light.x', state: 'off', numericValue: null })).toEqual({
      ok: true,
      payload: { type: 'entity_state', entityId: 'light.x', state: 'off', numericValue: undefined },
    });
  });

  it('rejects bad entity events and unknown types', () => {
    expect(parseWebhookPayload({ type: 'entity_state', state: 'on' })).toMatchObject({ ok: false });
    expect(parseWebhookPayload({ type: 'entity_state', entityId: 'light.x', state: 'bright' })).toMatchObject({ ok: false });
    expect(parseWebhookPayload({ type: 'entity_state', entityId: 'light.x', state: 'on', numericValue: 'hot' })).toMatchObject({ ok: false });
    expect(parseWebhookPayload({ type: 'doorbell' })).toMatchObject({ ok: false });
    expect(parseWebhookPayload(null)).toMatchObject({ ok: false });
    expect(parseWebhookPayload('presence')).toMatchObject({ ok: false });
  });
});

describe('webhook secrets', () => {
  it('generates secrets whose hash verifies, in constant time', () => {
    const { secret, hash } = newWebhookSecret();
    expect(secret).toMatch(/^anc_[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(sha256Hex(secret));
    expect(verifyBearer(`Bearer ${secret}`, hash)).toBe(true);
    expect(verifyBearer(`bearer   ${secret}  `, hash)).toBe(true);
  });

  it('rejects wrong, missing or malformed credentials', () => {
    const { secret, hash } = newWebhookSecret();
    expect(verifyBearer(`Bearer ${secret}x`, hash)).toBe(false);
    expect(verifyBearer(secret, hash)).toBe(false);
    expect(verifyBearer(undefined, hash)).toBe(false);
    expect(verifyBearer(`Bearer ${secret}`, '')).toBe(false); // webhooks not set up
    expect(verifyBearer(`Bearer ${secret}`, undefined)).toBe(false);
    expect(verifyBearer(`Bearer ${secret}`, 'not-a-hash')).toBe(false);
  });
});

describe('toServiceCall', () => {
  const e = (kind: EntityLike['kind'], state: EntityLike['state'], entityId = `${kind}.x`): EntityLike => ({ kind, state, externalRef: { provider: 'home_assistant', entityId } });

  it('toggles lights and switches with an optimistic state', () => {
    expect(toServiceCall(e('light', 'on', 'light.living_room'), 'toggle')).toEqual({
      domain: 'light', service: 'toggle', data: { entity_id: 'light.living_room' }, optimisticState: 'off',
    });
    expect(toServiceCall(e('switch', 'off'), 'toggle')).toMatchObject({ service: 'toggle', optimisticState: 'on' });
    expect(toServiceCall(e('light', 'off'), 'turn_on')).toMatchObject({ service: 'turn_on', optimisticState: 'on' });
    expect(toServiceCall(e('light', 'on'), 'turn_off')).toMatchObject({ service: 'turn_off', optimisticState: 'off' });
  });

  it('activates scenes', () => {
    for (const c of ['activate', 'turn_on', 'toggle'] as const) {
      expect(toServiceCall(e('scene', 'off', 'scene.movie_night'), c)).toMatchObject({ domain: 'scene', service: 'turn_on', optimisticState: 'active' });
    }
  });

  it('locks and unlocks', () => {
    expect(toServiceCall(e('lock', 'unlocked'), 'lock')).toMatchObject({ service: 'lock', optimisticState: 'locked' });
    expect(toServiceCall(e('lock', 'locked'), 'unlock')).toMatchObject({ service: 'unlock', optimisticState: 'unlocked' });
    expect(toServiceCall(e('lock', 'locked'), 'toggle')).toMatchObject({ service: 'unlock' });
    expect(toServiceCall(e('lock', 'unlocked'), 'toggle')).toMatchObject({ service: 'lock' });
  });

  it('sets thermostat temperatures within bounds', () => {
    expect(toServiceCall(e('thermostat', 'on', 'climate.hall'), 'set_temperature', 21.5)).toEqual({
      domain: 'climate', service: 'set_temperature', data: { entity_id: 'climate.hall', temperature: 21.5 }, optimisticState: 'on', optimisticValue: 21.5,
    });
    expect(toServiceCall(e('thermostat', 'on'), 'set_temperature', 40)).toMatchObject({ error: expect.any(String) });
    expect(toServiceCall(e('thermostat', 'on'), 'set_temperature')).toMatchObject({ error: expect.any(String) });
    expect(toServiceCall(e('thermostat', 'off'), 'turn_on')).toMatchObject({ service: 'turn_on' });
    expect(toServiceCall(e('thermostat', 'on'), 'turn_off')).toMatchObject({ service: 'turn_off' });
    expect(toServiceCall(e('thermostat', 'off'), 'toggle')).toMatchObject({ service: 'turn_on', optimisticState: 'on' });
    expect(toServiceCall(e('thermostat', 'on'), 'toggle')).toMatchObject({ service: 'turn_off', optimisticState: 'off' });
  });

  it('infers the domain when the entity id has none', () => {
    expect(toServiceCall(e('thermostat', 'on', 'hall'), 'turn_off')).toMatchObject({ domain: 'climate' });
    expect(toServiceCall(e('light', 'on', 'lamp'), 'toggle')).toMatchObject({ domain: 'light' });
  });

  it('rejects unsupported commands', () => {
    expect(toServiceCall(e('light', 'on'), 'lock')).toMatchObject({ error: expect.any(String) });
    expect(toServiceCall(e('scene', 'off'), 'turn_off')).toMatchObject({ error: expect.any(String) });
    expect(toServiceCall(e('lock', 'locked'), 'turn_on')).toMatchObject({ error: expect.any(String) });
    expect(toServiceCall(e('thermostat', 'on'), 'activate')).toMatchObject({ error: expect.any(String) });
    expect(COMMANDS).toContain('set_temperature');
  });
});

describe('isSafeBridgeUrl', () => {
  it('allows plain http(s) URLs only', () => {
    expect(isSafeBridgeUrl('https://home.example.com:8123')).toBe(true);
    expect(isSafeBridgeUrl('http://192.168.1.10:8123')).toBe(true);
    expect(isSafeBridgeUrl('ftp://x')).toBe(false);
    expect(isSafeBridgeUrl('https://user:pw@x.com')).toBe(false);
    expect(isSafeBridgeUrl('not a url')).toBe(false);
    expect(isSafeBridgeUrl(5)).toBe(false);
    expect(isSafeBridgeUrl(`https://x.com/${'a'.repeat(600)}`)).toBe(false);
  });
});
