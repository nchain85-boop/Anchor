// Wall-tablet widgets: large type, big touch targets, readable from across a room.
import { useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  BedDouble,
  Briefcase,
  Check,
  DoorOpen,
  Droplets,
  Flame,
  House,
  Landmark,
  Megaphone,
  PawPrint,
  Plus,
  Receipt,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type { ChoreDoc, KioskNextBillDoc, MemberDoc, NoteDoc, PresenceStatus, ShoppingItemDoc } from '../../types/schema';
import { categorizeChores } from '../../lib/choreEngine';
import { calendarDayDiff, formatDueLabel, formatRelative } from '../../lib/format';
import { resolveEffectivePresence } from '../../lib/presenceEngine';
import { CATEGORY_ORDER, parseQuickAdd, stapleSuggestions } from '../../lib/shoppingEngine';
import { findPetLog, pinnedNotes } from '../../lib/notesEngine';
import { Avatar } from '../shared/ui';

export const shortName = (m: Pick<MemberDoc, 'nickname' | 'displayName'>) => m.nickname || m.displayName.split(/\s+/)[0]!;

export function Panel({ title, count, children, className = '' }: { title: string; count?: number; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-h-0 flex-col rounded-3xl bg-slate-900/80 p-4 ring-1 ring-slate-800 ${className}`} aria-label={title}>
      <h2 className="mb-3 flex items-baseline gap-2 text-lg font-semibold uppercase tracking-wide text-slate-400">
        {title}
        {count !== undefined && <span className="text-slate-600">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 bg-black/70" aria-label="Close" onClick={onClose} />
      <div className="relative w-full max-w-xl rounded-3xl bg-slate-900 p-6 ring-1 ring-slate-700">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-2xl font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-xl p-3 text-slate-400 hover:bg-slate-800" aria-label="Close">
            <X className="h-7 w-7" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- who's home
const PILL_STYLES: Record<PresenceStatus, string> = {
  home: 'bg-emerald-500/15 ring-emerald-500/50 text-emerald-200',
  away: 'bg-slate-800 ring-slate-700 text-slate-300',
  sleeping: 'bg-indigo-500/15 ring-indigo-500/50 text-indigo-200',
  busy: 'bg-amber-500/15 ring-amber-500/50 text-amber-200',
  unknown: 'bg-slate-900 ring-slate-800 text-slate-500',
};

export function PresencePill({ member, now, onClick }: { member: MemberDoc; now: number; onClick?(): void }) {
  const p = resolveEffectivePresence(member, now);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`flex min-h-[56px] shrink-0 items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 ring-2 transition active:scale-95 ${PILL_STYLES[p.status]} ${p.status === 'away' || p.status === 'unknown' ? 'opacity-80' : ''}`}
      aria-label={`${member.displayName}: ${p.label}`}
      data-testid="presence-pill"
    >
      <Avatar member={member} size={44} />
      <span className="text-left leading-tight">
        <span className="block text-lg font-semibold text-slate-50">{shortName(member)}</span>
        <span className="block text-sm">{p.label}</span>
      </span>
    </button>
  );
}

const STATUS_BUTTONS: Array<{ status: PresenceStatus; label: string; Icon: typeof House; cls: string }> = [
  { status: 'home', label: 'Home', Icon: House, cls: 'bg-emerald-500 text-slate-950' },
  { status: 'away', label: 'Out', Icon: DoorOpen, cls: 'bg-slate-200 text-slate-950' },
  { status: 'sleeping', label: 'Sleeping', Icon: BedDouble, cls: 'bg-indigo-400 text-slate-950' },
  { status: 'busy', label: 'Busy', Icon: Briefcase, cls: 'bg-amber-400 text-slate-950' },
];

export function PresenceModal({ member, now, onSet, onClose }: { member: MemberDoc; now: number; onSet(s: PresenceStatus): void; onClose(): void }) {
  const current = resolveEffectivePresence(member, now).status;
  return (
    <Modal title={`Where’s ${shortName(member)}?`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-4">
        {STATUS_BUTTONS.map(({ status, label, Icon, cls }) => (
          <button
            key={status}
            type="button"
            onClick={() => onSet(status)}
            className={`flex h-28 items-center justify-center gap-3 rounded-2xl text-2xl font-semibold transition active:scale-95 ${current === status ? cls : 'bg-slate-800 ring-1 ring-slate-700'}`}
          >
            <Icon className="h-9 w-9" aria-hidden />
            {label}
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function MemberPicker({ title, members, preselect, onPick, onClose }: { title: string; members: MemberDoc[]; preselect?: string | null; onPick(uid: string): void; onClose(): void }) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="grid grid-cols-3 gap-4">
        {members.map((m) => (
          <button
            key={m.uid}
            type="button"
            onClick={() => onPick(m.uid)}
            className={`flex flex-col items-center gap-2 rounded-2xl p-4 ring-2 transition active:scale-95 ${m.uid === preselect ? 'bg-amber-400/10 ring-amber-400' : 'bg-slate-800 ring-slate-700'}`}
          >
            <Avatar member={m} size={64} />
            <span className="text-xl font-medium">{shortName(m)}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- chores
export function ChoresPanel({
  chores,
  members,
  now,
  timeZone,
  onComplete,
}: {
  chores: ChoreDoc[];
  members: MemberDoc[];
  now: number;
  timeZone: string;
  onComplete(chore: ChoreDoc): void;
}) {
  const { overdue, dueToday, upcoming } = categorizeChores(chores, now, timeZone);
  const soon = upcoming.filter((c) => calendarDayDiff(c.dueAt, now, timeZone) <= 2).slice(0, 4);
  const now_ = [...overdue, ...dueToday];

  const card = (c: ChoreDoc, dim = false) => {
    const a = members.find((m) => m.uid === c.currentAssigneeUid);
    const late = calendarDayDiff(c.dueAt, now, timeZone) < 0;
    return (
      <li key={c.id} className={`flex min-h-[72px] items-center gap-3 rounded-2xl bg-slate-800/70 p-3 ring-1 ${late ? 'ring-red-500/50' : 'ring-slate-700/60'} ${dim ? 'opacity-70' : ''}`} data-testid="kiosk-chore">
        <span className="rounded-full p-0.5 ring-[3px]" style={{ ['--tw-ring-color' as string]: a?.avatarColor ?? '#475569' }}>
          {a ? <Avatar member={a} size={44} /> : <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-700 text-lg">?</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xl font-medium">{c.title}</span>
          <span className={`block truncate text-base ${late ? 'text-red-300' : 'text-slate-400'}`}>
            {formatDueLabel(c.dueAt, now, timeZone)} · {a ? shortName(a) : 'anyone'}
          </span>
        </span>
        <button
          type="button"
          onClick={() => onComplete(c)}
          className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-slate-900 ring-[3px] ring-emerald-500/70 transition active:scale-90 active:bg-emerald-500"
          aria-label={`Mark ${c.title} done`}
        >
          <Check className="h-8 w-8" strokeWidth={3} />
        </button>
      </li>
    );
  };

  return (
    <Panel title="Chores today" count={now_.length} className="h-full">
      <div className="kiosk-scroll min-h-0 flex-1 space-y-2 overflow-y-auto">
        {now_.length === 0 ? (
          <p className="rounded-2xl bg-slate-800/40 p-5 text-center text-xl text-slate-400">All done for today 🎉</p>
        ) : (
          <ul className="space-y-2">{now_.map((c) => card(c))}</ul>
        )}
        {soon.length > 0 && (
          <>
            <h3 className="pt-3 text-base font-medium uppercase tracking-wide text-slate-500">Coming up</h3>
            <ul className="space-y-2">{soon.map((c) => card(c, true))}</ul>
          </>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- shopping
export function ShoppingPanel({
  items,
  pendingIds,
  onAdd,
  onTick,
  onReAdd,
}: {
  items: ShoppingItemDoc[];
  pendingIds: ReadonlySet<string>;
  onAdd(name: string, quantity: string): void;
  onTick(item: ShoppingItemDoc): void;
  onReAdd(item: ShoppingItemDoc): void;
}) {
  const [text, setText] = useState('');
  const active = items
    .filter((i) => !i.isPurchased)
    .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name));
  const staples = stapleSuggestions(items);

  function submit(e: FormEvent) {
    e.preventDefault();
    const p = parseQuickAdd(text);
    if (!p.name) return;
    onAdd(p.name, p.quantity);
    setText('');
  }

  return (
    <Panel title="Shopping list" count={active.length} className="h-full">
      <form onSubmit={submit} className="mb-3 flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add an item…"
          aria-label="Add shopping item"
          className="min-w-0 flex-1 rounded-2xl bg-slate-800 px-4 py-3 text-xl ring-1 ring-slate-700 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
        />
        <button type="submit" className="rounded-2xl bg-amber-400 px-4 text-slate-950" aria-label="Add">
          <Plus className="h-7 w-7" />
        </button>
      </form>
      {staples.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2" aria-label="Quick add staples">
          {staples.slice(0, 8).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onReAdd(s)}
              className="flex items-center gap-1 rounded-full bg-slate-800 px-4 py-2.5 text-lg font-medium ring-1 ring-slate-700 transition active:scale-95 active:bg-amber-400 active:text-slate-950"
            >
              <Plus className="h-5 w-5 text-amber-300" aria-hidden />
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="kiosk-scroll min-h-0 flex-1 overflow-y-auto">
        {active.length === 0 ? (
          <p className="rounded-2xl bg-slate-800/40 p-5 text-center text-xl text-slate-400">Nothing needed right now</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2">
            {active.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => onTick(i)}
                  className="flex min-h-[60px] w-full items-center gap-3 rounded-2xl bg-slate-800/70 px-3 text-left ring-1 ring-slate-700/60 transition active:scale-95"
                  aria-label={`Tick off ${i.name}`}
                  data-testid="kiosk-item"
                >
                  <span className="h-7 w-7 shrink-0 rounded-full ring-2 ring-slate-500" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-medium">{i.name}</span>
                    {i.quantity && <span className="block truncate text-sm text-slate-400">{i.quantity}</span>}
                  </span>
                  {pendingIds.has(i.id) && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" aria-label="Syncing" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- notes & pet log
const NOTE_ICONS: Record<NoteDoc['type'], typeof Megaphone> = { announcement: Megaphone, pet_log: PawPrint, wifi_guest: Wifi, emergency: AlertTriangle };

export function NotesPanel({
  notes,
  members,
  now,
  canLogPet,
  onLogFed,
  className = '',
}: {
  notes: NoteDoc[];
  members: MemberDoc[];
  now: number;
  canLogPet: boolean;
  onLogFed(uid: string): void;
  className?: string;
}) {
  const pet = findPetLog(notes);
  const pinned = pinnedNotes(notes).filter((n) => n.id !== pet?.id);
  return (
    <Panel title="Notes" className={className}>
      <div className="kiosk-scroll min-h-0 flex-1 space-y-2 overflow-y-auto">
        {(pet || canLogPet) && (
          <div className="rounded-2xl bg-slate-800/70 p-3 ring-1 ring-slate-700/60">
            <div className="flex items-center gap-3">
              <PawPrint className="h-7 w-7 shrink-0 text-amber-300" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-medium" data-testid="kiosk-pet-log">{pet ? pet.body : 'Pet not fed yet today'}</p>
                {pet && <p className="text-sm text-slate-400">{pet.title} · {formatRelative(pet.updatedAt, now)}</p>}
              </div>
            </div>
            {canLogPet && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-base text-slate-400">Fed by</span>
                {members.map((m) => (
                  <button
                    key={m.uid}
                    type="button"
                    onClick={() => onLogFed(m.uid)}
                    className="flex items-center gap-2 rounded-full bg-slate-900 py-1 pl-1 pr-3 text-base ring-1 ring-slate-700 transition active:scale-95 active:bg-amber-400 active:text-slate-950"
                    aria-label={`Log fed now by ${m.displayName}`}
                  >
                    <Avatar member={m} size={32} />
                    {shortName(m)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {pinned.map((n) => {
          const Icon = NOTE_ICONS[n.type];
          return (
            <div key={n.id} className={`rounded-2xl p-3 ring-1 ${n.type === 'emergency' ? 'bg-red-500/10 ring-red-500/50' : 'bg-slate-800/70 ring-slate-700/60'}`}>
              <p className="flex items-center gap-2 text-lg font-medium">
                <Icon className={`h-5 w-5 shrink-0 ${n.type === 'emergency' ? 'text-red-300' : 'text-slate-400'}`} aria-hidden />
                <span className="truncate">{n.title}</span>
              </p>
              {n.body && <p className="mt-1 line-clamp-3 whitespace-pre-line text-base text-slate-300">{n.body}</p>}
            </div>
          );
        })}
        {!pet && !canLogPet && pinned.length === 0 && <p className="p-4 text-center text-lg text-slate-500">No pinned notes</p>}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- next bill
const BILL_ICONS: Record<string, typeof Zap> = { electricity: Zap, gas: Flame, water: Droplets, internet: Wifi, council_tax: Landmark, rent_mortgage: House };

export function NextBillPanel({ bill, now, timeZone, currency, showAmount }: { bill: KioskNextBillDoc | null; now: number; timeZone: string; currency: string; showAmount: boolean }) {
  if (!bill) return null;
  const Icon = BILL_ICONS[bill.category] ?? Receipt;
  const days = calendarDayDiff(bill.nextDueDate, now, timeZone);
  const when = days < 0 ? `overdue by ${-days} day${days === -1 ? '' : 's'}` : days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`;
  const amount =
    showAmount && bill.estimatedAmount !== undefined
      ? new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(bill.estimatedAmount)
      : null;
  return (
    <section className={`flex items-center gap-4 rounded-3xl p-4 ring-1 ${days <= 2 ? 'bg-amber-500/10 ring-amber-500/40' : 'bg-slate-900/80 ring-slate-800'}`} aria-label="Next bill" data-testid="kiosk-bill">
      <Icon className="h-10 w-10 shrink-0 text-amber-300" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xl font-semibold">{bill.utilityName}</p>
        <p className="text-lg text-slate-300">{when}</p>
      </div>
      {amount && <p className="text-2xl font-semibold">{amount}</p>}
    </section>
  );
}
