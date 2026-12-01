import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BedDouble, Briefcase, ChevronRight, DoorOpen, House, Megaphone, PawPrint, Pencil, Plus, Wifi } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import { fireAndReport, logPetFed, newDocId, saveNote, deleteNote, setPresence } from '../../lib/householdActions';
import { resolveEffectivePresence } from '../../lib/presenceEngine';
import { categorizeChores } from '../../lib/choreEngine';
import { findPetLog, pinnedNotes, sortNotes } from '../../lib/notesEngine';
import { formatRelative, formatUntil } from '../../lib/format';
import { canPostNote } from '../../lib/permissions';
import { HOUR_MS } from '../../lib/time';
import type { MemberDoc, NoteDoc, PresenceStatus } from '../../types/schema';
import { Avatar, PresenceBadge, inputClass, primaryButtonClass, secondaryButtonClass } from '../../components/shared/ui';
import { Sheet, useNow, useToast } from '../../components/shared/feedback';
import { SmartHomeTiles } from '../../components/shared/SmartHomeTiles';

const STATUS_OPTIONS: Array<{ status: PresenceStatus; label: string; Icon: typeof House; active: string }> = [
  { status: 'home', label: 'I’m Home', Icon: House, active: 'bg-emerald-500 text-slate-950' },
  { status: 'away', label: 'Heading Out', Icon: DoorOpen, active: 'bg-slate-200 text-slate-950' },
  { status: 'busy', label: 'WFH / Busy', Icon: Briefcase, active: 'bg-amber-400 text-slate-950' },
  { status: 'sleeping', label: 'Sleeping', Icon: BedDouble, active: 'bg-indigo-400 text-slate-950' },
];

const AWAY_DURATIONS = [
  { label: '1 h', ms: HOUR_MS },
  { label: '2 h', ms: 2 * HOUR_MS },
  { label: '4 h', ms: 4 * HOUR_MS },
  { label: 'All day', ms: 12 * HOUR_MS },
];

const NOTE_ICONS: Record<NoteDoc['type'], typeof Megaphone> = {
  announcement: Megaphone,
  pet_log: PawPrint,
  wifi_guest: Wifi,
  emergency: AlertTriangle,
};

