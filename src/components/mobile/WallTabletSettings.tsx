import { useEffect, useRef, useState } from 'react';
import { Loader2, MonitorSmartphone, Trash2 } from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import { fireAndReport } from '../../lib/householdActions';
import { callableErrorMessage, createPairingCode, unpairKiosk, updateKioskSettings, type KioskRecord } from '../../lib/kioskService';
import { formatRelative } from '../../lib/format';
import type { PropertyDoc } from '../../types/schema';
import { ErrorText, primaryButtonClass } from '../shared/ui';
import { Sheet, useNow, useToast } from '../shared/feedback';

type Widget = PropertyDoc['kioskSettings']['enabledWidgets'][number];
const WIDGETS: Array<{ id: Widget; label: string }> = [
  { id: 'presence', label: 'Who’s home' },
  { id: 'chores', label: 'Chores' },
  { id: 'shopping', label: 'Shopping list' },
  { id: 'notes', label: 'Notes & pet log' },
  { id: 'utilities', label: 'Next bill alert' },
  { id: 'smartHome', label: 'Smart home' },
];
const IDLE_OPTIONS = [30, 60, 120, 300, 600];

function PairSheet({ propertyId, onClose }: { propertyId: string; onClose(): void }) {
  const now = useNow(1000);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function request() {
    setBusy(true);
    setError('');
    try {
      setPairing(await createPairingCode(propertyId));
    } catch (err) {
      setError(callableErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // Ref guard: React StrictMode runs effects twice in development; request one code only.
  const requested = useRef(false);
  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    void request();
  }, []);

  const remaining = pairing ? Math.max(0, pairing.expiresAt - now) : 0;
  const expired = pairing !== null && remaining === 0;
  const mmss = `${Math.floor(remaining / 60000)}:${String(Math.floor((remaining % 60000) / 1000)).padStart(2, '0')}`;

  return (
    <Sheet title="Pair a wall tablet" open onClose={onClose}>
      <ol className="mb-4 space-y-1 text-sm text-slate-300">
        <li>1. On the tablet, open <span className="font-mono text-amber-200">{window.location.host}/kiosk/setup</span></li>
        <li>2. Enter this code:</li>
      </ol>
      {busy && !pairing && (
        <p className="flex items-center justify-center gap-2 py-8 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Getting a code…</p>
      )}
      {pairing && (
        <div className="space-y-2 text-center">
          <p className={`font-mono text-5xl font-semibold tracking-[0.25em] ${expired ? 'text-slate-600 line-through' : 'text-amber-300'}`} data-testid="pairing-code">
            {pairing.code}
          </p>
          <p className="text-sm text-slate-400">{expired ? 'This code has expired.' : `Expires in ${mmss}`}</p>
        </div>
      )}
      <div className="mt-4 space-y-3">
        <ErrorText>{error}</ErrorText>
        {(expired || error) && (
          <button type="button" className={primaryButtonClass} disabled={busy} onClick={() => void request()}>
            Get a new code
          </button>
        )}
        <p className="text-xs text-slate-500">Codes work once and last 10 minutes. The tablet signs in as the household’s wall display, not as you.</p>
      </div>
    </Sheet>
  );
}

export default function WallTabletSettings() {
  const { property, members, activePropertyId } = useProperty();
  const { showError } = useToast();
  const now = useNow();
  const [pairOpen, setPairOpen] = useState(false);
  const [kiosks, setKiosks] = useState<KioskRecord[]>([]);

  useEffect(() => {
    if (!activePropertyId) return;
    return onSnapshot(
      collection(db, 'properties', activePropertyId, 'kiosks'),
      (snap) => setKiosks(snap.docs.map((d) => d.data() as KioskRecord).sort((a, b) => b.pairedAt - a.pairedAt)),
      () => setKiosks([]),
    );
  }, [activePropertyId]);

  if (!property || !activePropertyId) return null;
  const pid = activePropertyId;
  const s = property.kioskSettings;
  const save = (patch: Partial<PropertyDoc['kioskSettings']>) => fireAndReport(updateKioskSettings(db, pid, patch), showError, 'Couldn’t save wall settings.');
  const toggleWidget = (w: Widget) =>
    save({ enabledWidgets: s.enabledWidgets.includes(w) ? s.enabledWidgets.filter((x) => x !== w) : [...s.enabledWidgets, w] });
  const nameOf = (uid: string) => members.find((m) => m.uid === uid)?.displayName ?? 'an admin';

  return (
    <section className="space-y-4 rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
      <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Wall tablet</h2>
      <button type="button" className={primaryButtonClass} onClick={() => setPairOpen(true)}>
        <MonitorSmartphone className="h-5 w-5" aria-hidden /> Pair a wall tablet
      </button>

      {kiosks.length > 0 && (
        <ul className="space-y-2" aria-label="Paired tablets">
          {kiosks.map((k) => (
            <li key={k.uid} className="flex items-center gap-3 rounded-xl bg-slate-950 p-3 ring-1 ring-slate-800" data-testid="paired-tablet">
              <MonitorSmartphone className="h-5 w-5 shrink-0 text-slate-400" aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{k.label}</p>
                <p className="text-xs text-slate-500">Paired {formatRelative(k.pairedAt, now)} by {nameOf(k.pairedByUid)}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (confirm('Unpair this tablet? It will stop showing household info immediately.')) fireAndReport(unpairKiosk(db, pid, k.uid), showError, 'Couldn’t unpair.');
                }}
                className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-red-300 hover:bg-red-500/10"
              >
                <Trash2 className="h-4 w-4" aria-hidden /> Unpair
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-3 border-t border-slate-800 pt-4">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Hide money amounts
            <span className="block text-xs text-slate-500">The next bill shows without its amount</span>
          </span>
          <input type="checkbox" className="h-5 w-5 accent-amber-400" checked={s.maskFinancialAmounts} onChange={(e) => save({ maskFinancialAmounts: e.target.checked })} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Let the wall set anyone’s status
            <span className="block text-xs text-slate-500">Tap a person on the tablet to mark them home or out</span>
          </span>
          <input type="checkbox" className="h-5 w-5 accent-amber-400" checked={s.allowPresenceOverrideOnWall} onChange={(e) => save({ allowPresenceOverrideOnWall: e.target.checked })} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Dim to clock after</span>
          <select
            className="rounded-lg bg-slate-800 px-2 py-1.5 ring-1 ring-slate-700"
            value={s.idleScreensaverSeconds}
            onChange={(e) => save({ idleScreensaverSeconds: Number(e.target.value) })}
            aria-label="Idle screensaver delay"
          >
            {[...new Set([...IDLE_OPTIONS, s.idleScreensaverSeconds])].sort((a, b) => a - b).map((sec) => (
              <option key={sec} value={sec}>{sec < 60 ? `${sec} s` : `${sec / 60} min`}</option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend className="mb-2 text-sm">Show on the wall</legend>
          <div className="flex flex-wrap gap-2">
            {WIDGETS.map((w) => {
              const on = s.enabledWidgets.includes(w.id);
              return (
                <button
                  key={w.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleWidget(w.id)}
                  className={`rounded-full px-3 py-1.5 text-sm ring-1 ${on ? 'bg-amber-400/10 text-amber-100 ring-amber-400' : 'bg-slate-800 text-slate-400 ring-slate-700'}`}
                >
                  {w.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      </div>

      {pairOpen && <PairSheet propertyId={pid} onClose={() => setPairOpen(false)} />}
    </section>
  );
}
