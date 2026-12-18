import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isFirebaseConfigured } from './lib/firebase';
import { HomePage } from './pages/HomePage';
import { HostPage } from './pages/HostPage';
import { JoinPage } from './pages/JoinPage';
import { PlayPage } from './pages/PlayPage';
import { TvPage } from './pages/TvPage';
import { checkRoomExists } from './services/roomService';
import { checkForAppUpdateAndReload } from './utils/appUpdate';
import { clearAllRoomSessions, listStoredLocalSessionRoomCodes } from './utils/session';

function StartupSessionGuard() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isFirebaseConfigured) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const storedCodes = listStoredLocalSessionRoomCodes();
    if (storedCodes.length === 0) return;

    let cancelled = false;
    const match = /^\/room\/([A-Za-z0-9]{4})\/(host|play|join)\b/i.exec(location.pathname);
    const currentRoomCode = match ? match[1].toUpperCase() : null;

    void (async () => {
      for (const code of storedCodes.slice(0, 5)) {
        if (cancelled) return;
        try {
          const exists = await checkRoomExists(code);
          if (cancelled) return;
          if (!exists) {
            clearAllRoomSessions(code);
            if (currentRoomCode === code) {
              navigate('/', { replace: true, state: { staleRoomCode: code } });
            }
          }
        } catch (err) {
          console.error(`[StartupSessionGuard] Nie udało się zweryfikować sesji pokoju ${code}:`, err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // Uruchamiamy jednorazowo przy starcie aplikacji
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

export function App() {
  useEffect(() => {
    let lastCheckedAt = Date.now();
    void checkForAppUpdateAndReload();

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        lastCheckedAt = Date.now();
        void checkForAppUpdateAndReload();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastCheckedAt >= 30_000) {
        lastCheckedAt = Date.now();
        void checkForAppUpdateAndReload();
      }
    };

    const handleOnline = () => {
      if (Date.now() - lastCheckedAt >= 15_000) {
        lastCheckedAt = Date.now();
        void checkForAppUpdateAndReload();
      }
    };

    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <StartupSessionGuard />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/room/:code/join" element={<JoinPage />} />
          <Route path="/room/:code/tv" element={<TvPage />} />
          <Route path="/room/:code/host" element={<HostPage />} />
          <Route path="/room/:code/play" element={<PlayPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
