import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

type NavigatorWithWakeLock = Omit<Navigator, 'wakeLock'> & {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
};

/**
 * Utrzymuje wybudzony ekran podczas aktywnej rozgrywki (Screen Wake Lock API).
 * Bezpiecznie ignoruje brak wsparcia w przeglądarce i automatycznie odnawia blokadę
 * po powrocie do karty.
 */
export function useWakeLock(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const nav = navigator as NavigatorWithWakeLock;
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
      return;
    }

    let cancelled = false;
    let sentinel: WakeLockSentinelLike | null = null;
    let requesting = false;

    const requestLock = async () => {
      if (cancelled || requesting || document.visibilityState !== 'visible') return;
      if (sentinel && !sentinel.released) return;
      requesting = true;
      try {
        const next = await nav.wakeLock!.request('screen');
        if (cancelled) {
          await next.release().catch(() => {});
          return;
        }
        sentinel = next;
        sentinel.addEventListener?.('release', () => {
          sentinel = null;
        });
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name !== 'NotAllowedError' && name !== 'AbortError') {
          console.error('[useWakeLock] Nie udało się włączyć blokady wygaszania ekranu:', err);
        }
      } finally {
        requesting = false;
      }
    };

    void requestLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      }
    };

    const handlePageShow = () => {
      void requestLock();
    };

    const handleGesture = () => {
      if (!sentinel || sentinel.released) {
        void requestLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('pointerdown', handleGesture, { passive: true });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('pointerdown', handleGesture);
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch((err) => {
          console.error('[useWakeLock] Błąd zwalniania Wake Lock:', err);
        });
      }
      sentinel = null;
    };
  }, [enabled]);
}
