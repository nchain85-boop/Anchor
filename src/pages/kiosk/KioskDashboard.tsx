// Wall-tablet dashboard (CLAUDE.md §8.1): zero-scroll 12×6 grid for 1280×800+ landscape.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Anchor, CloudOff, MonitorX } from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import { addShoppingItem, fireAndReport, logPetFed, reAddItem, setPresence, setPurchased } from '../../lib/householdActions';
import { completeChore, categorizeChores } from '../../lib/choreEngine';
import { formatClock, formatDueLabel } from '../../lib/format';
import { canPostNote } from '../../lib/permissions';
import { resolveEffectivePresence } from '../../lib/presenceEngine';
import { exitKioskMode, setKioskDevice } from '../../lib/kioskService';
import type { ChoreDoc, KioskNextBillDoc, MemberDoc, ShoppingItemDoc } from '../../types/schema';
import { Avatar, FullScreenSpinner } from '../../components/shared/ui';
import { useNow, useOnline, useToast } from '../../components/shared/feedback';
import { UNDO_MS, useDeferredCompletions } from '../../components/shared/useDeferredCompletions';
import { useIdle, useLongPress, useWakeLock } from '../../components/kiosk/hooks';
import { ChoresPanel, MemberPicker, Modal, NextBillPanel, NotesPanel, Panel, PresenceModal, PresencePill, ShoppingPanel, shortName } from '../../components/kiosk/widgets';
import { SmartHomeTiles } from '../../components/shared/SmartHomeTiles';

function formatDate(now: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(now);
}

function UnpairedScreen() {
  const navigate = useNavigate();
  return (
    <main className="flex h-[100dvh] flex-col items-center justify-center gap-6 p-8 text-center">
      <MonitorX className="h-16 w-16 text-slate-500" aria-hidden />
      <h1 className="text-4xl font-semibold">This tablet isn’t paired any more</h1>
      <p className="max-w-lg text-xl text-slate-400">An admin removed it from the household. Pair it again with a new code from Settings on their phone.</p>
      <button
        type="button"
        className="rounded-2xl bg-amber-400 px-8 py-4 text-xl font-semibold text-slate-950"
        onClick={async () => {
          await exitKioskMode();
          // exitKioskMode clears wall mode; this device is still meant to be a wall tablet.
          setKioskDevice(true);
          navigate('/kiosk/setup', { replace: true });
        }}
      >
        Pair again
      </button>
    </main>
  );
}

function IdleOverlay({ members, nextChore, now, timeZone, onWake }: { members: MemberDoc[]; nextChore: ChoreDoc | undefined; now: number; timeZone: string; onWake(): void }) {
  const assignee = members.find((m) => m.uid === nextChore?.currentAssigneeUid);
  return (
    <button
      type="button"
      onClick={onWake}
      className="fixed inset-0 z-50 flex animate-[fadein_1.2s_ease] flex-col items-center justify-center gap-6 bg-black text-slate-300"
      aria-label="Wake screen"
      data-testid="idle-overlay"
    >
      <p className="text-[9rem] font-extralight leading-none tabular-nums text-slate-200">{formatClock(now, timeZone)}</p>
      <p className="text-3xl text-slate-500">{formatDate(now, timeZone)}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-6">
        {members.map((m) => {
          const p = resolveEffectivePresence(m, now);
          return (
            <div key={m.uid} className={`flex items-center gap-3 ${p.status === 'home' ? '' : 'opacity-40'}`}>
              <Avatar member={m} size={44} />
              <span className="text-left text-xl">
                {shortName(m)}
                <span className="block text-base text-slate-500">{p.label}</span>
              </span>
            </div>
          );
        })}
      </div>
      {nextChore && (
        <p className="mt-6 text-2xl text-slate-500">
          Next: <span className="text-slate-300">{nextChore.title}</span> · {formatDueLabel(nextChore.dueAt, now, timeZone)}
          {assignee && ` · ${shortName(assignee)}`}
        </p>
      )}
    </button>
  );
}