// ---------------------------------------------------------------- presence
function PresenceCard({ me, timeZone }: { me: MemberDoc; timeZone: string }) {
  const { activePropertyId } = useProperty();
  const { showError } = useToast();
  const now = useNow();
  const effective = resolveEffectivePresence(me, now);
  const [note, setNote] = useState(me.presence.note ?? '');
  const [noteDirty, setNoteDirty] = useState(false);

  function update(status: PresenceStatus, opts: { durationMs?: number; note?: string } = {}) {
    if (!activePropertyId) return;
    fireAndReport(
      setPresence(db, activePropertyId, me, { status, source: 'manual', note: opts.note ?? (status === effective.status ? note : ''), durationMs: opts.durationMs }),
      showError,
      'Couldn’t update your status.',
    );
    if (opts.note === undefined && status !== effective.status) setNote('');
    setNoteDirty(false);
  }

  function saveNoteText(e: FormEvent) {
    e.preventDefault();
    // Keep the current expiry (e.g. "back in 2 h") when only the note changes.
    const remaining = !effective.isStale && me.presence.source === 'manual' && me.presence.expiresAt ? me.presence.expiresAt - Date.now() : 0;
    update(effective.status === 'unknown' ? 'home' : effective.status, { note, durationMs: remaining > 0 ? remaining : undefined });
  }

  const expires = me.presence.expiresAt;
  return (
    <section className="rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800" aria-labelledby="my-status">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 id="my-status" className="text-sm font-medium uppercase tracking-wide text-slate-400">My status</h2>
        <p className="text-xs text-slate-500">
          {effective.isStale ? 'expired — tap to update' : expires ? `until ${formatUntil(expires, now, timeZone)}` : ''}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {STATUS_OPTIONS.map(({ status, label, Icon, active }) => {
          const selected = effective.status === status;
          return (
            <button
              key={status}
              type="button"
              aria-pressed={selected}
              onClick={() => update(status)}
              className={`flex min-h-[64px] items-center gap-3 rounded-xl px-4 text-left text-base font-semibold transition active:scale-[0.98] ${
                selected ? active : 'bg-slate-800 text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700'
              }`}
            >
              <Icon className="h-6 w-6 shrink-0" aria-hidden />
              {label}
            </button>
          );
        })}
      </div>

      {effective.status === 'away' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-400">Back in</span>
          {AWAY_DURATIONS.map((d) => (
            <button
              key={d.label}
              type="button"
              onClick={() => update('away', { durationMs: d.ms, note })}
              className="rounded-full bg-slate-800 px-3 py-1.5 ring-1 ring-slate-700 hover:bg-slate-700"
            >
              {d.label}
            </button>
          ))}
        </div>
      )}

      <form className="mt-3 flex gap-2" onSubmit={saveNoteText}>
        <input
          className={`${inputClass} py-2.5`}
          value={note}
          maxLength={80}
          placeholder="Add a note, e.g. back at 7pm"
          aria-label="Status note"
          onChange={(e) => {
            setNote(e.target.value);
            setNoteDirty(true);
          }}
        />
        {noteDirty && (
          <button type="submit" className="shrink-0 rounded-xl bg-amber-400 px-4 font-semibold text-slate-950">
            Save
          </button>
        )}
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- notes
function NoteEditor({ note, onClose }: { note: NoteDoc | 'new'; onClose(): void }) {
  const { activePropertyId } = useProperty();
  const { user } = useAuth();
  const { showError } = useToast();
  const existing = note === 'new' ? null : note;
  const [type, setType] = useState<NoteDoc['type']>(existing?.type ?? 'announcement');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [pinned, setPinned] = useState(existing?.isPinnedToKiosk ?? true);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activePropertyId || !user) return;
    const id = existing?.id ?? newDocId(db);
    fireAndReport(
      saveNote(db, activePropertyId, { id, type, title: title.trim(), body: body.trim(), isPinnedToKiosk: pinned, updatedByUid: user.uid, updatedAt: Date.now() }),
      showError,
      'Couldn’t save the note.',
    );
    onClose();
  }

  return (
    <form className="space-y-4" onSubmit={onSubmit}>
      <div className="grid grid-cols-4 gap-2">
        {(Object.keys(NOTE_ICONS) as NoteDoc['type'][]).map((t) => {
          const Icon = NOTE_ICONS[t];
          const label = { announcement: 'Notice', pet_log: 'Pet', wifi_guest: 'Wi-Fi', emergency: 'Urgent' }[t];
          return (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={`flex flex-col items-center gap-1 rounded-xl py-3 text-xs ring-1 ${type === t ? 'bg-amber-400/10 text-amber-200 ring-amber-400' : 'bg-slate-800 text-slate-300 ring-slate-700'}`}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </button>
          );
        })}
      </div>
      <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} placeholder="Title" aria-label="Title" />
      <textarea className={`${inputClass} min-h-[120px]`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder="Details" aria-label="Details" />
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" className="h-5 w-5 accent-amber-400" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        Pin to the wall tablet and home screen
      </label>
      <button type="submit" className={primaryButtonClass}>Save note</button>
      {existing && (
        <button
          type="button"
          className={`${secondaryButtonClass} text-red-300`}
          onClick={() => {
            if (!activePropertyId) return;
            fireAndReport(deleteNote(db, activePropertyId, existing), showError, 'Couldn’t delete the note.');
            onClose();
          }}
        >
          Delete note
        </button>
      )}
    </form>
  );
}

