import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { HomePage } from './pages/HomePage';
import { HostPage } from './pages/HostPage';
import { JoinPage } from './pages/JoinPage';
import { PlayPage } from './pages/PlayPage';
import { TvPage } from './pages/TvPage';
import { APP_VERSION } from './version';

export function App() {
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/version.json?ts=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: string } | null) => {
        if (!data?.version || data.version === APP_VERSION) return;
        const reloadKey = `buzz-master:reloaded:${data.version}`;
        if (sessionStorage.getItem(reloadKey)) return;
        sessionStorage.setItem(reloadKey, '1');
        window.location.reload();
      })
      .catch(() => {
        // Ignoruj błędy sieci przy sprawdzaniu wersji
      });

    return () => controller.abort();
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/room/:code/join" element={<JoinPage />} />
        <Route path="/room/:code/tv" element={<TvPage />} />
        <Route path="/room/:code/host" element={<HostPage />} />
        <Route path="/room/:code/play" element={<PlayPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
