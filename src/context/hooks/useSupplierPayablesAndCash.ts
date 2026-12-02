import React, { useEffect, useRef, useState } from "react";
import {
  deleteSupplierPaymentsInSupabase,
  dropDeletedFromList,
  isServerProxyMode,
  pullDeletionLogFromSupabase,
  pushCashEntriesToSupabase,
  pushDeletionRecordsToSupabase,
  pushSupplierPaymentsToSupabase,
} from "../../lib/supabase";
import type {
  AuthUser,
  CashAccount,
  CashBookEntry,
  CashBookKind,
  CashBoxEntry,
  CashBoxSourceType,
  GRN,
  OrganizationProfile,
  SupplierCreditNote,
  SupplierPayment,
  SupplierPaymentMode,
} from "../../types";
import {
  buildCashBookReversal,
  cashBookReversalBlocker,
} from "../../utils/cashBook";
import { todayISO } from "../../utils/dateLocal";
import {
  addSupplierPaymentTombstones,
  loadCachedCashBoxEntries,
  loadCachedCashEntries,
  loadCachedSupplierPayments,
  loadCashBoxEntries,
  loadCashEntries,
  loadSupplierPayments,
  mergeCashBoxEntryLists,
  mergeCashEntryLists,
  mergeSupplierPaymentLists,
  saveCashBoxEntries,
  saveCashEntries,
  saveSupplierPayments,
  withoutDeletedSupplierPayments,
} from "../../utils/storage";
import { addCashBoxTombstones, readCashBoxTombstones } from "../ledgerHelpers";
import {
  buildSupplierPaymentReversal,
  buildSupplierPaymentRows,
  normSupplierName,
  round2,
  supplierPaymentReversalBlocker,
} from "../../utils/supplierLedger";

export interface RecordSupplierPaymentParams {
  supplierName: string;
  amount: number;
  date: string;
  mode: SupplierPaymentMode;
  targetGrnId?: string;
  asAdvanceOnly?: boolean;
  allocateOnlyToTarget?: boolean;
  reference?: string;
  note?: string;
}

export interface AddCashBookEntryParams {
  date: string;
  kind: CashBookKind;
  amount: number;
  account: CashAccount;
  note?: string;
}

export interface AddCashBoxEntryParams {
  date: string;
  sourceType: CashBoxSourceType;
  salesmanId?: string;
  sourceName: string;
  amount: number;
  note?: string;
}

export interface UseSupplierPayablesAndCashParams {
  currentUser?: AuthUser | null;
  currentUserRef: React.MutableRefObject<AuthUser | null>;
  grns: GRN[];
  supplierCreditNotes?: SupplierCreditNote[];
  orgProfile: OrganizationProfile;
  notify?: (message: string) => void;
}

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