export default function KioskDashboard() {
  const { property, members, chores, shoppingItems, notes, smartHome, capabilities, pending, loading, error, activePropertyId } = useProperty();
  const { user } = useAuth();
  const { showToast, showError } = useToast();
  const navigate = useNavigate();
  const online = useOnline();
  const now = useNow(15_000);
  useWakeLock();
  const [idle, wake] = useIdle(property?.kioskSettings.idleScreensaverSeconds ?? 120);
  const { overrides, schedule, undo } = useDeferredCompletions(activePropertyId);
  const [presenceFor, setPresenceFor] = useState<MemberDoc | null>(null);
  const [pickerFor, setPickerFor] = useState<ChoreDoc | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [bill, setBill] = useState<KioskNextBillDoc | null>(null);
  const exitPress = useLongPress(() => setConfirmExit(true));

  // Watch this tablet's own pairing record: when an admin unpairs it, lock the screen now
  // (existing listeners aren't cancelled by rule changes until they next re-query).
  const [unpaired, setUnpaired] = useState(false);
  useEffect(() => {
    if (!activePropertyId || !user) return;
    return onSnapshot(
      doc(db, 'properties', activePropertyId, 'kiosks', user.uid),
      (snap) => {
        if (!snap.exists() && !snap.metadata.fromCache) setUnpaired(true);
      },
      (err) => err.code === 'permission-denied' && setUnpaired(true),
    );
  }, [activePropertyId, user]);

  const showBill = capabilities?.viewUtilities === 'next_due';
  useEffect(() => {
    setBill(null);
    if (!activePropertyId || !showBill) return;
    return onSnapshot(
      doc(db, 'properties', activePropertyId, 'kioskSummary', 'nextBill'),
      (snap) => setBill(snap.exists() ? (snap.data() as KioskNextBillDoc) : null),
      () => setBill(null),
    );
  }, [activePropertyId, showBill]);

  if (unpaired || error?.code === 'permission-denied') return <UnpairedScreen />;
  if (loading || !property || !capabilities || !activePropertyId || !user) {
    return <FullScreenSpinner label={error ? 'Can’t reach Anchor — retrying…' : 'Loading…'} />;
  }

  const pid = activePropertyId;
  const tz = property.timezone;
  const widgets = new Set(property.kioskSettings.enabledWidgets);
  const activeChores = chores.map((c) => overrides[c.id] ?? c).filter((c) => !c.isArchived);
  const { overdue, dueToday, upcoming } = categorizeChores(activeChores, now, tz);
  const nextChore = [...overdue, ...dueToday, ...upcoming][0];
  const nameOf = (uid: string | null | undefined) => {
    const m = members.find((x) => x.uid === uid);
    return m ? shortName(m) : 'someone';
  };
  const pendingCount = pending.chores.size + pending.shoppingItems.size + pending.notes.size;

  function completeAs(chore: ChoreDoc, uid: string) {
    schedule(completeChore(chore, uid, Date.now(), tz));
    showToast({ message: `${chore.title} — done by ${nameOf(uid)}`, action: { label: 'Undo', onClick: () => undo(chore.id) }, durationMs: UNDO_MS });
  }
  function onComplete(chore: ChoreDoc) {
    // One tap when someone is assigned; otherwise ask who did it.
    if (chore.currentAssigneeUid && members.some((m) => m.uid === chore.currentAssigneeUid)) completeAs(chore, chore.currentAssigneeUid);
    else setPickerFor(chore);
  }
  function tick(item: ShoppingItemDoc) {
    fireAndReport(setPurchased(db, pid, user!.uid, item, true), showError);
    showToast({
      message: `Ticked off ${item.name}`,
      action: { label: 'Undo', onClick: () => fireAndReport(setPurchased(db, pid, user!.uid, item, false), showError) },
    });
  }

  return (
    <div className="grid h-[100dvh] w-screen select-none grid-cols-12 grid-rows-6 gap-4 overflow-hidden bg-slate-950 p-5 text-slate-50" data-testid="kiosk">
      {/* ---------------- top bar */}
      <header className="col-span-12 row-span-1 flex min-h-0 items-center gap-6 rounded-3xl bg-slate-900/80 px-6 ring-1 ring-slate-800">
        <div className="flex shrink-0 items-center gap-4" {...exitPress}>
          <Anchor className="h-9 w-9 text-amber-400" aria-hidden />
          <div>
            <p className="text-5xl font-light leading-none tabular-nums" data-testid="kiosk-clock">{formatClock(now, tz)}</p>
            <p className="mt-1 text-lg text-slate-400">
              {formatDate(now, tz)} · <span className="text-slate-300">{property.name}</span>
            </p>
          </div>
        </div>
        {widgets.has('presence') && (
          <div className="flex min-w-0 flex-1 items-center justify-end gap-3 overflow-hidden" aria-label="Who's home">
            {members.map((m) => (
              <PresencePill key={m.uid} member={m} now={now} onClick={capabilities.updateOthersPresence ? () => setPresenceFor(m) : undefined} />
            ))}
          </div>
        )}
        {(!online || pendingCount > 0) && (
          <span className="flex shrink-0 items-center gap-2 rounded-full bg-amber-500/15 px-4 py-2 text-base text-amber-200 ring-1 ring-amber-500/40" role="status">
            <CloudOff className="h-5 w-5" aria-hidden />
            {online ? 'Syncing…' : 'Offline'}
          </span>
        )}
      </header>

      {/* ---------------- left: chores */}
      <div className="col-span-4 row-span-5 min-h-0">
        {widgets.has('chores') && <ChoresPanel chores={activeChores} members={members} now={now} timeZone={tz} onComplete={onComplete} />}
      </div>

      {/* ---------------- centre: shopping */}
      <div className="col-span-4 row-span-5 min-h-0">
        {widgets.has('shopping') && (
          <ShoppingPanel
            items={shoppingItems}
            pendingIds={pending.shoppingItems}
            onAdd={(name, quantity) => fireAndReport(addShoppingItem(db, pid, user.uid, shoppingItems, { name, quantity }), showError)}
            onTick={tick}
            onReAdd={(item) => {
              fireAndReport(reAddItem(db, pid, user.uid, item), showError);
              showToast({ message: `Added ${item.name}` });
            }}
          />
        )}
      </div>

      {/* ---------------- right: smart home, notes, next bill */}
      <div className="col-span-4 row-span-5 flex min-h-0 flex-col gap-4">
        {widgets.has('smartHome') && smartHome.length > 0 && (
          <Panel title="Home controls" className="shrink-0">
            <SmartHomeTiles entities={smartHome} capabilities={capabilities} propertyId={pid} size="wall" max={6} />
          </Panel>
        )}
        {widgets.has('notes') && (
          <NotesPanel
            className="flex-1"
            notes={notes}
            members={members}
            now={now}
            canLogPet={canPostNote(capabilities, 'pet_log')}
            onLogFed={(uid) => {
              fireAndReport(logPetFed(db, pid, notes, user.uid, nameOf(uid), tz), showError);
              showToast({ message: `Logged — fed by ${nameOf(uid)}` });
            }}
          />
        )}
        {widgets.has('utilities') && showBill && (
          <NextBillPanel bill={bill} now={now} timeZone={tz} currency={property.currency} showAmount={capabilities.showFinancialAmounts} />
        )}
      </div>

      {presenceFor && (
        <PresenceModal
          member={members.find((m) => m.uid === presenceFor.uid) ?? presenceFor}
          now={now}
          onClose={() => setPresenceFor(null)}
          onSet={(status) => {
            const m = members.find((x) => x.uid === presenceFor.uid) ?? presenceFor;
            fireAndReport(setPresence(db, pid, m, { status, source: 'manual' }), showError, 'Couldn’t update status.');
            setPresenceFor(null);
          }}
        />
      )}
      {pickerFor && (
        <MemberPicker
          title={`Who did “${pickerFor.title}”?`}
          members={members}
          onClose={() => setPickerFor(null)}
          onPick={(uid) => {
            completeAs(pickerFor, uid);
            setPickerFor(null);
          }}
        />
      )}
      {confirmExit && (
        <Modal title="Exit wall mode?" onClose={() => setConfirmExit(false)}>
          <p className="mb-6 text-lg text-slate-300">This signs the tablet out. To use it as a wall display again you’ll need a new pairing code.</p>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" className="rounded-2xl bg-slate-800 py-4 text-xl ring-1 ring-slate-700" onClick={() => setConfirmExit(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="rounded-2xl bg-red-500 py-4 text-xl font-semibold text-white"
              onClick={async () => {
                await exitKioskMode();
                navigate('/onboarding', { replace: true });
              }}
            >
              Exit
            </button>
          </div>
        </Modal>
      )}
      {idle && <IdleOverlay members={members} nextChore={nextChore} now={now} timeZone={tz} onWake={wake} />}
    </div>
  );
}
