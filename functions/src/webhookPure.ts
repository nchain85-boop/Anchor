// Parsing and authentication for the incoming home webhook. Pure (Node crypto only),
// unit-tested from the root suite (tests/unit/functionsPure.test.ts).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export type IncomingPresenceStatus = 'home' | 'away' | 'sleeping' | 'busy';
export type IncomingPresenceSource = 'wifi_webhook' | 'geofence' | 'smart_home';
export type EntityState = 'on' | 'off' | 'locked' | 'unlocked' | 'active' | 'unavailable';

export type WebhookPayload =
  | { type: 'presence'; memberUid?: string; deviceIdentifier?: string; status: IncomingPresenceStatus; source: IncomingPresenceSource }
  | { type: 'entity_state'; entityId: string; state: EntityState; numericValue?: number };

const PRESENCE_STATUSES = ['home', 'away', 'sleeping', 'busy'];
const PRESENCE_SOURCES = ['wifi_webhook', 'geofence', 'smart_home'];
const ENTITY_STATES = ['on', 'off', 'locked', 'unlocked', 'active', 'unavailable'];
/** Common aliases sent by routers / Home Assistant device trackers. */
const STATUS_ALIASES: Record<string, IncomingPresenceStatus> = { not_home: 'away', away: 'away', out: 'away', home: 'home' };

const str = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

export function parseWebhookPayload(body: unknown): { ok: true; payload: WebhookPayload } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'Body must be a JSON object' };
  const b = body as Record<string, unknown>;

  if (b.type === 'presence') {
    const rawStatus = typeof b.status === 'string' ? b.status.toLowerCase() : '';
    const status = STATUS_ALIASES[rawStatus] ?? rawStatus;
    if (!PRESENCE_STATUSES.includes(status)) return { ok: false, error: `status must be one of ${PRESENCE_STATUSES.join(', ')}` };
    const source = b.source === undefined ? 'wifi_webhook' : b.source;
    if (typeof source !== 'string' || !PRESENCE_SOURCES.includes(source)) return { ok: false, error: `source must be one of ${PRESENCE_SOURCES.join(', ')}` };
    const memberUid = str(b.memberUid, 128) ? b.memberUid : undefined;
    const deviceIdentifier = str(b.deviceIdentifier, 128) ? b.deviceIdentifier.trim().toLowerCase() : undefined;
    if (!memberUid && !deviceIdentifier) return { ok: false, error: 'memberUid or deviceIdentifier is required' };
    return {
      ok: true,
      payload: { type: 'presence', memberUid, deviceIdentifier, status: status as IncomingPresenceStatus, source: source as IncomingPresenceSource },
    };
  }

  if (b.type === 'entity_state') {
    if (!str(b.entityId, 200)) return { ok: false, error: 'entityId is required' };
    if (typeof b.state !== 'string' || !ENTITY_STATES.includes(b.state)) return { ok: false, error: `state must be one of ${ENTITY_STATES.join(', ')}` };
    // null = "no value" (Home Assistant templates render missing attributes as null).
    const hasValue = b.numericValue !== undefined && b.numericValue !== null;
    if (hasValue && (typeof b.numericValue !== 'number' || !Number.isFinite(b.numericValue))) {
      return { ok: false, error: 'numericValue must be a number' };
    }
    return {
      ok: true,
      payload: { type: 'entity_state', entityId: b.entityId, state: b.state as EntityState, numericValue: hasValue ? (b.numericValue as number) : undefined },
    };
  }

  return { ok: false, error: 'type must be "presence" or "entity_state"' };
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Constant-time check of an `Authorization: Bearer <secret>` header against a stored SHA-256 hex hash. */
export function verifyBearer(authorization: string | undefined, storedHashHex: string | undefined): boolean {
  if (!authorization || !storedHashHex || !/^[0-9a-f]{64}$/.test(storedHashHex)) return false;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  if (!match) return false;
  const presented = Buffer.from(sha256Hex(match[1]!), 'hex');
  const stored = Buffer.from(storedHashHex, 'hex');
  return presented.length === stored.length && timingSafeEqual(presented, stored);
}

/** New random webhook secret (shown to the admin once) and the hash we store. */
export function newWebhookSecret(): { secret: string; hash: string } {
  const secret = `anc_${randomBytes(32).toString('base64url')}`;
  return { secret, hash: sha256Hex(secret) };
}