export function useSupplierPayablesAndCash({
  currentUser,
  currentUserRef,
  grns,
  supplierCreditNotes = [],
  orgProfile,
  notify,
}: UseSupplierPayablesAndCashParams) {
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>(() =>
    loadCachedSupplierPayments(),
  );
  const [cashEntries, setCashEntries] = useState<CashBookEntry[]>(() =>
    loadCachedCashEntries(),
  );
  const [cashBoxEntries, setCashBoxEntries] = useState<CashBoxEntry[]>(() =>
    mergeCashBoxEntryLists(readCashBoxTombstones(), loadCachedCashBoxEntries()),
  );

  const supplierPaymentsRef = useRef<SupplierPayment[]>(supplierPayments);
  const cashEntriesRef = useRef<CashBookEntry[]>(cashEntries);
  const cashBoxEntriesRef = useRef<CashBoxEntry[]>(cashBoxEntries);
  const grnsRef = useRef<GRN[]>(grns);
  const supplierCreditNotesRef = useRef<SupplierCreditNote[]>(supplierCreditNotes);
  const orgProfileRef = useRef<OrganizationProfile>(orgProfile);

  supplierPaymentsRef.current = supplierPayments;
  cashEntriesRef.current = cashEntries;
  cashBoxEntriesRef.current = cashBoxEntries;
  grnsRef.current = grns;
  supplierCreditNotesRef.current = supplierCreditNotes;
  orgProfileRef.current = orgProfile;

  const spReadyRef = useRef(false);
  const ceReadyRef = useRef(false);
  const cbReadyRef = useRef(false);
  const hadSpRef = useRef(supplierPayments.length > 0);
  const hadCeRef = useRef(cashEntries.length > 0);
  const hadCbRef = useRef(cashBoxEntries.length > 0);

  const isSalesmanSession = () =>
    isServerProxyMode() &&
    (!currentUserRef.current || currentUserRef.current.role === "salesman");

  const refreshSupplierPaymentsFromCloud = async () => {
    if (isSalesmanSession()) return;
    const remote = await loadSupplierPayments().catch(() => []);
    const merged = await dropDeletedFromList(
      "supplier_payment",
      withoutDeletedSupplierPayments(
        mergeSupplierPaymentLists(remote, supplierPaymentsRef.current),
      ),
    );
    setSupplierPayments((local) =>
      JSON.stringify(merged) === JSON.stringify(local) ? local : merged,
    );
  };

  const refreshCashEntriesFromCloud = async () => {
    if (isSalesmanSession()) return;
    const remote = await loadCashEntries().catch(() => []);
    setCashEntries((local) => {
      const merged = mergeCashEntryLists(remote, local);
      return JSON.stringify(merged) === JSON.stringify(local) ? local : merged;
    });
  };

  const refreshCashBoxEntriesFromCloud = async () => {
    if (isSalesmanSession()) return;
    const log = await pullDeletionLogFromSupabase().catch(() => []);
    addCashBoxTombstones(log.filter((r) => r.kind === "cash_box_entry").map((r) => r.id));
    const dead = readCashBoxTombstones();
    const remote = await loadCashBoxEntries().catch(() => []);
    setCashBoxEntries((local) => {
      const merged = mergeCashBoxEntryLists(dead, remote, local);
      return JSON.stringify(merged) === JSON.stringify(local) ? local : merged;
    });
  };

  useEffect(() => {
    if (isServerProxyMode() && (!currentUser || currentUser.role === "salesman")) {
      spReadyRef.current = false;
      ceReadyRef.current = false;
      cbReadyRef.current = false;
      return;
    }
    let alive = true;
    (async () => {
      await Promise.all([
        refreshSupplierPaymentsFromCloud(),
        refreshCashEntriesFromCloud(),
        refreshCashBoxEntriesFromCloud(),
      ]);
      if (!alive) return;
      spReadyRef.current = true;
      ceReadyRef.current = true;
      cbReadyRef.current = true;
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (supplierPayments.length > 0) hadSpRef.current = true;
    if (!spReadyRef.current) return;
    if (isSalesmanSession()) return;
    if (!hadSpRef.current && supplierPayments.length === 0) return;
    saveSupplierPayments(supplierPayments)
      .then((merged) => {
        if (!isServerProxyMode() && merged.length > 0) {
          pushSupplierPaymentsToSupabase(merged).catch(() => {});
        }
        if (
          merged.length !== supplierPaymentsRef.current.length ||
          JSON.stringify(merged) !== JSON.stringify(supplierPaymentsRef.current)
        ) {
          setSupplierPayments(merged);
        }
      })
      .catch(() => {});
  }, [supplierPayments]);

  useEffect(() => {
    if (cashEntries.length > 0) hadCeRef.current = true;
    if (!ceReadyRef.current) return;
    if (isSalesmanSession()) return;
    if (!hadCeRef.current && cashEntries.length === 0) return;
    saveCashEntries(cashEntries)
      .then((merged) => {
        if (!isServerProxyMode() && merged.length > 0) {
          pushCashEntriesToSupabase(merged).catch(() => {});
        }
        if (
          merged.length !== cashEntriesRef.current.length ||
          JSON.stringify(merged) !== JSON.stringify(cashEntriesRef.current)
        ) {
          setCashEntries(merged);
        }
      })
      .catch(() => {});
  }, [cashEntries]);

  useEffect(() => {
    if (cashBoxEntries.length > 0) hadCbRef.current = true;
    if (!cbReadyRef.current) return;
    if (isSalesmanSession()) return;
    if (!hadCbRef.current && cashBoxEntries.length === 0) return;
    saveCashBoxEntries(cashBoxEntries, readCashBoxTombstones())
      .then((merged) => {
        if (
          merged.length !== cashBoxEntriesRef.current.length ||
          JSON.stringify(merged) !== JSON.stringify(cashBoxEntriesRef.current)
        ) {
          setCashBoxEntries(merged);
        }
      })
      .catch(() => {});
  }, [cashBoxEntries]);

  const recordSupplierPayment = (
    params: RecordSupplierPaymentParams,
  ): { ok: true; created: SupplierPayment[] } | { ok: false; error: string } => {
    const cleanSupplier = String(params.supplierName || "").trim();
    if (!cleanSupplier) {
      const error = "Please select a supplier.";
      notify?.(error);
      return { ok: false, error };
    }
    const amt = round2(Number(params.amount) || 0);
    if (!(amt > 0)) {
      const error = "Payment amount must be greater than zero.";
      notify?.(error);
      return { ok: false, error };
    }
    const mode = VALID_PAY_MODES.has(params.mode) ? params.mode : "cash";
    const nowIso = new Date().toISOString();
    let seq = 0;
    const created = buildSupplierPaymentRows({
      supplierName: cleanSupplier,
      amount: amt,
      date: String(params.date || todayISO()).slice(0, 10),
      mode,
      reference: params.reference,
      note: params.note,
      recordedBy: currentUserRef.current?.name || "Admin",
      grns: grnsRef.current,
      supplierPayments: supplierPaymentsRef.current,
      supplierCreditNotes: supplierCreditNotesRef.current,
      openingPosition: orgProfileRef.current,
      targetGrnId: params.targetGrnId,
      asAdvanceOnly: params.asAdvanceOnly,
      allocateOnlyToTarget: params.allocateOnlyToTarget,
      nowIso,
      newId: (tag = "sp") =>
        `${tag}_${Date.now().toString(36)}_${(++seq).toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    });

    if (created.length === 0) {
      const error = "Nothing to record for this payment.";
      notify?.(error);
      return { ok: false, error };
    }

    const next = mergeSupplierPaymentLists(created, supplierPaymentsRef.current);
    supplierPaymentsRef.current = next;
    hadSpRef.current = true;
    setSupplierPayments(next);
    return { ok: true, created };
  };

  const reverseSupplierPayment = (
    paymentId: string,
    reason?: string,
  ): { ok: true; reversal: SupplierPayment } | { ok: false; error: string } => {
    const target = supplierPaymentsRef.current.find((p) => String(p.id) === String(paymentId));
    if (!target) {
      const error = "Supplier payment record not found.";
      notify?.(error);
      return { ok: false, error };
    }
    const blocker = supplierPaymentReversalBlocker(target, supplierPaymentsRef.current);
    if (blocker) {
      notify?.(blocker);
      return { ok: false, error: blocker };
    }
    const nowIso = new Date().toISOString();
    const reversal = buildSupplierPaymentReversal(target, {
      id: `sprev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      nowIso,
      today: todayISO(),
      by: currentUserRef.current?.name || "Admin",
      reason,
    });
    const next = mergeSupplierPaymentLists([reversal], supplierPaymentsRef.current);
    supplierPaymentsRef.current = next;
    hadSpRef.current = true;
    setSupplierPayments(next);
    return { ok: true, reversal };
  };

  const deleteSupplierPayment = (
    paymentId: string,
    reason?: string,
  ): { ok: true; deleted: SupplierPayment[] } | { ok: false; error: string } => {
    const current = supplierPaymentsRef.current;
    const target = current.find((p) => String(p.id) === String(paymentId));
    if (!target) {
      const error = "Supplier payment record not found.";
      notify?.(error);
      return { ok: false, error };
    }
    const deleted = current.filter(
      (p) =>
        String(p.id) === String(paymentId) ||
        (p.reversalOf && String(p.reversalOf) === String(paymentId)),
    );
    const deletedIds = deleted.map((p) => String(p.id));
    const remaining = current.filter((p) => !deletedIds.includes(String(p.id)));

    addSupplierPaymentTombstones(deletedIds);
    supplierPaymentsRef.current = remaining;
    hadSpRef.current = true;
    setSupplierPayments(remaining);

    deleteSupplierPaymentsInSupabase(
      deletedIds,
      currentUserRef.current?.name || "Admin",
      reason || "",
      target.supplierName,
    ).catch(() => {});

    return { ok: true, deleted };
  };

  const deleteSupplierPaymentsForSupplier = (
    supplierName: string,
    reason?: string,
  ): { ok: true; deleted: SupplierPayment[] } | { ok: false; error: string } => {
    const key = normSupplierName(supplierName);
    if (!key) {
      const error = "Supplier name is required.";
      notify?.(error);
      return { ok: false, error };
    }
    const current = supplierPaymentsRef.current;
    const deleted = current.filter((p) => normSupplierName(p.supplierName) === key);
    if (deleted.length === 0) {
      const error = "No supplier payment records found for this supplier.";
      notify?.(error);
      return { ok: false, error };
    }
    const deletedIds = deleted.map((p) => String(p.id));
    const remaining = current.filter((p) => normSupplierName(p.supplierName) !== key);

    addSupplierPaymentTombstones(deletedIds);
    supplierPaymentsRef.current = remaining;
    hadSpRef.current = true;
    setSupplierPayments(remaining);

    deleteSupplierPaymentsInSupabase(
      deletedIds,
      currentUserRef.current?.name || "Admin",
      reason || "",
      supplierName,
    ).catch(() => {});

    return { ok: true, deleted };
  };

  const addCashBookEntry = (
    input: AddCashBookEntryParams,
  ): { ok: true; entry: CashBookEntry } | { ok: false; error: string } => {
    if (!VALID_CASH_KINDS.has(input.kind)) {
      const error = "Invalid cash book entry type.";
      notify?.(error);
      return { ok: false, error };
    }
    const amt = round2(Number(input.amount) || 0);
    if (!(amt > 0)) {
      const error = "Amount must be greater than zero.";
      notify?.(error);
      return { ok: false, error };
    }
    let account: CashAccount = input.account === "bank" ? "bank" : "cash";
    if (input.kind === "bank_deposit") account = "cash";
    if (input.kind === "bank_withdrawal") account = "bank";

    const nowIso = new Date().toISOString();
    const entry: CashBookEntry = {
      id: `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      date: String(input.date || todayISO()).slice(0, 10),
      kind: input.kind,
      amount: amt,
      account,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      recordedBy: currentUserRef.current?.name || "Admin",
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const next = mergeCashEntryLists([entry], cashEntriesRef.current);
    cashEntriesRef.current = next;
    hadCeRef.current = true;
    setCashEntries(next);
    return { ok: true, entry };
  };

  const reverseCashBookEntry = (
    entryId: string,
    reason?: string,
  ): { ok: true; reversal: CashBookEntry } | { ok: false; error: string } => {
    const target = cashEntriesRef.current.find((e) => String(e.id) === String(entryId));
    if (!target) {
      const error = "Cash book entry not found.";
      notify?.(error);
      return { ok: false, error };
    }
    const blocker = cashBookReversalBlocker(target, cashEntriesRef.current);
    if (blocker) {
      notify?.(blocker);
      return { ok: false, error: blocker };
    }
    const nowIso = new Date().toISOString();
    const reversal = buildCashBookReversal(target, {
      id: `cbrev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      nowIso,
      today: todayISO(),
      by: currentUserRef.current?.name || "Admin",
      reason,
    });
    const next = mergeCashEntryLists([reversal], cashEntriesRef.current);
    cashEntriesRef.current = next;
    hadCeRef.current = true;
    setCashEntries(next);
    return { ok: true, reversal };
  };

  const addCashBoxEntry = (
    input: AddCashBoxEntryParams,
  ): { ok: true; entry: CashBoxEntry } | { ok: false; error: string } => {
    const amt = round2(Number(input.amount) || 0);
    if (!(amt > 0)) {
      const error = "Amount must be greater than zero.";
      notify?.(error);
      return { ok: false, error };
    }
    const sourceName = String(input.sourceName || "").trim();
    if (!sourceName) {
      const error = "Please select a salesman or enter a source name.";
      notify?.(error);
      return { ok: false, error };
    }
    const nowIso = new Date().toISOString();
    const entry: CashBoxEntry = {
      id: `cbox_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      date: String(input.date || todayISO()).slice(0, 10),
      sourceType: input.sourceType === "salesman" ? "salesman" : "other",
      ...(input.sourceType === "salesman" && input.salesmanId ? { salesmanId: String(input.salesmanId) } : {}),
      sourceName,
      amount: amt,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      recordedBy: currentUserRef.current?.name || "Admin",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const next = mergeCashBoxEntryLists(readCashBoxTombstones(), [entry], cashBoxEntriesRef.current);
    cashBoxEntriesRef.current = next;
    hadCbRef.current = true;
    setCashBoxEntries(next);
    return { ok: true, entry };
  };

  const updateCashBoxEntry = (
    entryId: string,
    patch: Partial<Omit<CashBoxEntry, "id" | "createdAt">>,
  ): { ok: true; entry: CashBoxEntry } | { ok: false; error: string } => {
    const target = cashBoxEntriesRef.current.find((e) => String(e.id) === String(entryId));
    if (!target) {
      const error = "Cash box entry not found.";
      notify?.(error);
      return { ok: false, error };
    }
    const nextAmt = patch.amount !== undefined ? round2(Number(patch.amount) || 0) : target.amount;
    if (!(nextAmt > 0)) {
      const error = "Amount must be greater than zero.";
      notify?.(error);
      return { ok: false, error };
    }
    const nextSourceName = patch.sourceName !== undefined ? String(patch.sourceName || "").trim() : target.sourceName;
    if (!nextSourceName) {
      const error = "Source name is required.";
      notify?.(error);
      return { ok: false, error };
    }
    const nextType: CashBoxSourceType =
      patch.sourceType !== undefined
        ? patch.sourceType === "salesman"
          ? "salesman"
          : "other"
        : target.sourceType;
    const updated: CashBoxEntry = {
      ...target,
      ...(patch.date !== undefined ? { date: String(patch.date || todayISO()).slice(0, 10) } : {}),
      sourceType: nextType,
      sourceName: nextSourceName,
      amount: nextAmt,
      salesmanId:
        nextType === "salesman"
          ? patch.salesmanId !== undefined
            ? patch.salesmanId || undefined
            : target.salesmanId
          : undefined,
      note: patch.note !== undefined ? patch.note.trim() || undefined : target.note,
      updatedAt: new Date().toISOString(),
    };
    const next = mergeCashBoxEntryLists(
      readCashBoxTombstones(),
      cashBoxEntriesRef.current.map((e) => (String(e.id) === String(entryId) ? updated : e)),
    );
    cashBoxEntriesRef.current = next;
    hadCbRef.current = true;
    setCashBoxEntries(next);
    return { ok: true, entry: updated };
  };

  const deleteCashBoxEntry = (
    entryId: string,
    reason?: string,
  ): { ok: true } | { ok: false; error: string } => {
    const target = cashBoxEntriesRef.current.find((e) => String(e.id) === String(entryId));
    addCashBoxTombstones([String(entryId)]);
    if (target) {
      pushDeletionRecordsToSupabase([
        {
          kind: "cash_box_entry",
          id: String(entryId),
          name: target.sourceName,
          deletedAt: new Date().toISOString(),
          by: currentUserRef.current?.name || "Admin",
          reason: reason?.trim() || undefined,
          note: `₹${target.amount} from ${target.sourceName} on ${target.date}`,
        },
      ]).catch(() => {});
    }
    const remaining = cashBoxEntriesRef.current.filter((e) => String(e.id) !== String(entryId));
    cashBoxEntriesRef.current = remaining;
    hadCbRef.current = true;
    setCashBoxEntries(remaining);
    return { ok: true };
  };

  return {
    supplierPayments,
    setSupplierPayments,
    supplierPaymentsRef,
    refreshSupplierPaymentsFromCloud,
    recordSupplierPayment,
    reverseSupplierPayment,
    deleteSupplierPayment,
    deleteSupplierPaymentsForSupplier,
    cashEntries,
    setCashEntries,
    cashEntriesRef,
    refreshCashEntriesFromCloud,
    addCashBookEntry,
    reverseCashBookEntry,
    cashBoxEntries,
    setCashBoxEntries,
    cashBoxEntriesRef,
    refreshCashBoxEntriesFromCloud,
    addCashBoxEntry,
    updateCashBoxEntry,
    deleteCashBoxEntry,
  };
}
