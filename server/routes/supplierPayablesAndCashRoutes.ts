import type { Express } from "express";
import type {
  CashAccount,
  CashBookEntry,
  CashBookKind,
  SupplierPayment,
  SupplierPaymentMode,
} from "../../src/types";
import {
  buildCashBookReversal,
  cashBookReversalBlocker,
} from "../../src/utils/cashBook";
import { todayISO } from "../../src/utils/dateLocal";
import {
  buildSupplierPaymentReversal,
  round2,
  supplierPaymentReversalBlocker,
} from "../../src/utils/supplierLedger";
import {
  flushDiskCollectionsNow,
  getCollectionData,
  isSupabaseAvailable,
  setCollectionData,
  supabase,
  syncNormalizedRows,
  withSupabaseTimeout,
} from "../supabaseStore";
import { emitSyncEvent } from "../syncEvents";
import {
  mapAppCashEntryToDb,
  mapAppSupplierPaymentToDb,
  mapDbCashEntryToApp,
  mapDbSupplierPaymentToApp,
  sanitizeDate,
} from "./syncHelpers";

const VALID_PAY_MODES = new Set<SupplierPaymentMode>([
  "cash",
  "upi",
  "bank",
  "cheque",
  "other",
]);

const VALID_CASH_KINDS = new Set<CashBookKind>([
  "bank_deposit",
  "bank_withdrawal",
  "owner_capital_in",
  "owner_drawing",
  "other_in",
  "other_out",
]);

const stampOf = (r: { updatedAt?: string; createdAt?: string }): number =>
  Date.parse(r?.updatedAt || r?.createdAt || "") || 0;

function mergeNewestById<T extends { id: string; updatedAt?: string; createdAt?: string }>(
  ...lists: T[][]
): T[] {
  const byId = new Map<string, T>();
  for (const list of lists) {
    for (const item of list || []) {
      if (!item?.id) continue;
      const id = String(item.id);
      const cur = byId.get(id);
      if (!cur || stampOf(item) >= stampOf(cur)) {
        byId.set(id, item);
      }
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) =>
      String((b as any).date || "").localeCompare(String((a as any).date || "")) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
  );
}

async function readSupplierPaymentsMerged(): Promise<SupplierPayment[]> {
  const local = await getCollectionData("supplier_payments").catch(() => []);
  const lists: SupplierPayment[][] = [
    Array.isArray(local) ? (local as SupplierPayment[]) : [],
  ];
  if (isSupabaseAvailable()) {
    try {
      const { data, error }: any = await withSupabaseTimeout(
        supabase
          .from("supplier_payments")
          .select("*")
          .order("date", { ascending: false })
          .limit(5000),
        2500,
      );
      if (!error && Array.isArray(data)) {
        lists.push(data.map(mapDbSupplierPaymentToApp) as SupplierPayment[]);
      }
    } catch {
      // ignore if table not migrated yet
    }
  }
  return mergeNewestById(...lists);
}

async function readCashEntriesMerged(): Promise<CashBookEntry[]> {
  const local = await getCollectionData("cash_entries").catch(() => []);
  const lists: CashBookEntry[][] = [
    Array.isArray(local) ? (local as CashBookEntry[]) : [],
  ];
  if (isSupabaseAvailable()) {
    try {
      const { data, error }: any = await withSupabaseTimeout(
        supabase
          .from("cash_entries")
          .select("*")
          .order("date", { ascending: false })
          .limit(5000),
        2500,
      );
      if (!error && Array.isArray(data)) {
        lists.push(data.map(mapDbCashEntryToApp) as CashBookEntry[]);
      }
    } catch {
      // ignore if table not migrated yet
    }
  }
  return mergeNewestById(...lists);
}

