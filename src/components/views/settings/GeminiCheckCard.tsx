import React, { useState } from 'react';
import { CheckCircle2, Loader2, Sparkles, XCircle } from 'lucide-react';

interface CheckResult {
  ok: boolean;
  category: string;
  message: string;
  model?: string;
  ms: number;
  localPdfFallback?: boolean;
  config?: { hasKey: boolean; route: string; proxyHeadersSet: boolean; models: string[] };
}

/** Owner/admin tool: tests the server's Gemini key and route with one tiny request. */
export const GeminiCheckCard: React.FC = () => {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch('/api/ai/check', { method: 'POST', headers: { Accept: 'application/json' } });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      if (!res.ok || !json) {
        setError(
          json?.error ||
            `The app server answered ${res.status} without details. Open the Render logs - the server may be restarting, crashing, or out of memory.`,
        );
      } else {
        setResult(json as CheckResult);
      }
    } catch (e: any) {
      setError(e?.message || 'Could not reach the app server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 sm:p-6 shadow-xs space-y-3">
      <div className="flex items-center gap-2.5">
        <Sparkles className="w-5 h-5 text-[var(--primary)]" />
        <div className="min-w-0">
          <h2 className="text-base font-extrabold text-neutral-900">AI invoice reading (Gemini)</h2>
          <p className="text-xs text-neutral-600">
            Checks that the server&apos;s Gemini key works and can be reached. Digital PDFs still import without AI.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-xl bg-[var(--primary)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60 cursor-pointer"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
        {busy ? 'Checking…' : 'Check Gemini API key'}
      </button>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div
          className={`rounded-xl border p-3 text-sm space-y-1.5 ${
            result.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2 font-bold">
            {result.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
            <span>{result.message}</span>
          </div>
          {result.config && (
            <ul className="text-xs space-y-0.5 pl-6 list-disc">
              <li>API key on server: {result.config.hasKey ? 'yes' : 'NO'}</li>
              <li>Route: {result.config.route}</li>
              {result.config.route.startsWith('via proxy') && (
                <li>Proxy headers set: {result.config.proxyHeadersSet ? 'yes' : 'NO'}</li>
              )}
              {result.model && <li>Model that answered: {result.model}</li>}
              <li>Response time: {(result.ms / 1000).toFixed(1)} s</li>
              {!result.ok && result.localPdfFallback && <li>Digital PDF fallback: available</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
