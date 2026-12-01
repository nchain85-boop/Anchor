import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { CloudOff, X } from 'lucide-react';

// ---------------------------------------------------------------- hooks
/** Current time, refreshed every `intervalMs` (default 30s) so labels stay fresh. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

// ---------------------------------------------------------------- offline banner
export function OfflineBanner({ pendingCount = 0 }: { pendingCount?: number }) {
  const online = useOnline();
  if (online && pendingCount === 0) return null;
  return (
    <div
      className={`flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium ${online ? 'bg-sky-500/15 text-sky-200' : 'bg-amber-500/15 text-amber-200'}`}
      role="status"
      data-testid="offline-banner"
    >
      <CloudOff className="h-3.5 w-3.5" aria-hidden />
      {online ? `Syncing ${pendingCount} change${pendingCount === 1 ? '' : 's'}…` : `Offline — changes will sync when you reconnect${pendingCount ? ` (${pendingCount} waiting)` : ''}`}
    </div>
  );
}

// ---------------------------------------------------------------- toasts
interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'error';
  action?: { label: string; onClick(): void };
  durationMs: number;
}
type ToastInput = Omit<Toast, 'id' | 'tone' | 'durationMs'> & Partial<Pick<Toast, 'tone' | 'durationMs'>>;

interface ToastApi {
  showToast(t: ToastInput): number;
  dismissToast(id: number): void;
  showError(message: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismissToast = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const showToast = useCallback(
    (t: ToastInput) => {
      const id = nextId.current++;
      const toast: Toast = { tone: 'info', durationMs: 4000, ...t, id };
      setToasts((ts) => [...ts.slice(-2), toast]);
      setTimeout(() => dismissToast(id), toast.durationMs);
      return id;
    },
    [dismissToast],
  );
  const showError = useCallback((message: string) => void showToast({ message, tone: 'error', durationMs: 6000 }), [showToast]);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast, showError }}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4"
        style={{ bottom: 'calc(5.5rem + env(safe-area-inset-bottom))' }}
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl px-4 py-3 text-sm shadow-lg ring-1 ${
              t.tone === 'error' ? 'bg-red-950 text-red-100 ring-red-500/40' : 'bg-slate-800 text-slate-100 ring-slate-600'
            }`}
            role={t.tone === 'error' ? 'alert' : 'status'}
          >
            <span className="flex-1">{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="rounded-lg px-2 py-1 font-semibold text-amber-300 hover:bg-white/5"
                onClick={() => {
                  t.action!.onClick();
                  dismissToast(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

// ---------------------------------------------------------------- bottom sheet
export function Sheet({ title, open, onClose, children }: { title: string; open: boolean; onClose(): void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 bg-black/60" aria-label="Close" onClick={onClose} />
      <div className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-slate-900 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 ring-1 ring-slate-700">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-700" aria-hidden />
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:text-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