function normalizeSupplierPaymentInput(raw: any): { ok: true; value: SupplierPayment } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid supplier payment payload" };
  }
  const supplierName = String(raw.supplierName ?? raw.supplier_name ?? "").trim();
  if (!supplierName) {
    return { ok: false, error: "Supplier name is required" };
  }
  const modeRaw = String(raw.mode || "cash").toLowerCase() as SupplierPaymentMode;
  if (!VALID_PAY_MODES.has(modeRaw)) {
    return { ok: false, error: `Invalid payment mode '${raw.mode}'` };
  }
  const numAmount = round2(Number(raw.amount));
  const reversalOf = raw.reversalOf || raw.reversal_of ? String(raw.reversalOf || raw.reversal_of) : undefined;
  if (!Number.isFinite(numAmount) || numAmount === 0) {
    return { ok: false, error: "Amount must be non-zero" };
  }
  if (!reversalOf && numAmount <= 0) {
    return { ok: false, error: "Supplier payment amount must be positive" };
  }
  const nowIso = new Date().toISOString();
  const createdAt = raw.createdAt || raw.created_at || nowIso;
  const date = sanitizeDate(raw.date) || sanitizeDate(createdAt) || todayISO();
  const id = String(
    raw.id || `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
  );
  const grnId = raw.grnId || raw.grn_id ? String(raw.grnId || raw.grn_id) : undefined;

  return {
    ok: true,
    value: {
      id,
      supplierName,
      ...(grnId ? { grnId } : {}),
      date,
      amount: reversalOf ? round2(-Math.abs(numAmount)) : numAmount,
      mode: modeRaw,
      ...(raw.reference ? { reference: String(raw.reference).trim() } : {}),
      ...(raw.note ? { note: String(raw.note).trim() } : {}),
      ...(raw.recordedBy || raw.recorded_by
        ? { recordedBy: String(raw.recordedBy || raw.recorded_by) }
        : {}),
      createdAt,
      updatedAt: raw.updatedAt || raw.updated_at || nowIso,
      ...(reversalOf ? { reversalOf } : {}),
      ...(raw.isAdvance || raw.is_advance ? { isAdvance: true } : {}),
    },
  };
}

function normalizeCashEntryInput(raw: any): { ok: true; value: CashBookEntry } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid cash book entry payload" };
  }
  const kindRaw = String(raw.kind || "") as CashBookKind;
  if (!VALID_CASH_KINDS.has(kindRaw)) {
    return { ok: false, error: `Invalid cash book kind '${raw.kind}'` };
  }
  const numAmount = round2(Number(raw.amount));
  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    return { ok: false, error: "Cash book entry amount must be positive" };
  }
  let account: CashAccount =
    raw.account === "bank" ? "bank" : raw.account === "cash" ? "cash" : kindRaw === "bank_withdrawal" ? "bank" : "cash";
  if (kindRaw === "bank_deposit") account = "cash";
  if (kindRaw === "bank_withdrawal") account = "bank";

  const nowIso = new Date().toISOString();
  const createdAt = raw.createdAt || raw.created_at || nowIso;
  const date = sanitizeDate(raw.date) || sanitizeDate(createdAt) || todayISO();
  const id = String(
    raw.id || `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
  );
  const reversalOf = raw.reversalOf || raw.reversal_of ? String(raw.reversalOf || raw.reversal_of) : undefined;

  return {
    ok: true,
    value: {
      id,
      date,
      kind: kindRaw,
      amount: numAmount,
      account,
      ...(raw.note ? { note: String(raw.note).trim() } : {}),
      ...(raw.recordedBy || raw.recorded_by
        ? { recordedBy: String(raw.recordedBy || raw.recorded_by) }
        : {}),
      createdAt,
      updatedAt: raw.updatedAt || raw.updated_at || nowIso,
      ...(reversalOf ? { reversalOf } : {}),
    },
  };
}

