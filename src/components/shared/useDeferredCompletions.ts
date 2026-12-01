import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChoreDoc } from '../../types/schema';
import { db } from '../../lib/firebase';
import { commitChoreCompletion, fireAndReport } from '../../lib/householdActions';
import { useToast } from './feedback';

export const UNDO_MS = 5000;

// ---------------------------------------------------------------- undoable completions
/**
 * Completions are applied optimistically and committed after the undo window.
 * Delaying the write (rather than writing then reverting) keeps undo within the
 * security rules — members may only record completions as themselves. Pending
 * completions are flushed immediately if the page is hidden or unmounted.
 */
export function useDeferredCompletions(pid: string | null) {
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

