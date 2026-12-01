import { useCallback, useEffect, useRef, useState } from 'react';

type WakeLockState = 'active' | 'unsupported' | 'released';

/**
 * Keep the screen on with the Screen Wake Lock API. The browser releases the
 * lock whenever the page is hidden, so re-request it when it becomes visible.
 */
export function useWakeLock(): WakeLockState {
  const [state, setState] = useState<WakeLockState>(() =>
    typeof navigator !== 'undefined' && 'wakeLock' in navigator ? 'released' : 'unsupported',
  );

  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    async function acquire() {
      if (document.visibilityState !== 'visible' || cancelled) return;
      try {
        sentinel = await navigator.wakeLock.request('screen');
        setState('active');
        sentinel.addEventListener('release', () => !cancelled && setState('released'));
      } catch {
        setState('released'); // e.g. battery saver, or no user gesture yet
      }
    }

    const onVisibility = () => void acquire();
    // Some browsers require a user gesture before the first request succeeds.
    const onFirstTouch = () => void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerdown', onFirstTouch, { once: true });
    void acquire();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', onFirstTouch);
      void sentinel?.release().catch(() => {});
    };
  }, []);

  return state;
}

/** True after `seconds` without touch/keyboard input. `wake()` resets the timer. */
export function useIdle(seconds: number): [boolean, () => void] {
  const [idle, setIdle] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIdle(true), Math.max(5, seconds) * 1000);
  }, [seconds]);

  useEffect(() => {
    wake();
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    return () => {
      clearTimeout(timer.current);
      events.forEach((e) => window.removeEventListener(e, wake));
    };
  }, [wake]);

  return [idle, wake];
}

/** Fires `onLongPress` after holding for `ms`. Spread the result onto an element. */
export function useLongPress(onLongPress: () => void, ms = 3000) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const cancel = () => clearTimeout(timer.current);
  return {
    onPointerDown: () => {
      cancel();
      timer.current = setTimeout(onLongPress, ms);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
  };
}
