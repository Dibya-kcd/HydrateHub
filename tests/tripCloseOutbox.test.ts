import test from "node:test";
import assert from "node:assert/strict";

// Ensure minimal window/localStorage mocks before importing outbox/authFetch
const memStorage = new Map<string, string>();
if (typeof (globalThis as any).localStorage === "undefined") {
  (globalThis as any).localStorage = {
    getItem: (k: string) => memStorage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memStorage.delete(k);
    },
  };
}
if (typeof (globalThis as any).window === "undefined") {
  const listeners = new Map<string, Set<(e: any) => void>>();
  (globalThis as any).window = {
    location: { origin: "http://localhost:3000", hostname: "localhost" },
    addEventListener: (t: string, fn: (e: any) => void) => {
      if (!listeners.has(t)) listeners.set(t, new Set());
      listeners.get(t)!.add(fn);
    },
    removeEventListener: (t: string, fn: (e: any) => void) => {
      listeners.get(t)?.delete(fn);
    },
    dispatchEvent: (e: any) => {
      listeners.get(e?.type)?.forEach((fn) => fn(e));
      return true;
    },
  };
}

const outbox = await import("../src/utils/storage/outboxAndTransport");
const authFetch = await import("../src/lib/authFetch");

test("stuck bulk PUT /api/bills does not block trip closing while unsaved trip bill still blocks until flushed", async () => {
  const origFetch = globalThis.fetch;
  let allowPost = false;
  let postCalls = 0;

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = String(init?.method || "GET").toUpperCase();
    if (url.includes("/api/bills") && method === "PUT") {
      return new Response(JSON.stringify({ error: "timeout" }), { status: 504 });
    }
    if (url.includes("/api/bills") && method === "POST") {
      postCalls++;
      if (!allowPost) {
        return new Response(JSON.stringify({ error: "temporarily down" }), { status: 503 });
      }
      return new Response(JSON.stringify({ success: true, data: { id: 101 } }), { status: 201 });
    }
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };

  try {
    outbox.setStorageUser("admin_server_primary", "admin");

    // 1. Failing bulk PUT /api/bills enters outbox
    const putOk = await outbox.sendWrite("/api/bills", "PUT", { bills: [{ id: 101 }] });
    assert.equal(putOk, false);
    assert.equal(outbox.hasUnsavedBills(), true, "Global unsaved check sees pending PUT");
    assert.equal(
      outbox.hasUnsavedBills([101]),
      false,
      "Trip-specific check must NOT be blocked by background whole-list PUT /api/bills",
    );

    // 2. Failing single trip bill #101 MUST block trip close
    const postOk = await outbox.sendWrite("/api/bills", "POST", { id: 101 }, { key: "POST /api/bills#101", billId: 101 });
    assert.equal(postOk, false);
    assert.equal(outbox.hasUnsavedBills([101]), true, "Pending trip bill #101 must block closing trip");

    // 3. Concurrent flushPendingWrites callers await the same flush and unblock #101 once server recovers
    allowPost = true;
    postCalls = 0;
    await Promise.all([outbox.flushPendingWrites(), outbox.flushPendingWrites()]);
    assert.equal(postCalls, 1, "Concurrent flushPendingWrites must coalesce rather than duplicate");
    assert.equal(outbox.hasUnsavedBills([101]), false, "Flushed bill #101 unblocks trip close");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("authFetch emits mrwater:auth-expired on 401 even when no token is stored", async () => {
  let expiredEvents = 0;
  const onExpired = () => {
    expiredEvents++;
  };
  (globalThis as any).window.addEventListener("mrwater:auth-expired", onExpired);

  const origFetch = globalThis.fetch;
  (globalThis as any).window.fetch = async () =>
    new Response(JSON.stringify({ error: "Sign in required.", code: "AUTH_REQUIRED" }), { status: 401 });
  delete (globalThis as any).window.__mrwaterAuthFetch;
  authFetch.setApiSession(null);
  authFetch.installAuthFetch();

  try {
    const res = await (globalThis as any).window.fetch("/api/bills", {
      method: "POST",
      body: JSON.stringify({ id: 202 }),
    });
    assert.equal(res.status, 401);
    assert.equal(expiredEvents, 1);
  } finally {
    (globalThis as any).window.removeEventListener("mrwater:auth-expired", onExpired);
    (globalThis as any).window.fetch = origFetch;
    delete (globalThis as any).window.__mrwaterAuthFetch;
  }
});
