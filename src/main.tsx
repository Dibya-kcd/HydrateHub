// Ensure React Fast Refresh preamble variables exist to avoid detection errors
if (typeof window !== 'undefined') {
  (window as any).$RefreshReg$ = (window as any).$RefreshReg$ || (() => {});
  (window as any).$RefreshSig$ = (window as any).$RefreshSig$ || (() => (type: any) => type);
  (window as any).__vite_plugin_react_preamble_installed__ = true;
}

import './utils/migrateLegacyKeys';
import React, { Suspense, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { LedgerProvider } from './context/LedgerContext';
import { LanguageProvider } from './i18n/LanguageContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import './index.css';
import './mobile-theme.css';
import './shell.css';
import './auth.css';
import { parseDemoHash } from './demo/demoRoute';
import registerServiceWorker from './registerServiceWorker';
import { installAuthFetch } from './lib/authFetch';
import { installVitePreloadErrorHandler, lazyWithRetry } from './utils/lazyWithRetry';

try {
  installAuthFetch();
} catch (e) {
  console.warn("installAuthFetch non-fatal initialization error:", e);
}

installVitePreloadErrorHandler();

// Dedicated demo links (#/demo, #/demo/salesman, #/demo/owner/7) open the guided tours BEFORE the app's data
// providers are mounted, so a demo never reads or writes real data. Any other address opens the normal app.
const DemoTourPage = lazyWithRetry(() => import('./demo/DemoTourPage'));

function Root() {
  const [route, setRoute] = useState(() => parseDemoHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(parseDemoHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (route) {
    return (
      <ErrorBoundary
        resetKey={route.kind === 'tour' ? `${route.tour}:${route.step}` : route.kind}
        fallbackTitle="Demo error"
      >
        <Suspense
          fallback={
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-center min-h-screen p-6 text-sm font-semibold text-slate-500"
            >
              Opening demo…
            </div>
          }
        >
          <DemoTourPage route={route} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary fallbackTitle="Application Error">
      <LedgerProvider>
        <LanguageProvider>
          <App />
        </LanguageProvider>
      </LedgerProvider>
    </ErrorBoundary>
  );
}

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>
  );
}

registerServiceWorker();

// Tapping a tab/chip in any horizontally scrolling strip brings it fully into view,
// so a partly hidden tab never stays cut off at the edge (matters at Large / Extra Large text).
document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement | null)?.closest?.(
    '.hh-tabstrip > *, .overflow-x-auto.flex > :where(button, a, [role="tab"])',
  ) as HTMLElement | null;
  el?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' });
});
