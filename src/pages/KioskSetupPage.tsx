import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Anchor, Delete, Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { callableErrorMessage, pairThisDevice, setKioskDevice } from '../lib/kioskService';
import { ErrorText, FullScreenSpinner } from '../components/shared/ui';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

export default function KioskSetupPage() {
  const { kiosk, loading } = useAuth();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (loading) return <FullScreenSpinner />;
  if (kiosk) return <Navigate to="/kiosk" replace />;

  async function submit(full: string) {
    setBusy(true);
    setError('');
    try {
      await pairThisDevice(full);
      navigate('/kiosk', { replace: true });
    } catch (err) {
      setError(callableErrorMessage(err));
      setCode('');
      setBusy(false);
    }
  }

  function press(key: (typeof KEYS)[number]) {
    if (busy || key === '') return;
    if (key === 'del') return setCode((c) => c.slice(0, -1));
    const next = (code + key).slice(0, 6);
    setCode(next);
    if (next.length === 6) void submit(next);
  }

  return (
    <main
      className="flex min-h-[100dvh] flex-col items-center justify-center gap-10 p-8 lg:flex-row lg:gap-24"
      onKeyDown={(e) => {
        if (/^\d$/.test(e.key)) press(e.key as (typeof KEYS)[number]);
        if (e.key === 'Backspace') press('del');
      }}
      tabIndex={-1}
    >
      <div className="max-w-md space-y-5 text-center lg:text-left">
        <Anchor className="mx-auto h-14 w-14 text-amber-400 lg:mx-0" aria-hidden />
        <h1 className="text-4xl font-semibold">Set up this wall tablet</h1>
        <ol className="space-y-2 text-lg text-slate-300">
          <li>1. On an admin’s phone, open Anchor → Settings → <b>Pair a wall tablet</b>.</li>
          <li>2. Enter the 6-digit code shown there.</li>
        </ol>
        <p className="text-sm text-slate-500">The tablet signs in as the household’s wall display, not as a person, and can be unpaired from Settings at any time.</p>
        <button
          type="button"
          className="text-sm text-slate-500 underline underline-offset-4 hover:text-slate-300"
          onClick={() => {
            setKioskDevice(false);
            navigate('/onboarding', { replace: true });
          }}
        >
          This isn’t a wall tablet
        </button>
      </div>

      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-center gap-3" aria-label={`Code entered: ${code.length} of 6 digits`} data-testid="code-display">
          {Array.from({ length: 6 }, (_, i) => (
            <span
              key={i}
              className={`flex h-16 w-12 items-center justify-center rounded-xl text-3xl font-semibold ring-2 ${
                i < code.length ? 'bg-slate-800 ring-amber-400' : i === code.length ? 'bg-slate-900 ring-slate-500' : 'bg-slate-900 ring-slate-800'
              }`}
            >
              {code[i] ?? ''}
            </span>
          ))}
        </div>
        <ErrorText>{error}</ErrorText>
        <div className="grid grid-cols-3 gap-3">
          {KEYS.map((k, i) =>
            k === '' ? (
              <span key={i} />
            ) : (
              <button
                key={i}
                type="button"
                disabled={busy}
                onClick={() => press(k)}
                className="flex h-20 items-center justify-center rounded-2xl bg-slate-800 text-3xl font-semibold ring-1 ring-slate-700 transition active:scale-95 active:bg-slate-700 disabled:opacity-50"
                aria-label={k === 'del' ? 'Delete digit' : k}
              >
                {k === 'del' ? <Delete className="h-8 w-8" /> : k}
              </button>
            ),
          )}
        </div>
        {busy && (
          <p className="flex items-center justify-center gap-2 text-slate-400" role="status">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Pairing…
          </p>
        )}
      </div>
    </main>
  );
}
