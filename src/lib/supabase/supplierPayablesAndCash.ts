import { getSupabaseClient, isServerProxyMode, proxyFetch, sanitizeDate } from "./client";
import {
  dropDeletedFromList,
  pushDeletionRecordsToSupabase,
  writeCollectionMerged,
  type DeletionRecord,
} from "./tombstonesAndSync";
import { todayISO } from "../../utils/dateLocal";
import { round2 } from "../../utils/supplierLedger";
import type { CashAccount, CashBookEntry, CashBookKind, SupplierPayment, SupplierPaymentMode } from "../../types";

export function supplierPaymentToDbRow(p: SupplierPayment) {
  const createdAt = p.createdAt || new Date().toISOString();
  const updatedAt = p.updatedAt || createdAt;
  return {
    id: String(p.id),
    supplier_name: String(p.supplierName || ""),
    grn_id: p.grnId || null,
    date: sanitizeDate(p.date) || sanitizeDate(createdAt) || todayISO(),
    amount: round2(Number(p.amount) || 0),
    mode: p.mode || "cash",
    reference: p.reference ? String(p.reference) : null,
    note: p.note ? String(p.note) : null,
    recorded_by: p.recordedBy || null,
    reversal_of: p.reversalOf || null,
    is_advance: Boolean(p.isAdvance),
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function dbRowToSupplierPayment(r: any): SupplierPayment {
  const createdAt = r.created_at || r.createdAt || new Date().toISOString();
  return {
    id: String(r.id),
    supplierName: String(r.supplier_name ?? r.supplierName ?? ""),
    ...(r.grn_id || r.grnId ? { grnId: String(r.grn_id || r.grnId) } : {}),
    date: sanitizeDate(r.date) || sanitizeDate(createdAt) || todayISO(),
    amount: round2(Number(r.amount) || 0),
    mode: (r.mode || "cash") as SupplierPaymentMode,
    ...(r.reference ? { reference: String(r.reference) } : {}),
    ...(r.note ? { note: String(r.note) } : {}),
    ...(r.recorded_by || r.recordedBy ? { recordedBy: String(r.recorded_by || r.recordedBy) } : {}),
    createdAt,
    ...(r.updated_at || r.updatedAt ? { updatedAt: r.updated_at || r.updatedAt } : {}),
    ...(r.reversal_of || r.reversalOf ? { reversalOf: String(r.reversal_of || r.reversalOf) } : {}),
    ...(Boolean(r.is_advance ?? r.isAdvance) ? { isAdvance: true } : {}),
  };
}

export function cashEntryToDbRow(e: CashBookEntry) {
  const createdAt = e.createdAt || new Date().toISOString();
  const updatedAt = e.updatedAt || createdAt;
  return {
    id: String(e.id),
    date: sanitizeDate(e.date) || sanitizeDate(createdAt) || todayISO(),
    kind: e.kind || "other_in",
    amount: round2(Math.abs(Number(e.amount) || 0)),
    account: e.account === "bank" ? "bank" : "cash",
    note: e.note ? String(e.note) : null,
    recorded_by: e.recordedBy || null,
    reversal_of: e.reversalOf || null,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function dbRowToCashEntry(r: any): CashBookEntry {
  const createdAt = r.created_at || r.createdAt || new Date().toISOString();
  return {
    id: String(r.id),
    date: sanitizeDate(r.date) || sanitizeDate(createdAt) || todayISO(),
    kind: (r.kind || "other_in") as CashBookKind,
    amount: round2(Math.abs(Number(r.amount) || 0)),
    account: (r.account === "bank" ? "bank" : "cash") as CashAccount,
    ...(r.note ? { note: String(r.note) } : {}),
    ...(r.recorded_by || r.recordedBy ? { recordedBy: String(r.recorded_by || r.recordedBy) } : {}),
    createdAt,
    ...(r.updated_at || r.updatedAt ? { updatedAt: r.updated_at || r.updatedAt } : {}),
    ...(r.reversal_of || r.reversalOf ? { reversalOf: String(r.reversal_of || r.reversalOf) } : {}),
  };
}

export async function pushSupplierPaymentsToSupabase(payments: SupplierPayment[]): Promise<void> {
  if (!payments || payments.length === 0) return;
  const alive = await dropDeletedFromList("supplier_payment", payments);
  if (alive.length === 0) return;
  if (isServerProxyMode()) {
    await proxyFetch("/api/supplier-payments", {
      method: "PUT",
      body: JSON.stringify({ supplierPayments: alive }),
    });
    return;
  }
  const client = getSupabaseClient();
  if (!client) return;
  try {
    const rows = alive.filter((p) => p?.id).map(supplierPaymentToDbRow);
    for (let i = 0; i < rows.length; i += 500) {
      await client.from("supplier_payments").upsert(rows.slice(i, i + 500), { onConflict: "id" });
    }
    await writeCollectionMerged(client, "supplier_payments", alive).catch(() => {});
  } catch (e) {
    console.warn("Error persisting supplier payments to Supabase:", e);
  }
}

export async function deleteSupplierPaymentsInSupabase(
  ids: string[],
  by = "Admin",
  reason = "",
  supplierName = "",
): Promise<void> {
  const cleanIds = Array.from(new Set(ids.map((x) => String(x || "").trim()).filter(Boolean)));
  if (cleanIds.length === 0) return;

  if (isServerProxyMode()) {
    await proxyFetch("/api/supplier-payments/delete", {
      method: "POST",
      body: JSON.stringify({
        ids: cleanIds,
        by: by || "Admin",
        reason: reason || "",
        ...(supplierName ? { supplierName } : {}),
      }),
    });
    return;
  }

  const client = getSupabaseClient();
  if (!client) return;

  const now = new Date().toISOString();
  const records: DeletionRecord[] = cleanIds.map((id) => ({
    kind: "supplier_payment",
    id,
    ...(supplierName ? { name: supplierName } : {}),
    deletedAt: now,
    by: by || "Admin",
    ...(reason ? { reason } : {}),
  }));
  await pushDeletionRecordsToSupabase(records).catch(() => {});

  try {
    await client.from("supplier_payments").delete().in("id", cleanIds);
  } catch {
    // normalized table may not be migrated yet (020)
  }

  try {
    const dead = new Set(cleanIds);
    const { data: row } = await client
      .from("app_collections")
      .select("data")
      .eq("key", "supplier_payments")
      .maybeSingle();
    if (row && Array.isArray((row as any).data)) {
      const remaining = (row as any).data.filter((x: any) => !dead.has(String(x?.id || "")));
      await client
        .from("app_collections")
        .upsert(
          { key: "supplier_payments", data: remaining, updated_at: now },
          { onConflict: "key" },
        );
    }
  } catch {
    // ignore app_collections failure
  }
}

export async function pushCashEntriesToSupabase(entries: CashBookEntry[]): Promise<void> {
  if (!entries || entries.length === 0) return;
  if (isServerProxyMode()) {
    await proxyFetch("/api/cash-book", {
      method: "PUT",
      body: JSON.stringify({ cashEntries: entries }),
    });
    return;
  }
  const client = getSupabaseClient();
  if (!client) return;
  try {
    const rows = entries.filter((e) => e?.id && Number(e.amount) > 0).map(cashEntryToDbRow);
    for (let i = 0; i < rows.length; i += 500) {
      await client.from("cash_entries").upsert(rows.slice(i, i + 500), { onConflict: "id" });
    }
    await writeCollectionMerged(client, "cash_entries", entries).catch(() => {});
  } catch (e) {
    console.warn("Error persisting cash entries to Supabase:", e);
  }
}
