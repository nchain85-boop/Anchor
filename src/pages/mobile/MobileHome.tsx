// Milestone 2 version: proves onboarding end-to-end (household, members, invite code).
// Milestone 3 replaces this with the full mobile shell (presence switcher, notes, nav).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Anchor, Check, Copy, LogOut, Plus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useProperty } from '../../contexts/PropertyContext';
import { Avatar, FullScreenSpinner, PresenceBadge } from '../../components/shared/ui';

const MODE_LABEL = { couple: 'Couple', family: 'Family', housemates: 'Housemates' } as const;

export default function MobileHome() {
  const { signOut } = useAuth();
  const { property, members, me, capabilities, chores, shoppingItems, notes, loading, error } = useProperty();
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  if (loading) return <FullScreenSpinner />;
  if (error || !property) {
    return <FullScreenSpinner label={error ? 'Couldn’t load your household.' : 'Loading household…'} />;
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(property!.inviteCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — code is visible anyway */
    }
  }

  const activeShopping = shoppingItems.filter((s) => !s.isPurchased).length;
  const pinned = notes.filter((n) => n.isPinnedToKiosk);

  return (
    <main className="mx-auto w-full max-w-md space-y-5 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Anchor className="h-6 w-6 shrink-0 text-amber-400" aria-hidden />
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold" data-testid="property-name">{property.name}</h1>
            <p className="text-xs text-slate-400">
              {MODE_LABEL[property.mode]} household · you’re {me?.role === 'admin' ? 'an admin' : `a ${me?.role ?? 'member'}`}
            </p>
          </div>
        </div>
        <button type="button" onClick={() => void signOut()} className="rounded-lg p-2 text-slate-400 hover:text-slate-200" aria-label="Sign out">
          <LogOut className="h-5 w-5" />
        </button>
      </header>

      <section className="rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
        <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-slate-400">Who’s home</h2>
        <ul className="space-y-3" data-testid="member-list">
          {members.map((m) => (
            <li key={m.uid} className="flex items-center gap-3">
              <Avatar member={m} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{m.displayName}{m.uid === me?.uid && <span className="text-slate-500"> (you)</span>}</p>
                <p className="text-xs capitalize text-slate-500">{m.role}</p>
              </div>
              <PresenceBadge member={m} nowMs={now} />
            </li>
          ))}
        </ul>
      </section>

      <section className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-2xl bg-slate-900 p-3 ring-1 ring-slate-800">
          <p className="text-2xl font-semibold">{chores.length}</p>
          <p className="text-xs text-slate-400">chores</p>
        </div>
        <div className="rounded-2xl bg-slate-900 p-3 ring-1 ring-slate-800">
          <p className="text-2xl font-semibold">{activeShopping}</p>
          <p className="text-xs text-slate-400">to buy</p>
        </div>
        <div className="rounded-2xl bg-slate-900 p-3 ring-1 ring-slate-800">
          <p className="text-2xl font-semibold">{pinned.length}</p>
          <p className="text-xs text-slate-400">pinned notes</p>
        </div>
      </section>

      {capabilities?.manageProperty && (
        <section className="rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
          <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Invite people</h2>
          <p className="mt-1 text-sm text-slate-400">Share this code. They’ll enter it after signing in to Anchor.</p>
          <div className="mt-3 flex items-center gap-2">
            <code className="flex-1 rounded-xl bg-slate-950 py-3 text-center font-mono text-2xl tracking-[0.3em] text-amber-300 ring-1 ring-slate-800" data-testid="invite-code">
              {property.inviteCode}
            </code>
            <button type="button" onClick={() => void copyCode()} className="rounded-xl bg-slate-800 p-3.5 ring-1 ring-slate-700" aria-label="Copy invite code">
              {copied ? <Check className="h-5 w-5 text-emerald-400" /> : <Copy className="h-5 w-5" />}
            </button>
          </div>
        </section>
      )}

      <Link to="/onboarding" className="flex items-center justify-center gap-2 py-2 text-sm text-slate-400 hover:text-slate-200">
        <Plus className="h-4 w-4" aria-hidden /> Create or join another household
      </Link>
    </main>
  );
}
