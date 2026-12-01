import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, Pencil, Plus } from 'lucide-react';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import { deleteSmartHomeEntity, fireAndReport, newDocId, saveSmartHomeEntity } from '../../lib/householdActions';
import { getSmartHomeBridge, rotateWebhookSecret, saveSmartHomeBridge, webhookUrl, type BridgeStatus } from '../../lib/smartHomeService';
import { callableErrorMessage } from '../../lib/kioskService';
import type { SmartHomeEntityDoc } from '../../types/schema';
import { ErrorText, inputClass, primaryButtonClass, secondaryButtonClass } from '../shared/ui';
import { Sheet, useToast } from '../shared/feedback';

const KINDS: Record<SmartHomeEntityDoc['kind'], string> = { light: 'Light', switch: 'Switch / plug', scene: 'Scene', thermostat: 'Thermostat', lock: 'Lock' };
const DOMAIN: Record<SmartHomeEntityDoc['kind'], string> = { light: 'light', switch: 'switch', scene: 'scene', thermostat: 'climate', lock: 'lock' };

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      className="shrink-0 rounded-lg bg-slate-800 p-2 ring-1 ring-slate-700"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked; text is selectable */
        }
      }}
    >
      {done ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
    </button>
  );
}

function EntityEditor({ entity, provider, onClose }: { entity: SmartHomeEntityDoc | 'new'; provider: 'home_assistant' | 'webhook'; onClose(): void }) {
  const { activePropertyId } = useProperty();
  const { showError } = useToast();
  const existing = entity === 'new' ? null : entity;
  const [name, setName] = useState(existing?.name ?? '');
  const [room, setRoom] = useState(existing?.room ?? 'Living Room');
  const [kind, setKind] = useState<SmartHomeEntityDoc['kind']>(existing?.kind ?? 'light');
  const [entityId, setEntityId] = useState(existing?.externalRef.entityId ?? '');
  const [guest, setGuest] = useState(existing?.guestAccessible ?? kind !== 'lock');

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activePropertyId) return;
    const doc: SmartHomeEntityDoc = {
      ...(existing ?? { state: kind === 'lock' ? 'locked' : 'off' }),
      id: existing?.id ?? newDocId(db),
      name: name.trim(),
      room: room.trim() || 'Home',
      kind,
      guestAccessible: guest,
      externalRef: { provider, entityId: entityId.trim() },
      unit: kind === 'thermostat' ? (existing?.unit ?? '°C') : undefined,
      updatedAt: Date.now(),
    };
    if (doc.unit === undefined) delete doc.unit;
    fireAndReport(saveSmartHomeEntity(db, activePropertyId, doc), showError, 'Couldn’t save the device.');
    onClose();
  }

  return (
    <form className="space-y-3" onSubmit={onSubmit}>
      <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Movie Night" aria-label="Device name" required maxLength={40} />
      <div className="grid grid-cols-2 gap-3">
        <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as SmartHomeEntityDoc['kind'])} aria-label="Kind">
          {(Object.keys(KINDS) as SmartHomeEntityDoc['kind'][]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
        </select>
        <input className={inputClass} value={room} onChange={(e) => setRoom(e.target.value)} placeholder="Room" aria-label="Room" maxLength={30} />
      </div>
      <input
        className={`${inputClass} font-mono text-sm`}
        value={entityId}
        onChange={(e) => setEntityId(e.target.value)}
        placeholder={`${DOMAIN[kind]}.living_room`}
        aria-label="Home Assistant entity id"
        required
        maxLength={200}
        autoCapitalize="none"
        spellCheck={false}
      />
      <p className="text-xs text-slate-500">The entity id from Home Assistant (Settings → Entities), e.g. <code>{DOMAIN[kind]}.living_room</code>.</p>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" className="h-5 w-5 accent-amber-400" checked={guest} onChange={(e) => setGuest(e.target.checked)} />
        Guests can use this
      </label>
      <button type="submit" className={primaryButtonClass}>{existing ? 'Save device' : 'Add device'}</button>
      {existing && (
        <button
          type="button"
          className={`${secondaryButtonClass} text-red-300`}
          onClick={() => {
            if (!activePropertyId) return;
            fireAndReport(deleteSmartHomeEntity(db, activePropertyId, existing), showError);
            onClose();
          }}
        >
          Remove device
        </button>
      )}
    </form>
  );
}

