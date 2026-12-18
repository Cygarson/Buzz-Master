import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { setupStaleChunkRecovery, unregisterLegacyServiceWorkers } from './utils/appUpdate';

setupStaleChunkRecovery();
void unregisterLegacyServiceWorkers();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
