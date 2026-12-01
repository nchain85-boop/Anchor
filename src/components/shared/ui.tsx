import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import type { MemberDoc, PresenceStatus } from '../../types/schema';
import { resolveEffectivePresence } from '../../lib/presenceEngine';

export function FullScreenSpinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex min-h-full items-center justify-center gap-3 p-6 text-slate-400" role="status">
      <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function Avatar({ member, size = 40 }: { member: Pick<MemberDoc, 'displayName' | 'nickname' | 'avatarColor'>; size?: number }) {
  const initials = (member.nickname || member.displayName)
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-slate-950"
      style={{ backgroundColor: member.avatarColor, width: size, height: size, fontSize: size * 0.4 }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

const STATUS_STYLES: Record<PresenceStatus, string> = {
  home: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/40',
  away: 'bg-slate-500/15 text-slate-300 ring-slate-500/40',
  sleeping: 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/40',
  busy: 'bg-amber-500/15 text-amber-300 ring-amber-500/40',
  unknown: 'bg-slate-700/30 text-slate-400 ring-slate-600/40',
};

export function PresenceBadge({ member, nowMs }: { member: Pick<MemberDoc, 'presence'>; nowMs: number }) {
  const { status, label } = resolveEffectivePresence(member, nowMs);
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${STATUS_STYLES[status]}`}>
      {label}
    </span>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300 ring-1 ring-red-500/30" role="alert">
      {children}
    </p>
  );
}

export const inputClass =
  'w-full rounded-xl bg-slate-900 px-4 py-3 text-base text-slate-50 ring-1 ring-slate-700 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400';

export const primaryButtonClass =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-base font-semibold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50';

export const secondaryButtonClass =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 px-4 py-3 text-base font-medium text-slate-100 ring-1 ring-slate-700 transition hover:bg-slate-700 disabled:opacity-50';
