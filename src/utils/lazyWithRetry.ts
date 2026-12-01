import { ComponentType, LazyExoticComponent, lazy } from 'react';

const RELOAD_GUARD_KEY = 'hh_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 10_000;

function readReloadStamp(): number {
  try {
    return Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || window.sessionStorage.getItem('last_chunk_reload') || '0') || 0;
  } catch {
    return 0;
  }
}

function writeReloadStamp(now: number): void {
  try {
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
    window.sessionStorage.setItem('last_chunk_reload', String(now));
  } catch {
    /* ignore restricted storage */
  }
}

/**
 * True when an error comes from a stale/missing dynamic import chunk, CSS preload,
 * Vite dev-server dep re-optimization (504 / duplicate React instance), or MIME mismatch.
 */
export function isChunkOrModuleError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /Loading (?:CSS )?chunk/i.test(msg) ||
    /Unable to preload CSS/i.test(msg) ||
    /is not a valid JavaScript MIME type/i.test(msg) ||
    /Strict MIME type checking/i.test(msg) ||
    /Outdated Optimize Dep/i.test(msg) ||
    /Invalid hook call/i.test(msg) ||
    /Cannot read properties of null \(reading '(?:useState|useEffect|useRef|useContext|useCallback|useMemo|useReducer)'\)/i.test(msg) ||
    /reading '(?:useState|useEffect|useRef|useContext|useCallback|useMemo|useReducer)'/i.test(msg)
  );
}

/**
 * Reloads the page at most once per cooldown window when a stale bundle or chunk error occurs,
 * activating any waiting service worker first so reload does not serve the same stale HTML.
 * Returns true if a reload was triggered, false if skipped (e.g. cooldown active or SSR).
 */
export function reloadOnceForChunkError(err?: unknown): boolean {
  if (typeof window === 'undefined') return false;
  if (err !== undefined && !isChunkOrModuleError(err)) return false;

  const now = Date.now();
  const lastReload = readReloadStamp();
  if (now - lastReload <= RELOAD_COOLDOWN_MS) {
    return false;
  }
  writeReloadStamp(now);
  console.warn('[lazyWithRetry] Stale bundle or module chunk mismatch detected; reloading once to resync.', err);

  const doReload = () => {
    window.location.reload();
  };

  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          let nudged = false;
          for (const reg of regs) {
            if (reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
              nudged = true;
            }
          }
          if (nudged) {
            setTimeout(doReload, 120);
          } else {
            doReload();
          }
        })
        .catch(doReload);
      return true;
    }
  } catch {
    /* fall through to immediate reload */
  }

  doReload();
  return true;
}

/**
 * Calls a dynamic module importer with automatic retries for transient chunk / Vite 504 failures
 * before triggering a single guarded page reload or rethrowing.
 */
export async function loadWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  opts?: { retries?: number; retryDelayMs?: number },
): Promise<{ default: T }> {
  const maxRetries = Math.max(0, opts?.retries ?? 2);
  const baseDelay = Math.max(50, opts?.retryDelayMs ?? 250);

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await importer();
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isChunkOrModuleError(err)) {
        await new Promise((resolve) => setTimeout(resolve, baseDelay * (attempt + 1)));
        continue;
      }
      break;
    }
  }

  if (isChunkOrModuleError(lastError) && reloadOnceForChunkError(lastError)) {
    // Keep Suspense fallback visible briefly while the browser reloads cleanly
    return new Promise<{ default: T }>(() => {});
  }

  throw lastError;
}

/**
 * React.lazy wrapper that automatically retries transient chunk / Vite 504 failures
 * before surfacing an error or triggering a single guarded page reload.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  opts?: { retries?: number; retryDelayMs?: number },
): LazyExoticComponent<T> {
  return lazy(() => loadWithRetry(importer, opts));
}

let preloadListenerInstalled = false;

/** Listens for Vite's CSS/module preload errors on first navigation to lazy routes. */
export function installVitePreloadErrorHandler(): void {
  if (typeof window === 'undefined' || preloadListenerInstalled) return;
  preloadListenerInstalled = true;
  window.addEventListener('vite:preloadError', (event: Event) => {
    const payload = (event as CustomEvent)?.detail ?? (event as any)?.payload;
    if (reloadOnceForChunkError(payload ?? new Error('Unable to preload CSS or module chunk'))) {
      event.preventDefault();
    }
  });
}
