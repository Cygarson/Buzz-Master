import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { HomePage } from './pages/HomePage';
import { HostPage } from './pages/HostPage';
import { JoinPage } from './pages/JoinPage';
import { PlayPage } from './pages/PlayPage';
import { TvPage } from './pages/TvPage';
import { checkForAppUpdateAndReload } from './utils/appUpdate';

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

    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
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