export default function SmartHomeSettings() {
  const { property, members, smartHome, activePropertyId } = useProperty();
  const { showToast } = useToast();
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [provider, setProvider] = useState<'home_assistant' | 'webhook'>('home_assistant');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<SmartHomeEntityDoc | 'new' | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  useEffect(() => {
    if (!activePropertyId) return;
    getSmartHomeBridge(activePropertyId)
      .then((s) => {
        setStatus(s);
        if (s.provider) setProvider(s.provider);
        if (s.url) setUrl(s.url);
      })
      .catch(() => setStatus({ configured: false }));
  }, [activePropertyId]);

  if (!property || !activePropertyId) return null;
  const pid = activePropertyId;
  const hookUrl = webhookUrl(pid);
  const webhooksOn = Boolean(property.webhookSecretHash);

  async function saveBridge(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setStatus(await saveSmartHomeBridge(pid, provider, url.trim(), token));
      setToken('');
      showToast({ message: 'Bridge saved' });
    } catch (err) {
      setError(callableErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function rotate(disable = false) {
    if (webhooksOn && !confirm(disable ? 'Turn off the webhook? Integrations using it will stop working.' : 'Replace the secret? Integrations using the old one will stop working until updated.')) return;
    setBusy(true);
    setError('');
    try {
      const r = await rotateWebhookSecret(pid, disable);
      setSecret(r.secret ?? null);
    } catch (err) {
      setError(callableErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const example = JSON.stringify({ type: 'presence', memberUid: members[0]?.uid ?? 'MEMBER_ID', status: 'home', source: 'wifi_webhook' });

  return (
    <section className="space-y-5 rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
      <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Smart home</h2>

      {/* Bridge */}
      <form className="space-y-3" onSubmit={saveBridge}>
        <p className="text-sm text-slate-300">
          {status === null ? 'Checking bridge…' : status.configured ? `Connected to ${status.provider === 'home_assistant' ? 'Home Assistant' : 'a webhook bridge'}.` : 'Connect Home Assistant (or any webhook) so Anchor can control devices.'}
        </p>
        <select className={inputClass} value={provider} onChange={(e) => setProvider(e.target.value as 'home_assistant' | 'webhook')} aria-label="Bridge type">
          <option value="home_assistant">Home Assistant</option>
          <option value="webhook">Generic webhook (Node-RED, Homebridge…)</option>
        </select>
        <input className={`${inputClass} text-sm`} type="url" value={url} onChange={(e) => setUrl(e.target.value)} required placeholder={provider === 'home_assistant' ? 'https://your-home.ui.nabu.casa' : 'https://bridge.example.com/anchor'} aria-label="Bridge URL" />
        {provider === 'home_assistant' && (
          <input
            className={`${inputClass} text-sm`}
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={status?.hasToken ? 'Token saved — paste to replace' : 'Long-lived access token'}
            aria-label="Home Assistant token"
            autoComplete="off"
          />
        )}
        <button type="submit" className={secondaryButtonClass} disabled={busy}>Save bridge</button>
        <p className="text-xs text-slate-500">Stored server-side only; no phone or tablet can read the token. Home Assistant must be reachable from the internet (e.g. Nabu Casa).</p>
      </form>

      {/* Devices */}
      <div className="space-y-2 border-t border-slate-800 pt-4">
        <h3 className="text-sm font-medium">Tiles ({smartHome.length})</h3>
        <ul className="space-y-2">
          {smartHome.map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setEditing(e)} className="flex w-full items-center gap-3 rounded-xl bg-slate-950 p-3 text-left text-sm ring-1 ring-slate-800">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{e.name}</span>
                  <span className="block truncate font-mono text-xs text-slate-500">{e.externalRef.entityId}</span>
                </span>
                <span className="text-xs text-slate-500">{KINDS[e.kind]}</span>
                <Pencil className="h-4 w-4 text-slate-600" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className={secondaryButtonClass} onClick={() => setEditing('new')}>
          <Plus className="h-5 w-5" aria-hidden /> Add a tile
        </button>
      </div>

      {/* Incoming webhook */}
      <div className="space-y-3 border-t border-slate-800 pt-4">
        <h3 className="text-sm font-medium">Incoming webhook (presence & device state)</h3>
        <p className="text-xs text-slate-400">Lets your router, Home Assistant, iOS Shortcuts or Android Tasker mark people home/away and keep tiles in sync.</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg bg-slate-950 px-3 py-2 text-xs ring-1 ring-slate-800" data-testid="webhook-url">{hookUrl}</code>
          <CopyButton text={hookUrl} label="Copy webhook URL" />
        </div>
        {secret && (
          <div className="space-y-2 rounded-xl bg-amber-400/10 p-3 ring-1 ring-amber-400/50">
            <p className="text-xs font-medium text-amber-200">Copy this secret now — it won’t be shown again.</p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all text-xs" data-testid="webhook-secret">{secret}</code>
              <CopyButton text={secret} label="Copy secret" />
            </div>
            <p className="text-xs text-slate-300">Send it as <code>Authorization: Bearer &lt;secret&gt;</code>. Example body:</p>
            <code className="block break-all rounded-lg bg-slate-950 p-2 text-xs">{example}</code>
          </div>
        )}
        <div className="flex gap-2">
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void rotate()}>
            <KeyRound className="h-5 w-5" aria-hidden /> {webhooksOn ? 'Replace secret' : 'Create secret'}
          </button>
          {webhooksOn && (
            <button type="button" className={`${secondaryButtonClass} text-red-300`} disabled={busy} onClick={() => void rotate(true)}>
              Turn off
            </button>
          )}
        </div>
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer">Member ids for webhooks</summary>
          <ul className="mt-2 space-y-1">
            {members.map((m) => (
              <li key={m.uid} className="flex items-center gap-2">
                <span className="w-20 truncate">{m.nickname || m.displayName}</span>
                <code className="min-w-0 flex-1 truncate">{m.uid}</code>
                <CopyButton text={m.uid} label={`Copy ${m.displayName}'s id`} />
              </li>
            ))}
          </ul>
        </details>
        <ErrorText>{error}</ErrorText>
      </div>

      <Sheet title={editing === 'new' ? 'New tile' : 'Edit tile'} open={editing !== null} onClose={() => setEditing(null)}>
        {editing && <EntityEditor entity={editing} provider={status?.provider ?? 'home_assistant'} onClose={() => setEditing(null)} />}
      </Sheet>
    </section>
  );
}
