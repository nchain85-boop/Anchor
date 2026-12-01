// Client wrappers for the smart-home and webhook Cloud Functions.
import { httpsCallable } from 'firebase/functions';
import { functions, usingEmulators, app } from './firebase';

export type SmartHomeCommand = 'toggle' | 'turn_on' | 'turn_off' | 'lock' | 'unlock' | 'activate' | 'set_temperature';

export async function triggerSmartHomeAction(propertyId: string, entityDocId: string, command: SmartHomeCommand, value?: number) {
  const fn = httpsCallable<object, { ok: boolean; state: string }>(functions, 'triggerSmartHomeAction');
  return (await fn({ propertyId, entityDocId, command, value })).data;
}

export interface BridgeStatus {
  configured: boolean;
  provider?: 'home_assistant' | 'webhook';
  url?: string;
  hasToken?: boolean;
  updatedAt?: number;
}

export async function getSmartHomeBridge(propertyId: string): Promise<BridgeStatus> {
  return (await httpsCallable<object, BridgeStatus>(functions, 'getSmartHomeBridge')({ propertyId })).data;
}

export async function saveSmartHomeBridge(propertyId: string, provider: 'home_assistant' | 'webhook', url: string, token: string): Promise<BridgeStatus> {
  return (await httpsCallable<object, BridgeStatus>(functions, 'saveSmartHomeBridge')({ propertyId, provider, url, token })).data;
}

export async function rotateWebhookSecret(propertyId: string, disable = false): Promise<{ enabled: boolean; secret?: string }> {
  return (await httpsCallable<object, { enabled: boolean; secret?: string }>(functions, 'rotateWebhookSecret')({ propertyId, disable })).data;
}

/** Public URL of the homeWebhook function for this property. */
export function webhookUrl(propertyId: string): string {
  const region = import.meta.env.VITE_FUNCTIONS_REGION || 'europe-west2';
  const projectId = app.options.projectId;
  const base = usingEmulators
    ? `http://${window.location.hostname}:5001/${projectId}/${region}/homeWebhook`
    : `https://${region}-${projectId}.cloudfunctions.net/homeWebhook`;
  return `${base}?propertyId=${encodeURIComponent(propertyId)}`;
}