export function registerSupplierPayablesAndCashRoutes(
  app: Express,
  resolveAuth: (req: any) => Promise<any>,
) {
  const requireAdmin = async (req: any, res: any) => {
    const who = (req as any).authUser || (await resolveAuth(req).catch(() => null));
    if (who?.r === "salesman") {
      res.status(403).json({
        error: "Only the administrator can do this.",
        code: "ADMIN_ONLY",
      });
      return null;
    }
    return who || { r: "admin", n: "Admin" };
  };

  // =========================================================================
  // SUPPLIER PAYMENTS (Owner-only)
  // =========================================================================
  app.get("/api/supplier-payments", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const list = await readSupplierPaymentsMerged();
      return res.json({ success: true, data: list });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to fetch supplier payments",
        data: [],
      });
    }
  });

  app.post("/api/supplier-payments", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const rawBody = req.body;
      const parsed = normalizeSupplierPaymentInput({
        ...rawBody,
        recordedBy: rawBody?.recordedBy || who?.n || "Admin",
      });
      if (!parsed.ok) {
        return res.status(400).json({ error: parsed.error });
      }
      const entry = parsed.value;
      const existing = await readSupplierPaymentsMerged();
      if (entry.reversalOf) {
        const target = existing.find((x) => String(x.id) === String(entry.reversalOf));
        if (!target) {
          return res.status(404).json({ error: "Original supplier payment not found" });
        }
        const blocker = supplierPaymentReversalBlocker(target, existing);
        if (blocker) {
          return res.status(409).json({ error: blocker });
        }
      }

      const merged = mergeNewestById(existing, [entry]);
      await setCollectionData("supplier_payments", merged);
      if (isSupabaseAvailable()) {
        await syncNormalizedRows("supplier_payments", [
          mapAppSupplierPaymentToDb(entry),
        ]).catch(() => {});
      }
      flushDiskCollectionsNow();
      emitSyncEvent({ topic: "supplier_payments" });
      return res.status(201).json({ success: true, data: entry });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to save supplier payment",
      });
    }
  });

  app.put("/api/supplier-payments", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const payload =
        req.body?.supplierPayments || req.body?.payments || req.body?.data || req.body;
      const incomingRaw = Array.isArray(payload)
        ? payload
        : payload && typeof payload === "object" && payload.id
          ? [payload]
          : null;
      if (!incomingRaw) {
        return res.status(400).json({ error: "Invalid payload for supplier payments" });
      }

      const normalized: SupplierPayment[] = [];
      for (const item of incomingRaw) {
        const parsed = normalizeSupplierPaymentInput(item);
        if (!parsed.ok) {
          return res.status(400).json({ error: parsed.error });
        }
        normalized.push(parsed.value);
      }

      const existing = await readSupplierPaymentsMerged();
      const merged = mergeNewestById(existing, normalized);
      await setCollectionData("supplier_payments", merged);
      if (isSupabaseAvailable() && merged.length > 0) {
        await syncNormalizedRows(
          "supplier_payments",
          merged.map(mapAppSupplierPaymentToDb),
        ).catch(() => {});
      }
      flushDiskCollectionsNow();
      emitSyncEvent({ topic: "supplier_payments" });
      return res.json({ success: true, count: merged.length, data: merged });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to update supplier payments",
      });
    }
  });

  app.post("/api/supplier-payments/:id/reverse", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const { id } = req.params;
      const existing = await readSupplierPaymentsMerged();
      const target = existing.find((x) => String(x.id) === String(id));
      if (!target) {
        return res.status(404).json({ error: "Supplier payment not found" });
      }
      const blocker = supplierPaymentReversalBlocker(target, existing);
      if (blocker) {
        return res.status(409).json({ error: blocker });
      }
      const nowIso = new Date().toISOString();
      const reversal = buildSupplierPaymentReversal(target, {
        id: `sprev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        nowIso,
        today: todayISO(),
        by: String(req.body?.by || who?.n || "Admin"),
        reason: req.body?.reason ? String(req.body.reason) : undefined,
      });
      const merged = mergeNewestById(existing, [reversal]);
      await setCollectionData("supplier_payments", merged);
      if (isSupabaseAvailable()) {
        await syncNormalizedRows("supplier_payments", [
          mapAppSupplierPaymentToDb(reversal),
        ]).catch(() => {});
      }
      flushDiskCollectionsNow();
      emitSyncEvent({ topic: "supplier_payments" });
      return res.status(201).json({ success: true, data: reversal });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to reverse supplier payment",
      });
    }
  });

  // =========================================================================
  // CASH BOOK ENTRIES (Owner-only)
  // =========================================================================
  app.get("/api/cash-book", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const list = await readCashEntriesMerged();
      return res.json({ success: true, data: list });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to fetch cash book entries",
        data: [],
      });
    }
  });

  app.post("/api/cash-book", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const rawBody = req.body;
      const parsed = normalizeCashEntryInput({
        ...rawBody,
        recordedBy: rawBody?.recordedBy || who?.n || "Admin",
      });
      if (!parsed.ok) {
        return res.status(400).json({ error: parsed.error });
      }
      const entry = parsed.value;
      const existing = await readCashEntriesMerged();
      if (entry.reversalOf) {
        const target = existing.find((x) => String(x.id) === String(entry.reversalOf));
        if (!target) {
          return res.status(404).json({ error: "Original cash book entry not found" });
        }
        const blocker = cashBookReversalBlocker(target, existing);
        if (blocker) {
          return res.status(409).json({ error: blocker });
        }
      }

      const merged = mergeNewestById(existing, [entry]);
      await setCollectionData("cash_entries", merged);
      if (isSupabaseAvailable()) {
        await syncNormalizedRows("cash_entries", [
          mapAppCashEntryToDb(entry),
        ]).catch(() => {});
      }
      flushDiskCollectionsNow();
      emitSyncEvent({ topic: "cash_entries" });
      return res.status(201).json({ success: true, data: entry });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to save cash book entry",
      });
    }
  });

  app.put("/api/cash-book", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const payload =
        req.body?.cashEntries || req.body?.entries || req.body?.data || req.body;
      const incomingRaw = Array.isArray(payload)
        ? payload
        : payload && typeof payload === "object" && payload.id
          ? [payload]
          : null;
      if (!incomingRaw) {
        return res.status(400).json({ error: "Invalid payload for cash book" });
      }

      const normalized: CashBookEntry[] = [];
      for (const item of incomingRaw) {
        const parsed = normalizeCashEntryInput(item);
        if (!parsed.ok) {
          return res.status(400).json({ error: parsed.error });
        }
        normalized.push(parsed.value);
      }

      const existing = await readCashEntriesMerged();
      const merged = mergeNewestById(existing, normalized);
      await setCollectionData("cash_entries", merged);
      if (isSupabaseAvailable() && merged.length > 0) {
        await syncNormalizedRows(
          "cash_entries",
          merged.map(mapAppCashEntryToDb),
        ).catch(() => {});
      }
      flushDiskCollectionsNow();
      emitSyncEvent({ topic: "cash_entries" });
      return res.json({ success: true, count: merged.length, data: merged });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to update cash book entries",
      });
    }
  });

  app.post("/api/cash-book/:id/reverse", async (req, res) => {
    try {
      const who = await requireAdmin(req, res);
      if (!who) return;
      const { id } = req.params;
      const existing = await readCashEntriesMerged();
      const target = existing.find((x) => String(x.id) === String(id));
      if (!target) {
        return res.status(404).json({ error: "Cash book entry not found" });
      }
      const blocker = cashBookReversalBlocker(target, existing);
      if (blocker) {
        return res.status(409).json({ error: blocker });
      }
      const nowIso = new Date().toISOString();
      const reversal = buildCashBookReversal(target, {
        id: `cbrev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        nowIso,
        today: todayISO(),
        by: String(req.body?.by || who?.n || "Admin"),
        reason: req.body?.reason ? String(req.body.reason) : undefined,
      });
      const merged = mergeNewestById(existing, [reversal]);
      await setCollectionData("cash_entries", merged);
      if (isSupabaseAvailable()) {
        await syncNormalizedRows("cash_entries", [
          mapAppCashEntryToDb(reversal),
        ]).catch(() => {});
      }
      flushDiskCollectionsNow();
      emitSyncEvent({ topic: "cash_entries" });
      return res.status(201).json({ success: true, data: reversal });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to reverse cash book entry",
      });
    }
  });
}
