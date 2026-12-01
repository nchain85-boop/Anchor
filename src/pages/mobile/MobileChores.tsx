import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, CloudOff, Hand, Plus, Repeat, Star } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import { claimChoreAction, commitChoreCompletion, deleteChore, fireAndReport, newDocId, saveChore } from '../../lib/householdActions';
import { categorizeChores, claimChore, completeChore, nextAssignee } from '../../lib/choreEngine';
import { calendarDayDiff, formatDueLabel, formatRelative, fromDateTimeInputs, toDateTimeInputs } from '../../lib/format';
import { canCompleteChore, defaultAssignmentMode } from '../../lib/permissions';
import { addCalendarDays } from '../../lib/time';
import type { ChoreDoc, MemberDoc } from '../../types/schema';
import { Avatar, inputClass, primaryButtonClass, secondaryButtonClass } from '../../components/shared/ui';
import { Sheet, useNow, useToast } from '../../components/shared/feedback';

type View = 'mine' | 'all' | 'done';
const UNDO_MS = 5000;
const DONE_WINDOW_DAYS = 7;
const ROOMS = ['Kitchen', 'Bathroom', 'Living Room', 'Bedroom', 'Garden', 'Laundry', 'General'];
const RECURRENCE_LABELS: Record<ChoreDoc['recurrence'], string> = {
  once: 'Once',
  daily: 'Daily',
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
  interval_days: 'Every N days',
};

// ---------------------------------------------------------------- undoable completions
/**
 * Completions are applied optimistically and committed after the undo window.
 * Delaying the write (rather than writing then reverting) keeps undo within the
 * security rules — members may only record completions as themselves. Pending
 * completions are flushed immediately if the page is hidden or unmounted.
 */
function useDeferredCompletions(pid: string | null) {
  const [overrides, setOverrides] = useState<Record<string, ChoreDoc>>({});
  const timers = useRef(new Map<string, { after: ChoreDoc; timer: ReturnType<typeof setTimeout> }>());
  const { showError } = useToast();

  const commit = useCallback(
    (id: string) => {
      const entry = timers.current.get(id);
      if (!entry || !pid) return;
      clearTimeout(entry.timer);
      timers.current.delete(id);
      fireAndReport(commitChoreCompletion(db, pid, entry.after), showError, 'Couldn’t save that chore.');
      // Keep the override until the snapshot reflects the write, then drop it.
      setTimeout(() => setOverrides(({ [id]: _drop, ...rest }) => rest), 1500);
    },
    [pid, showError],
  );

  const flushAll = useCallback(() => [...timers.current.keys()].forEach(commit), [commit]);

  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flushAll();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flushAll);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flushAll);
      flushAll();
    };
  }, [flushAll]);

  function schedule(after: ChoreDoc) {
    setOverrides((o) => ({ ...o, [after.id]: after }));
    timers.current.set(after.id, { after, timer: setTimeout(() => commit(after.id), UNDO_MS) });
  }

  function undo(id: string) {
    const entry = timers.current.get(id);
    if (entry) clearTimeout(entry.timer);
    timers.current.delete(id);
    setOverrides(({ [id]: _drop, ...rest }) => rest);
  }

  return { overrides, schedule, undo };
}

