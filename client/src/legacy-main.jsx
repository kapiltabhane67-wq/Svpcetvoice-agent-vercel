import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './styles/site.css';
import './styles/mrunmay-voice.css';
import './styles/console.css';
import './styles/auth.css';

function mountIfNeeded() {
  const root = document.getElementById('root');
  if (!root || root.childElementCount > 0 || root.dataset.legacyMounted === 'true') return;
  root.dataset.legacyMounted = 'true';
  createRoot(root).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
}

window.setTimeout(mountIfNeeded, 600);
