import { getSupabaseClient, isServerProxyMode, proxyFetch } from "./client";

/**
 * Pure merge of two arrays of ID-keyed records (e.g. cloud + offline local).
 * Keeps every unique ID; when both sides contain the same ID, keeps whichever
 * has the newer `updatedAt` or `createdAt` timestamp (preferring `cloud` on tie).
 */
export function mergeCollectionRecords<
  T extends { id: string; createdAt?: string; updatedAt?: string },
>(cloud: T[], local: T[]): T[] {
  const byId = new Map<string, T>();
  const timeOf = (rec: T): number => {
    const raw = rec.updatedAt || rec.createdAt || "";
    const parsed = raw ? Date.parse(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  };

  for (const item of cloud) {
    if (!item || !item.id) continue;
    byId.set(String(item.id), item);
  }
  for (const item of local) {
    if (!item || !item.id) continue;
    const id = String(item.id);
    const prev = byId.get(id);
    if (!prev || timeOf(item) > timeOf(prev)) {
      byId.set(id, item);
    }
  }
  return Array.from(byId.values()).sort((a, b) => timeOf(b) - timeOf(a));
}

function isTestEnv(): boolean {
  try {
    if (
      typeof window !== "undefined" &&
      (window as any).__MRWATER_TEST_RUN__
    ) {
      return true;
    }
    const gProcess = (globalThis as any)?.process;
    if (
      gProcess?.env &&
      (gProcess.env.NODE_ENV === "test" || gProcess.env.VITEST)
    ) {
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export async function fetchAppCollection<T>(
  key: string,
): Promise<{ ok: boolean; data: T[] }> {
  if (isTestEnv()) return { ok: false, data: [] };

  if (isServerProxyMode()) {
    const res = await proxyFetch<{ success?: boolean; data?: T[] }>(
      `/api/collections/${encodeURIComponent(key)}`,
      { method: "GET" },
    );
    if (res.ok && Array.isArray(res.data?.data)) {
      return { ok: true, data: res.data.data };
    }
    return { ok: false, data: [] };
  }

  const client = getSupabaseClient();
  if (!client) return { ok: false, data: [] };

  try {
    const { data, error } = await client
      .from("app_collections")
      .select("data")
      .eq("key", key)
      .maybeSingle();
    if (error) return { ok: false, data: [] };
    return {
      ok: true,
      data: Array.isArray(data?.data) ? (data.data as T[]) : [],
    };
  } catch {
    return { ok: false, data: [] };
  }
}

export async function saveAppCollection<T>(
  key: string,
  records: T[],
): Promise<boolean> {
  if (isTestEnv()) return false;

  if (isServerProxyMode()) {
    const res = await proxyFetch<{ success?: boolean }>(
      `/api/collections/${encodeURIComponent(key)}`,
      {
        method: "PUT",
        body: JSON.stringify({ data: records }),
      },
    );
    return res.ok;
  }

  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from("app_collections").upsert(
      {
        key,
        data: records,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    return !error;
  } catch {
    return false;
  }
}
