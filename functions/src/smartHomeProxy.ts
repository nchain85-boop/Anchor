// Outbound smart-home control (CLAUDE.md §7.3). Bridge credentials live in
// properties/{pid}/privateConfig/smartHome, which clients can never read.
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';
import { REGION } from './config';
import { isValidDocId } from './pure';
import { loadCaller, requireManager } from './access';
import { COMMANDS, isSafeBridgeUrl, toServiceCall, type Command, type EntityLike } from './smartHomePure';
import { canControlEntity } from './shared/lib/permissions';
import type { SmartHomeEntityDoc } from './shared/types/schema';

interface BridgeConfig {
  provider: 'home_assistant' | 'webhook';
  homeAssistantUrl?: string;
  longLivedToken?: string;
  webhookUrl?: string;
  updatedAt: number;
  updatedByUid: string;
}

const TIMEOUT_MS = 8000;
const configPath = (pid: string) => `properties/${pid}/privateConfig/smartHome`;

export const triggerSmartHomeAction = onCall({ region: REGION }, async (req) => {
  const data = (req.data ?? {}) as { propertyId?: unknown; entityDocId?: unknown; command?: unknown; value?: unknown };
  const caller = await loadCaller(req, data.propertyId);
  const pid = data.propertyId as string;
  if (!isValidDocId(data.entityDocId)) throw new HttpsError('invalid-argument', 'Missing device.');
  if (typeof data.command !== 'string' || !COMMANDS.includes(data.command as Command)) throw new HttpsError('invalid-argument', 'Unknown command.');
  const value = typeof data.value === 'number' ? data.value : undefined;

  const db = getFirestore();
  const entityRef = db.doc(`properties/${pid}/smartHome/${data.entityDocId}`);
  const entitySnap = await entityRef.get();
  if (!entitySnap.exists) throw new HttpsError('not-found', 'That device no longer exists.');
  const entity = entitySnap.data() as SmartHomeEntityDoc;
  if (!canControlEntity(caller.capabilities, entity)) throw new HttpsError('permission-denied', 'You can’t control this device.');

  const call = toServiceCall(entity as EntityLike, data.command as Command, value);
  if ('error' in call) throw new HttpsError('invalid-argument', call.error);

  const config = (await db.doc(configPath(pid)).get()).data() as BridgeConfig | undefined;
  if (!config) throw new HttpsError('failed-precondition', 'The smart-home bridge isn’t set up yet (Settings → Smart home).');

  let response: Response;
  try {
    if (config.provider === 'home_assistant') {
      response = await fetch(`${config.homeAssistantUrl!.replace(/\/+$/, '')}/api/services/${call.domain}/${call.service}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.longLivedToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(call.data),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } else {
      response = await fetch(config.webhookUrl!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityId: entity.externalRef.entityId, command: data.command, value, domain: call.domain, service: call.service, data: call.data }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    }
  } catch (err) {
    console.error('smart-home bridge unreachable', err);
    throw new HttpsError('unavailable', 'Couldn’t reach your smart-home bridge.');
  }
  if (!response.ok) {
    console.error('smart-home bridge error', response.status, await response.text().catch(() => ''));
    throw new HttpsError('unavailable', response.status === 401 ? 'The smart-home bridge rejected Anchor’s token.' : `The smart-home bridge returned ${response.status}.`);
  }

  // Optimistic: Home Assistant confirms the real state via the entity_state webhook.
  await entityRef.update({
    state: call.optimisticState,
    updatedAt: Date.now(),
    ...(call.optimisticValue !== undefined ? { numericValue: call.optimisticValue } : {}),
  });
  return { ok: true, state: call.optimisticState };
});

/** Save the bridge settings. An empty token keeps the existing one. */
export const saveSmartHomeBridge = onCall({ region: REGION }, async (req) => {
  const data = (req.data ?? {}) as { propertyId?: unknown; provider?: unknown; url?: unknown; token?: unknown };
  const caller = await requireManager(req, data.propertyId);
  const ref = getFirestore().doc(configPath(data.propertyId as string));
  if (data.provider !== 'home_assistant' && data.provider !== 'webhook') throw new HttpsError('invalid-argument', 'Choose Home Assistant or a webhook bridge.');
  if (!isSafeBridgeUrl(data.url)) throw new HttpsError('invalid-argument', 'Enter a valid http(s) URL.');

  const existing = (await ref.get()).data() as BridgeConfig | undefined;
  const next: BridgeConfig = { provider: data.provider, updatedAt: Date.now(), updatedByUid: caller.uid };
  if (data.provider === 'home_assistant') {
    const token = typeof data.token === 'string' && data.token.trim() ? data.token.trim() : existing?.provider === 'home_assistant' ? existing.longLivedToken : undefined;
    if (!token || token.length > 1000) throw new HttpsError('invalid-argument', 'Paste a Home Assistant long-lived access token.');
    next.homeAssistantUrl = data.url;
    next.longLivedToken = token;
  } else {
    next.webhookUrl = data.url;
  }
  await ref.set(next);
  return bridgeStatus(next);
});

/** What the settings screen may show: never the token itself. */
export const getSmartHomeBridge = onCall({ region: REGION }, async (req) => {
  const data = (req.data ?? {}) as { propertyId?: unknown };
  await requireManager(req, data.propertyId);
  const config = (await getFirestore().doc(configPath(data.propertyId as string)).get()).data() as BridgeConfig | undefined;
  return bridgeStatus(config);
});

function bridgeStatus(config: BridgeConfig | undefined) {
  if (!config) return { configured: false };
  return {
    configured: true,
    provider: config.provider,
    url: config.provider === 'home_assistant' ? config.homeAssistantUrl : config.webhookUrl,
    hasToken: Boolean(config.longLivedToken),
    updatedAt: config.updatedAt,
  };
}
