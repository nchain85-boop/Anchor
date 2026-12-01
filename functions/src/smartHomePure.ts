// Mapping app commands to Home Assistant service calls. Pure, unit-tested from the root suite.

export type EntityKind = 'light' | 'switch' | 'thermostat' | 'lock' | 'scene';
export type EntityState = 'on' | 'off' | 'locked' | 'unlocked' | 'active' | 'unavailable';
export type Command = 'toggle' | 'turn_on' | 'turn_off' | 'lock' | 'unlock' | 'activate' | 'set_temperature';

export const COMMANDS: Command[] = ['toggle', 'turn_on', 'turn_off', 'lock', 'unlock', 'activate', 'set_temperature'];

export interface EntityLike {
  kind: EntityKind;
  state: EntityState;
  externalRef: { provider: 'home_assistant' | 'webhook'; entityId: string };
}

export interface ServiceCall {
  domain: string;
  service: string;
  data: Record<string, unknown>;
  /** State to show straight away (HA confirms via the entity_state webhook). */
  optimisticState: EntityState;
  optimisticValue?: number;
}

/** Translate a command for an entity into a Home Assistant service call, or an error. */
export function toServiceCall(entity: EntityLike, command: Command, value?: number): ServiceCall | { error: string } {
  const entity_id = entity.externalRef.entityId;
  const domain = entity_id.includes('.') ? entity_id.split('.')[0]! : defaultDomain(entity.kind);
  const call = (service: string, optimisticState: EntityState, extra: Record<string, unknown> = {}): ServiceCall => ({
    domain,
    service,
    data: { entity_id, ...extra },
    optimisticState,
  });

  switch (entity.kind) {
    case 'light':
    case 'switch':
      if (command === 'toggle') return call('toggle', entity.state === 'on' ? 'off' : 'on');
      if (command === 'turn_on') return call('turn_on', 'on');
      if (command === 'turn_off') return call('turn_off', 'off');
      break;
    case 'scene':
      if (command === 'activate' || command === 'turn_on' || command === 'toggle') return call('turn_on', 'active');
      break;
    case 'lock':
      if (command === 'lock') return call('lock', 'locked');
      if (command === 'unlock') return call('unlock', 'unlocked');
      if (command === 'toggle') return entity.state === 'locked' ? call('unlock', 'unlocked') : call('lock', 'locked');
      break;
    case 'thermostat':
      if (command === 'set_temperature') {
        if (value === undefined || !Number.isFinite(value) || value < 5 || value > 35) return { error: 'Temperature must be between 5 and 35' };
        return { ...call('set_temperature', entity.state, { temperature: value }), optimisticValue: value };
      }
      if (command === 'turn_on') return call('turn_on', 'on');
      if (command === 'turn_off') return call('turn_off', 'off');
      if (command === 'toggle') return call(entity.state === 'off' ? 'turn_on' : 'turn_off', entity.state === 'off' ? 'on' : 'off');
      break;
  }
  return { error: `“${command}” isn’t supported for a ${entity.kind}` };
}

function defaultDomain(kind: EntityKind): string {
  return kind === 'thermostat' ? 'climate' : kind;
}

/** Only plain http(s) URLs without credentials are accepted for the bridge. */
export function isSafeBridgeUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 500) return false;
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
}
