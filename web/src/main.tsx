import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { initInstallPrompt } from './pwa/install';
import { initSync } from './sync/engine';

// Connectivity listeners + background sync loop. Safe to call when there is no session yet.
initSync();
initInstallPrompt();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
