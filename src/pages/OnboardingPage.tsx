import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Anchor, ArrowLeft, Heart, KeyRound, LogOut, Plus, Users, UsersRound } from 'lucide-react';
import { authErrorMessage, useAuth } from '../contexts/AuthContext';
import { useProperty } from '../contexts/PropertyContext';
import { db } from '../lib/firebase';
import { createHousehold, joinHousehold, lookupInviteCode } from '../lib/householdService';
import { defaultRoleForJoiner } from '../lib/permissions';
import { INVITE_CODE_LENGTH } from '../lib/propertyFactory';
import type { InviteCodeDoc, PropertyMode } from '../types/schema';
import { ErrorText, FullScreenSpinner, inputClass, primaryButtonClass, secondaryButtonClass } from '../components/shared/ui';

const MODES: Array<{ mode: PropertyMode; title: string; blurb: string; Icon: typeof Heart }> = [
  { mode: 'couple', title: 'Couple', blurb: 'Two partners sharing everything — bills, chores and lists.', Icon: Heart },
  { mode: 'family', title: 'Family', blurb: 'Parents manage bills; kids see chores and lists, not finances.', Icon: Users },
  { mode: 'housemates', title: 'Housemates', blurb: 'Flatshare with rotating chores and transparent bill splitting.', Icon: UsersRound },
];

const MODE_LABEL: Record<PropertyMode, string> = { couple: 'Couple', family: 'Family', housemates: 'Housemates' };
const CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'INR', 'ZAR', 'JPY'];

function guessTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function guessCurrency(tz: string): string {
  if (tz === 'Europe/London' || tz === 'Europe/Belfast') return 'GBP';
  if (tz === 'Europe/Dublin' || (tz.startsWith('Europe/') && !['Europe/Zurich', 'Europe/Stockholm', 'Europe/Oslo', 'Europe/Copenhagen'].includes(tz))) return 'EUR';
  if (tz.startsWith('Australia/')) return 'AUD';
  if (tz === 'Pacific/Auckland') return 'NZD';
  if (tz === 'America/Toronto' || tz === 'America/Vancouver') return 'CAD';
  if (tz === 'Asia/Kolkata') return 'INR';
  if (tz === 'Asia/Tokyo') return 'JPY';
  return 'USD';
}