// ---------------------------------------------------------------- chore card
function ChoreCard({
  chore,
  members,
  now,
  timeZone,
  pending,
  canComplete,
  canClaim,
  canEdit,
  onComplete,
  onClaim,
  onEdit,
}: {
  chore: ChoreDoc;
  members: MemberDoc[];
  now: number;
  timeZone: string;
  pending: boolean;
  canComplete: boolean;
  canClaim: boolean;
  canEdit: boolean;
  onComplete(): void;
  onClaim(): void;
  onEdit(): void;
}) {
  const assignee = members.find((m) => m.uid === chore.currentAssigneeUid);
  const overdue = calendarDayDiff(chore.dueAt, now, timeZone) < 0;
  const next = chore.assignmentMode === 'rotate' && chore.assigneeOrder.length > 1 ? members.find((m) => m.uid === nextAssignee(chore.assigneeOrder, chore.currentAssigneeUid)) : undefined;

  return (
    <li className={`flex min-h-[72px] items-center gap-3 rounded-2xl bg-slate-900 p-3 ring-1 ${overdue ? 'ring-red-500/40' : 'ring-slate-800'}`} data-testid="chore-card">
      <button type="button" disabled={!canEdit} onClick={onEdit} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="rounded-full p-0.5 ring-2" style={{ ['--tw-ring-color' as string]: assignee?.avatarColor ?? '#475569' }}>
          {assignee ? (
            <Avatar member={assignee} size={36} />
          ) : (
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-800 text-slate-400"><Hand className="h-4 w-4" aria-hidden /></span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{chore.title}</span>
          <span className="block truncate text-xs text-slate-400">
            <span className={overdue ? 'font-medium text-red-300' : ''}>{formatDueLabel(chore.dueAt, now, timeZone)}</span>
            {' · '}
            {chore.room}
            {assignee ? ` · ${assignee.nickname || assignee.displayName}` : ' · up for grabs'}
            {next && ` → ${next.nickname || next.displayName}`}
          </span>
        </span>
        {pending && <CloudOff className="h-4 w-4 shrink-0 text-amber-300" aria-label="Waiting to sync" />}
      </button>
      {canClaim ? (
        <button type="button" onClick={onClaim} className="shrink-0 rounded-xl bg-slate-800 px-3 py-2.5 text-sm font-semibold ring-1 ring-slate-600 hover:bg-slate-700">
          Claim
        </button>
      ) : (
        canComplete && (
          <button
            type="button"
            onClick={onComplete}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-800 ring-2 ring-emerald-500/60 transition hover:bg-emerald-500 hover:text-slate-950 active:scale-90"
            aria-label={`Mark ${chore.title} done`}
          >
            <Check className="h-6 w-6" strokeWidth={3} />
          </button>
        )
      )}
    </li>
  );
}

// ---------------------------------------------------------------- editor
function ChoreEditor({ chore, onClose }: { chore: ChoreDoc | 'new'; onClose(): void }) {
  const { property, members, activePropertyId } = useProperty();
  const { showError } = useToast();
  const tz = property!.timezone;
  const existing = chore === 'new' ? null : chore;
  const initialDue = existing?.dueAt ?? addCalendarDays(Date.now(), 1, tz);
  const inputs = toDateTimeInputs(initialDue, tz);

  const [title, setTitle] = useState(existing?.title ?? '');
  const [room, setRoom] = useState(existing?.room ?? 'Kitchen');
  const [recurrence, setRecurrence] = useState<ChoreDoc['recurrence']>(existing?.recurrence ?? 'weekly');
  const [intervalDays, setIntervalDays] = useState(existing?.intervalDays ?? 3);
  const [mode, setMode] = useState<ChoreDoc['assignmentMode']>(existing?.assignmentMode ?? defaultAssignmentMode(property!.mode));
  const [order, setOrder] = useState<string[]>(existing?.assigneeOrder.filter((u) => members.some((m) => m.uid === u)) ?? members.map((m) => m.uid));
  const [date, setDate] = useState(inputs.date);
  const [time, setTime] = useState(inputs.time);
  const [points, setPoints] = useState(existing?.points ?? 1);

  function toggleMember(uid: string) {
    setOrder((o) => (o.includes(uid) ? o.filter((u) => u !== uid) : [...o, uid]));
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activePropertyId) return;
    const dueAt = fromDateTimeInputs(date, time, tz);
    if (dueAt === null) return;
    const keepCurrent = existing?.currentAssigneeUid && order.includes(existing.currentAssigneeUid) ? existing.currentAssigneeUid : null;
    const doc: ChoreDoc = {
      ...(existing ?? {}),
      id: existing?.id ?? newDocId(db),
      title: title.trim(),
      room,
      recurrence,
      intervalDays: recurrence === 'interval_days' ? Math.max(1, Math.min(365, Math.round(intervalDays))) : undefined,
      assignmentMode: mode,
      assigneeOrder: order,
      currentAssigneeUid: mode === 'claimable' ? (existing?.assignmentMode === 'claimable' ? keepCurrent : null) : (keepCurrent ?? order[0] ?? null),
      dueAt,
      points,
      isArchived: false,
    };
    if (doc.intervalDays === undefined) delete doc.intervalDays;
    fireAndReport(saveChore(db, activePropertyId, doc), showError, 'Couldn’t save the chore.');
    onClose();
  }

  const segment = (active: boolean) => `rounded-lg py-2 text-sm font-medium ${active ? 'bg-slate-700 text-white' : 'text-slate-400'}`;

  return (
    <form className="space-y-4" onSubmit={onSubmit}>
      <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Take out the bins" aria-label="Chore" required maxLength={80} />
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1">
          <span className="text-sm text-slate-300">Room</span>
          <select className={inputClass} value={room} onChange={(e) => setRoom(e.target.value)}>
            {[...new Set([...ROOMS, room])].map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-sm text-slate-300">Repeats</span>
          <select className={inputClass} value={recurrence} onChange={(e) => setRecurrence(e.target.value as ChoreDoc['recurrence'])}>
            {(Object.keys(RECURRENCE_LABELS) as ChoreDoc['recurrence'][]).map((r) => <option key={r} value={r}>{RECURRENCE_LABELS[r]}</option>)}
          </select>
        </label>
      </div>
      {recurrence === 'interval_days' && (
        <label className="flex items-center gap-3">
          <span className="text-sm text-slate-300">Every</span>
          <input type="number" min={1} max={365} className={`${inputClass} w-24`} value={intervalDays} onChange={(e) => setIntervalDays(Number(e.target.value))} aria-label="Interval in days" />
          <span className="text-sm text-slate-300">days</span>
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1">
          <span className="text-sm text-slate-300">{existing ? 'Next due' : 'First due'}</span>
          <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label className="space-y-1">
          <span className="text-sm text-slate-300">Time</span>
          <input type="time" className={inputClass} value={time} onChange={(e) => setTime(e.target.value)} required />
        </label>
      </div>

      <div className="space-y-2">
        <span className="text-sm text-slate-300">Who does it?</span>
        <div className="grid grid-cols-3 rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800">
          {(['fixed', 'rotate', 'claimable'] as const).map((m) => (
            <button key={m} type="button" className={segment(mode === m)} onClick={() => setMode(m)} aria-pressed={mode === m}>
              {m === 'fixed' ? 'Same person' : m === 'rotate' ? 'Take turns' : 'Anyone'}
            </button>
          ))}
        </div>
        {mode !== 'claimable' && (
          <>
            <p className="text-xs text-slate-500">{mode === 'rotate' ? 'Tap people in turn order.' : 'The first person selected does it.'}</p>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => {
                const idx = order.indexOf(m.uid);
                return (
                  <button
                    key={m.uid}
                    type="button"
                    onClick={() => toggleMember(m.uid)}
                    aria-pressed={idx >= 0}
                    className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm ring-1 ${idx >= 0 ? 'bg-amber-400/10 ring-amber-400' : 'bg-slate-800 ring-slate-700'}`}
                  >
                    <Avatar member={m} size={28} />
                    {m.nickname || m.displayName}
                    {idx >= 0 && mode === 'rotate' && <span className="text-xs text-amber-300">#{idx + 1}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      <label className="flex items-center gap-3">
        <Star className="h-5 w-5 text-amber-300" aria-hidden />
        <span className="text-sm text-slate-300">Points</span>
        <input type="number" min={0} max={10} className={`${inputClass} w-20 py-2`} value={points} onChange={(e) => setPoints(Number(e.target.value))} aria-label="Points" />
      </label>

      <button type="submit" className={primaryButtonClass} disabled={!title.trim() || (mode !== 'claimable' && order.length === 0)}>
        {existing ? 'Save changes' : 'Add chore'}
      </button>
      {existing && (
        <button
          type="button"
          className={`${secondaryButtonClass} text-red-300`}
          onClick={() => {
            if (!activePropertyId) return;
            fireAndReport(deleteChore(db, activePropertyId, existing), showError, 'Couldn’t delete the chore.');
            onClose();
          }}
        >
          Delete chore
        </button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------- page
export default function MobileChores() {
  const { property, members, me, capabilities, chores, pending, activePropertyId } = useProperty();
  const { user } = useAuth();
  const { showToast, showError } = useToast();
  const now = useNow();
  const [view, setView] = useState<View>('mine');
  const [editing, setEditing] = useState<ChoreDoc | 'new' | null>(null);
  const { overrides, schedule, undo } = useDeferredCompletions(activePropertyId);

  const effective = useMemo(() => chores.map((c) => overrides[c.id] ?? c), [chores, overrides]);
  if (!property || !me || !capabilities || !user || !activePropertyId) return null;
  const tz = property.timezone;
  const pid = activePropertyId;
  const nameOf = (uid?: string | null) => {
    const m = members.find((x) => x.uid === uid);
    return m ? m.nickname || m.displayName : 'Someone';
  };

  function complete(chore: ChoreDoc) {
    const after = completeChore(chore, me!.uid, Date.now(), tz);
    schedule(after);
    const nextText = after.isArchived
      ? 'Done!'
      : `Done! Next: ${after.currentAssigneeUid ? nameOf(after.currentAssigneeUid) : 'anyone'}, ${formatDueLabel(after.dueAt, Date.now(), tz).toLowerCase()}`;
    showToast({ message: nextText, action: { label: 'Undo', onClick: () => undo(chore.id) }, durationMs: UNDO_MS });
  }

  function claim(chore: ChoreDoc) {
    if (!claimChore(chore, me!.uid)) return;
    fireAndReport(claimChoreAction(db, pid, chore, me!.uid), showError, 'Someone else may have claimed it first.');
  }

  const active = effective.filter((c) => !c.isArchived);
  const visible = view === 'mine' ? active.filter((c) => c.currentAssigneeUid === me.uid) : active;
  const grabs = view === 'mine' ? active.filter((c) => c.assignmentMode === 'claimable' && c.currentAssigneeUid === null) : [];
  const groups = categorizeChores(visible, now, tz);
  const done = effective
    .filter((c) => c.lastCompletedAt && now - c.lastCompletedAt < DONE_WINDOW_DAYS * 86_400_000)
    .sort((a, b) => (b.lastCompletedAt ?? 0) - (a.lastCompletedAt ?? 0));

  const card = (c: ChoreDoc) => (
    <ChoreCard
      key={c.id}
      chore={c}
      members={members}
      now={now}
      timeZone={tz}
      pending={pending.chores.has(c.id) || c.id in overrides}
      canComplete={canCompleteChore(capabilities, c)}
      canClaim={c.assignmentMode === 'claimable' && c.currentAssigneeUid === null && claimChore(c, me.uid) !== null && capabilities.completeChores !== 'none'}
      canEdit={capabilities.manageChoreRules}
      onComplete={() => complete(c)}
      onClaim={() => claim(c)}
      onEdit={() => setEditing(c)}
    />
  );

  const section = (title: string, list: ChoreDoc[], tone = '') =>
    list.length > 0 && (
      <section key={title}>
        <h2 className={`mb-2 text-sm font-medium uppercase tracking-wide ${tone || 'text-slate-400'}`}>
          {title} <span className="text-slate-600">· {list.length}</span>
        </h2>
        <ul className="space-y-2">{list.map(card)}</ul>
      </section>
    );

  const nothing = visible.length === 0 && grabs.length === 0;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 rounded-xl bg-slate-900 p-1 ring-1 ring-slate-800" role="tablist">
        {(['mine', 'all', 'done'] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={`rounded-lg py-2.5 text-sm font-medium ${view === v ? 'bg-slate-700 text-white' : 'text-slate-400'}`}
          >
            {v === 'mine' ? 'Mine' : v === 'all' ? 'All House' : 'Done'}
          </button>
        ))}
      </div>

      {view === 'done' ? (
        done.length === 0 ? (
          <p className="rounded-2xl bg-slate-900/50 p-6 text-center text-slate-400 ring-1 ring-slate-800">Nothing done this week yet.</p>
        ) : (
          <ul className="space-y-2">
            {done.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-2xl bg-slate-900 p-3 ring-1 ring-slate-800">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300"><Check className="h-5 w-5" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{c.title}</p>
                  <p className="truncate text-xs text-slate-400">
                    {nameOf(c.lastCompletedByUid)} · {formatRelative(c.lastCompletedAt!, now)}
                    {c.points ? ` · ${c.points} pt${c.points === 1 ? '' : 's'}` : ''}
                  </p>
                </div>
                {!c.isArchived && <Repeat className="h-4 w-4 text-slate-600" aria-label="Repeats" />}
              </li>
            ))}
          </ul>
        )
      ) : nothing ? (
        <p className="rounded-2xl bg-slate-900/50 p-6 text-center text-slate-400 ring-1 ring-slate-800">
          {view === 'mine' ? 'Nothing assigned to you. Enjoy!' : 'No chores yet.'}
        </p>
      ) : (
        <>
          {section('Overdue', groups.overdue, 'text-red-300')}
          {section('Today', groups.dueToday)}
          {section('Up for grabs', grabs)}
          {section('Coming up', groups.upcoming)}
        </>
      )}

      {capabilities.manageChoreRules && (
        <button
          type="button"
          onClick={() => setEditing('new')}
          className="fixed right-4 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow-lg shadow-black/40"
          style={{ bottom: 'calc(5.5rem + env(safe-area-inset-bottom))' }}
          aria-label="Add chore"
        >
          <Plus className="h-7 w-7" />
        </button>
      )}

      <Sheet title={editing === 'new' ? 'New chore' : 'Edit chore'} open={editing !== null} onClose={() => setEditing(null)}>
        {editing && <ChoreEditor chore={editing} onClose={() => setEditing(null)} />}
      </Sheet>
    </div>
  );
}
