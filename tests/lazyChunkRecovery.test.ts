import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isChunkOrModuleError, lazyWithRetry, loadWithRetry, reloadOnceForChunkError } from '../src/utils/lazyWithRetry';
import { isStaticAssetOrModuleRequest } from '../server/staticAssetGuard';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('isChunkOrModuleError matches browser chunk, MIME, CSS preload, 504, and hook mismatch errors', () => {
  const positives = [
    new TypeError('Failed to fetch dynamically imported module: https://app.example.com/assets/ExpensesView-123.js'),
    new TypeError('Importing a module script failed.'),
    new TypeError('error loading dynamically imported module: https://app.example.com/assets/DemoTour-abc.js'),
    new Error('Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of "text/html". Strict MIME type checking is enforced for module scripts per HTML spec.'),
    new Error('Unable to preload CSS for /assets/ExpensesView-abc.css'),
    new Error('Loading chunk 42 failed.'),
    new Error('504 (Outdated Optimize Dep)'),
    new Error('Invalid hook call. Hooks can only be called inside of the body of a function component.'),
    new TypeError("Cannot read properties of null (reading 'useState')"),
  ];
  for (const err of positives) {
    assert.equal(isChunkOrModuleError(err), true, `Expected chunk error: ${err.message}`);
  }

  const negatives = [
    new TypeError("Cannot read properties of undefined (reading 'paidTo')"),
    new Error('Network request failed while saving invoice'),
    new RangeError('Maximum call stack size exceeded'),
  ];
  for (const err of negatives) {
    assert.equal(isChunkOrModuleError(err), false, `Expected non-chunk error: ${err.message}`);
  }
});

test('loadWithRetry and lazyWithRetry recover from transient chunk failures without triggering reload', async () => {
  let attempts = 0;
  const FakeComponent = () => null;
  const resolved = await loadWithRetry(
    async () => {
      attempts += 1;
      if (attempts < 2) {
        throw new TypeError('Failed to fetch dynamically imported module: /assets/ExpensesView.js');
      }
      return { default: FakeComponent };
    },
    { retries: 2, retryDelayMs: 5 },
  );

  assert.equal(attempts, 2);
  assert.equal(resolved.default, FakeComponent);

  const lazyComp = lazyWithRetry(async () => ({ default: FakeComponent }));
  assert.ok(lazyComp && typeof lazyComp === 'object');
});

test('loadWithRetry does not retry non-chunk runtime errors', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      loadWithRetry(
        async () => {
          attempts += 1;
          throw new Error('Unexpected render config error');
        },
        { retries: 2, retryDelayMs: 5 },
      ),
    /Unexpected render config error/,
  );
  assert.equal(attempts, 1);
});

test('reloadOnceForChunkError reloads once within cooldown and respects storage failures', () => {
  const origWindow = (globalThis as any).window;
  const store = new Map<string, string>();
  let reloadCount = 0;

  try {
    (globalThis as any).window = {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
      location: {
        reload: () => {
          reloadCount += 1;
        },
      },
    };

    const chunkErr = new TypeError('Failed to fetch dynamically imported module');
    assert.equal(reloadOnceForChunkError(new Error('Normal validation error')), false);
    assert.equal(reloadCount, 0);

    assert.equal(reloadOnceForChunkError(chunkErr), true);
    assert.equal(reloadCount, 1);

    // Second attempt immediately after must be skipped due to cooldown guard
    assert.equal(reloadOnceForChunkError(chunkErr), false);
    assert.equal(reloadCount, 1);

    // Works safely even when sessionStorage throws SecurityError
    (globalThis as any).window.sessionStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    assert.equal(reloadOnceForChunkError(chunkErr), true);
    assert.equal(reloadCount, 2);
  } finally {
    if (origWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = origWindow;
  }
});

test('isStaticAssetOrModuleRequest identifies asset/module URLs and spares SPA navigation paths', () => {
  const assetUrls = [
    '/assets/ExpensesView-abc123.js',
    '/assets/index-xyz.css?v=1',
    '/src/components/views/ExpensesView.tsx',
    '/node_modules/.vite/deps/lucide-react.js?v=123',
    '/@vite/client',
    '/manifest.webmanifest',
    '/sw.js',
    '/pwa-192x192.png',
  ];
  for (const url of assetUrls) {
    assert.equal(isStaticAssetOrModuleRequest(url), true, `Expected static asset: ${url}`);
  }

  const spaUrls = ['/', '/salesman', '/owner', '/demo', '/reports', '/expenses'];
  for (const url of spaUrls) {
    assert.equal(isStaticAssetOrModuleRequest(url), false, `Expected SPA path: ${url}`);
  }
});

test('all client lazy imports use lazyWithRetry instead of raw React.lazy', () => {
  const srcDir = path.join(rootDir, 'src');
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });

  const violations: string[] = [];
  for (const file of walk(srcDir)) {
    if (file.endsWith('lazyWithRetry.ts')) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/\bReact\.lazy\s*\(|\blazy\s*\(/.test(text)) {
      violations.push(path.relative(rootDir, file));
    }
  }
  assert.deepEqual(violations, []);
});