// ---------------------------------------------------------------- sign in
function SignInPanel() {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(() => (mode === 'signup' ? signUpWithEmail(name, email, password) : signInWithEmail(email, password)));
  }

  return (
    <div className="space-y-6">
      <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void run(signInWithGoogle)}>
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
          <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.9-5.5 3.9-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.3 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z" />
        </svg>
        Continue with Google
      </button>

      <div className="flex items-center gap-3 text-sm text-slate-500">
        <span className="h-px flex-1 bg-slate-800" />
        or use email
        <span className="h-px flex-1 bg-slate-800" />
      </div>

      <form className="space-y-3" onSubmit={onSubmit}>
        {mode === 'signup' && (
          <label className="block space-y-1">
            <span className="text-sm text-slate-300">Your name</span>
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} autoComplete="name" placeholder="Alex" />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-sm text-slate-300">Email</span>
          <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-300">Password</span>
          <input
            className={inputClass}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          />
        </label>
        <ErrorText>{error}</ErrorText>
        <button type="submit" className={primaryButtonClass} disabled={busy}>
          {mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>
      </form>

      <p className="text-center text-sm text-slate-400">
        {mode === 'signup' ? 'Already have an account?' : 'New to Anchor?'}{' '}
        <button type="button" className="font-medium text-amber-300 underline-offset-4 hover:underline" onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}>
          {mode === 'signup' ? 'Sign in' : 'Create an account'}
        </button>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- create
function CreatePanel({ onDone }: { onDone(pid: string): void }) {
  const { user, displayName } = useAuth();
  const timezone = guessTimezone();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<PropertyMode | null>(null);
  const [currency, setCurrency] = useState(() => guessCurrency(timezone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user || !mode) return;
    setBusy(true);
    setError('');
    try {
      const pid = await createHousehold(db, { uid: user.uid, displayName }, { name, mode, currency, timezone });
      onDone(pid);
    } catch (err) {
      console.error(err);
      setError(navigator.onLine ? 'Couldn’t create the household. Please try again.' : 'You’re offline. Connect to create a household.');
      setBusy(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={onSubmit}>
      <label className="block space-y-1">
        <span className="text-sm text-slate-300">Household name</span>
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="42 Oak Avenue" />
      </label>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm text-slate-300">Who lives here?</legend>
        {MODES.map(({ mode: m, title, blurb, Icon }) => (
          <label
            key={m}
            className={`flex cursor-pointer items-start gap-3 rounded-xl p-4 ring-1 transition ${
              mode === m ? 'bg-amber-400/10 ring-2 ring-amber-400' : 'bg-slate-900 ring-slate-700 hover:ring-slate-500'
            }`}
          >
            <input type="radio" name="mode" value={m} className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
            <Icon className={`mt-0.5 h-6 w-6 shrink-0 ${mode === m ? 'text-amber-300' : 'text-slate-400'}`} aria-hidden />
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="block text-sm text-slate-400">{blurb}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-sm text-slate-300">Currency</span>
          <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <div className="space-y-1">
          <span className="block text-sm text-slate-300">Timezone</span>
          <p className="truncate rounded-xl bg-slate-900/50 px-4 py-3 text-slate-400 ring-1 ring-slate-800" title={timezone}>
            {timezone}
          </p>
        </div>
      </div>

      <ErrorText>{error}</ErrorText>
      <button type="submit" className={primaryButtonClass} disabled={busy || !mode || !name.trim()}>
        <Plus className="h-5 w-5" aria-hidden />
        {busy ? 'Setting up…' : 'Create household'}
      </button>
      <p className="text-center text-xs text-slate-500">We’ll add a few starter chores, staples and a welcome note you can edit.</p>
    </form>
  );
}

// ---------------------------------------------------------------- join
function JoinPanel({ initialCode, onDone }: { initialCode: string; onDone(pid: string): void }) {
  const { user, displayName } = useAuth();
  const { memberships } = useProperty();
  const [code, setCode] = useState(initialCode);
  const [invite, setInvite] = useState<InviteCodeDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function onFind(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await lookupInviteCode(db, code);
      if (result.ok) setInvite(result.invite);
      else setError(result.reason === 'format' ? `Invite codes are ${INVITE_CODE_LENGTH} letters and numbers.` : 'No household found with that code. Check it and try again.');
    } catch {
      setError('Couldn’t check that code. Are you online?');
    } finally {
      setBusy(false);
    }
  }

  async function onJoin() {
    if (!user || !invite) return;
    if (memberships.includes(invite.propertyId)) return onDone(invite.propertyId);
    setBusy(true);
    setError('');
    try {
      onDone(await joinHousehold(db, { uid: user.uid, displayName }, invite));
    } catch (err) {
      console.error(err);
      setError('Couldn’t join. The code may have just been changed — ask for the latest one.');
      setBusy(false);
    }
  }

  if (invite) {
    const role = defaultRoleForJoiner(invite.mode);
    const already = memberships.includes(invite.propertyId);
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-slate-900 p-5 ring-1 ring-slate-700">
          <p className="text-sm text-slate-400">{MODE_LABEL[invite.mode]} household</p>
          <p className="mt-1 text-2xl font-semibold">{invite.propertyName}</p>
          <p className="mt-3 text-sm text-slate-400">
            {already ? 'You’re already a member.' : `You’ll join as ${role === 'admin' ? 'an admin' : 'a member'}.`}
          </p>
        </div>
        <ErrorText>{error}</ErrorText>
        <button type="button" className={primaryButtonClass} disabled={busy} onClick={() => void onJoin()}>
          {already ? 'Open household' : busy ? 'Joining…' : `Join ${invite.propertyName}`}
        </button>
        <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => setInvite(null)}>
          Use a different code
        </button>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={onFind}>
      <label className="block space-y-1">
        <span className="text-sm text-slate-300">Invite code</span>
        <input
          className={`${inputClass} text-center font-mono text-2xl uppercase tracking-[0.3em]`}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          maxLength={INVITE_CODE_LENGTH + 2}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="ABCD2345"
          required
        />
      </label>
      <p className="text-sm text-slate-400">Ask someone in the household for the code. They’ll find it in Anchor’s settings.</p>
      <ErrorText>{error}</ErrorText>
      <button type="submit" className={primaryButtonClass} disabled={busy}>
        <KeyRound className="h-5 w-5" aria-hidden />
        {busy ? 'Checking…' : 'Find household'}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------- page
export default function OnboardingPage() {
  const { user, loading, displayName, signOut } = useAuth();
  const { memberships, setActivePropertyId } = useProperty();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initialCode = params.get('code') ?? '';
  const [tab, setTab] = useState<'create' | 'join'>(initialCode ? 'join' : 'create');
  // After creating/joining, wait until the server-confirmed membership arrives so
  // the household listeners (and the /m route guard) see it.
  const [pendingPid, setPendingPid] = useState<string | null>(null);

  useEffect(() => {
    if (pendingPid && memberships.includes(pendingPid)) {
      setActivePropertyId(pendingPid);
      navigate('/m/home', { replace: true });
    }
  }, [pendingPid, memberships, setActivePropertyId, navigate]);

  if (loading) return <FullScreenSpinner />;
  if (pendingPid) return <FullScreenSpinner label="Opening your household…" />;

  const done = (pid: string) => setPendingPid(pid);

  return (
    <main className="mx-auto flex min-h-full w-full max-w-md flex-col px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="mb-8 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Anchor className="h-7 w-7 text-amber-400" aria-hidden />
          <span className="text-xl font-semibold">Anchor</span>
        </div>
        {user && (
          <button type="button" onClick={() => void signOut()} className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-slate-400 hover:text-slate-200">
            <LogOut className="h-4 w-4" aria-hidden />
            Sign out
          </button>
        )}
      </header>

      {!user ? (
        <>
          <h1 className="text-3xl font-semibold">Your home, in one place.</h1>
          <p className="mb-8 mt-2 text-slate-400">Chores, shopping, bills and who’s home — on everyone’s phone and the hallway tablet.</p>
          <SignInPanel />
        </>
      ) : (
        <>
          {memberships.length > 0 && (
            <Link to="/m/home" className="mb-4 inline-flex items-center gap-1.5 text-sm text-amber-300">
              <ArrowLeft className="h-4 w-4" aria-hidden /> Back to my household
            </Link>
          )}
          <h1 className="text-3xl font-semibold">Hi {displayName.split(/\s+/)[0]} 👋</h1>
          <p className="mb-6 mt-2 text-slate-400">Set up a new household, or join one you’ve been invited to.</p>

          <div className="mb-6 grid grid-cols-2 rounded-xl bg-slate-900 p-1 ring-1 ring-slate-800" role="tablist">
            {(['create', 'join'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`rounded-lg py-2.5 text-sm font-medium transition ${tab === t ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                {t === 'create' ? 'Create new' : 'Join with code'}
              </button>
            ))}
          </div>

          {tab === 'create' ? <CreatePanel onDone={done} /> : <JoinPanel initialCode={initialCode} onDone={done} />}
        </>
      )}
    </main>
  );
}