function NotesSection({ timeZone }: { timeZone: string }) {
  const { notes, members, me, capabilities, activePropertyId } = useProperty();
  const { user, displayName } = useAuth();
  const { showError, showToast } = useToast();
  const now = useNow();
  const [editing, setEditing] = useState<NoteDoc | 'new' | null>(null);
  const [showAll, setShowAll] = useState(false);
  const canPost = capabilities ? canPostNote(capabilities, 'announcement') : false;
  const canLogPet = capabilities ? canPostNote(capabilities, 'pet_log') : false;
  const petLog = findPetLog(notes);
  const list = (showAll ? sortNotes(notes) : pinnedNotes(notes)).filter((n) => n.id !== petLog?.id);
  const nameOf = (uid: string) => members.find((m) => m.uid === uid)?.nickname ?? members.find((m) => m.uid === uid)?.displayName ?? 'Wall tablet';

  function logFed() {
    if (!activePropertyId || !user) return;
    fireAndReport(logPetFed(db, activePropertyId, notes, user.uid, me?.nickname || displayName, timeZone), showError, 'Couldn’t log feeding.');
    showToast({ message: 'Logged — thanks!' });
  }

  return (
    <section aria-labelledby="notes-heading" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 id="notes-heading" className="text-sm font-medium uppercase tracking-wide text-slate-400">
          {showAll ? 'All notes' : 'Pinned notes'}
        </h2>
        <div className="flex items-center gap-1">
          <button type="button" className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:text-slate-200" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Pinned only' : 'Show all'}
          </button>
          {canPost && (
            <button type="button" onClick={() => setEditing('new')} className="rounded-lg p-1.5 text-amber-300 hover:bg-slate-800" aria-label="Add note">
              <Plus className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      {(petLog || canLogPet) && (
        <div className="flex items-center gap-3 rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
          <PawPrint className="h-6 w-6 shrink-0 text-amber-300" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{petLog?.title ?? 'Pet feeding'}</p>
            <p className="truncate text-sm text-slate-400" data-testid="pet-log">
              {petLog ? `${petLog.body} · ${formatRelative(petLog.updatedAt, now)}` : 'Not logged yet'}
            </p>
          </div>
          {canLogPet && (
            <button type="button" onClick={logFed} className="shrink-0 rounded-xl bg-amber-400 px-3 py-2.5 text-sm font-semibold text-slate-950">
              Log fed now
            </button>
          )}
        </div>
      )}

      {list.length === 0 && <p className="rounded-2xl bg-slate-900/50 p-4 text-sm text-slate-500 ring-1 ring-slate-800">No notes yet.</p>}
      <ul className="space-y-2">
        {list.map((n) => {
          const Icon = NOTE_ICONS[n.type];
          return (
            <li key={n.id}>
              <button
                type="button"
                disabled={!canPost}
                onClick={() => setEditing(n)}
                className={`w-full rounded-2xl p-4 text-left ring-1 ${n.type === 'emergency' ? 'bg-red-500/10 ring-red-500/40' : 'bg-slate-900 ring-slate-800'} ${canPost ? 'hover:ring-slate-600' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${n.type === 'emergency' ? 'text-red-300' : 'text-slate-400'}`} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{n.title}</p>
                    {n.body && <p className="mt-1 whitespace-pre-line break-words text-sm text-slate-300">{n.body}</p>}
                    <p className="mt-2 text-xs text-slate-500">{nameOf(n.updatedByUid)} · {formatRelative(n.updatedAt, now)}</p>
                  </div>
                  {canPost && <Pencil className="h-4 w-4 shrink-0 text-slate-600" aria-hidden />}
                </div>
              </button>
            </li>
          );
        })}
      </ul>

      <Sheet title={editing === 'new' ? 'New note' : 'Edit note'} open={editing !== null} onClose={() => setEditing(null)}>
        {editing && <NoteEditor note={editing} onClose={() => setEditing(null)} />}
      </Sheet>
    </section>
  );
}

// ---------------------------------------------------------------- page
export default function MobileHome() {
  const { property, members, me, chores, shoppingItems, smartHome, capabilities, activePropertyId } = useProperty();
  const now = useNow();
  if (!property || !me) return null;
  const tz = property.timezone;

  const mine = chores.filter((c) => c.currentAssigneeUid === me.uid);
  const { overdue, dueToday } = categorizeChores(mine, now, tz);
  const toBuy = shoppingItems.filter((i) => !i.isPurchased).length;
  const others = members.filter((m) => m.uid !== me.uid);

  return (
    <div className="space-y-5">
      <PresenceCard me={me} timeZone={tz} />

      {others.length > 0 && (
        <section aria-labelledby="whos-home" className="rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
          <h2 id="whos-home" className="mb-3 text-sm font-medium uppercase tracking-wide text-slate-400">Who’s home</h2>
          <ul className="space-y-3" data-testid="member-list">
            {others.map((m) => (
              <li key={m.uid} className="flex items-center gap-3">
                <Avatar member={m} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{m.displayName}</p>
                  {m.presence.note && !resolveEffectivePresence(m, now).isStale && <p className="truncate text-xs text-slate-400">{m.presence.note}</p>}
                </div>
                <PresenceBadge member={m} nowMs={now} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid grid-cols-2 gap-3">
        <Link to="/m/chores" className="rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800 hover:ring-slate-600">
          <p className={`text-3xl font-semibold ${overdue.length ? 'text-red-300' : ''}`}>{overdue.length + dueToday.length}</p>
          <p className="flex items-center text-sm text-slate-400">
            my chores today <ChevronRight className="h-4 w-4" aria-hidden />
          </p>
          {overdue.length > 0 && <p className="mt-1 text-xs text-red-300">{overdue.length} overdue</p>}
        </Link>
        <Link to="/m/shopping" className="rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800 hover:ring-slate-600">
          <p className="text-3xl font-semibold">{toBuy}</p>
          <p className="flex items-center text-sm text-slate-400">
            on the list <ChevronRight className="h-4 w-4" aria-hidden />
          </p>
        </Link>
      </section>

      {capabilities && activePropertyId && smartHome.length > 0 && (
        <section aria-labelledby="smart-home-heading">
          <h2 id="smart-home-heading" className="mb-3 text-sm font-medium uppercase tracking-wide text-slate-400">Home controls</h2>
          <SmartHomeTiles entities={smartHome} capabilities={capabilities} propertyId={activePropertyId} />
        </section>
      )}

      <NotesSection timeZone={tz} />
    </div>
  );
}
