import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Variable fonts: one file per family covers every weight. Browsers fetch only the subsets
// whose unicode-range the page uses (Latin here), so first load is two font files.
import '@fontsource-variable/public-sans/wght.css';
import '@fontsource-variable/big-shoulders/opsz.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/flow.css';
import './styles/result.css';
import './styles/pages.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The service worker (public/sw.js) keeps the shell, code, and fonts on the device so the next visit opens fast and
// offline. Production only, and only once the page has loaded and the browser is idle: it never competes with the
// first interaction.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const { serviceWorker } = navigator;
  const register = () => {
    // A page no worker served (a first visit) hands over the files it already fetched, fonts included.
    const uncontrolled = !serviceWorker.controller;
    serviceWorker
      .register('/sw.js')
      .then(() => serviceWorker.ready)
      .then((registration) => {
        if (!uncontrolled) return;
        registration.active?.postMessage(performance.getEntriesByType('resource').map((entry) => entry.name));
      })
      .catch(() => {
        // No worker (storage blocked, private mode): the site works as before, without the offline copy.
      });
  };
  window.addEventListener(
    'load',
    () => {
      // Idle comes after the first render, which starts the font downloads. Waiting for those too keeps the worker's
      // own requests out of their way, and the handover above then includes them.
      const afterFonts = () => void document.fonts.ready.then(register);
      if (typeof requestIdleCallback === 'function') requestIdleCallback(afterFonts);
      else setTimeout(afterFonts, 1_000);
    },
    { once: true },
  );
}
