import type {
  GRN,
  OrganizationProfile,
  SupplierCreditNote,
  SupplierPayment,
  SupplierPaymentMode,
} from '../types';

export const round2 = (n: number): number =>
  Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export const normSupplierName = (name?: string | null): string =>
  String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

const dayOf = (s?: string | null): string => String(s || '').trim().slice(0, 10);

export const grnEffectiveDate = (g: Pick<GRN, 'inwardDate' | 'invoiceDate' | 'createdAt'>): string =>
  dayOf(g.inwardDate || g.invoiceDate || g.createdAt);

/** Known orphaned duplicate credit note record excluded during sync. */
const LEGACY_DUPLICATE_CREDIT_NOTE_ID = 'scn_mun0c32l27o8';

/** Returns true only when a credit note is marked settled and has a positive credited amount. */
export const isSettledSupplierCreditNote = (
  n?: Pick<SupplierCreditNote, 'id' | 'status' | 'actualAmount'> | null,
): boolean => {
  if (!n) return false;
  if (String(n.id || '') === LEGACY_DUPLICATE_CREDIT_NOTE_ID) return false;
  const status = String(n.status || '').trim().toLowerCase();
  const amt = round2(Number(n.actualAmount) || 0);
  return status === 'settled' && amt > 0.004;
};

/**
 * Keeps only settled, positive-amount credit notes and deduplicates mirror/duplicate
 * disposition or CN-number records so a single credit note never double-credits a GRN.
 */
export function settledSupplierCreditNotes(
  notes: SupplierCreditNote[] | undefined | null,
): SupplierCreditNote[] {
  const dedup = new Map<string, SupplierCreditNote>();
  for (const n of notes || []) {
    if (!isSettledSupplierCreditNote(n)) continue;
    const dispMatch = String(n.notes || '').match(/Linked disposition (disp_[a-z0-9]+)/i);
    const cnNo = String(n.creditNoteNumber || '').trim().toLowerCase();
    const supKey = normSupplierName(n.supplierName);
    const key = dispMatch
      ? `disp_${dispMatch[1].toLowerCase()}`
      : cnNo
        ? `cn_${supKey}_${cnNo}`
        : String(n.id);
    const prev = dedup.get(key);
    if (!prev) {
      dedup.set(key, n);
      continue;
    }
    const nAmt = round2(Number(n.actualAmount) || 0);
    const prevAmt = round2(Number(prev.actualAmount) || 0);
    const preferNew =
      (n.grnId && !prev.grnId) ||
      nAmt > prevAmt ||
      (nAmt === prevAmt && String(n.updatedAt || '') > String(prev.updatedAt || ''));
    if (preferNew) dedup.set(key, n);
  }
  return Array.from(dedup.values());
}

export const creditNoteEffectiveDate = (
  n: Pick<SupplierCreditNote, 'creditNoteDate' | 'updatedAt' | 'createdAt'>,
): string => dayOf(n.creditNoteDate || n.updatedAt || n.createdAt);

export const isSupplierPaymentReversal = (p: Pick<SupplierPayment, 'reversalOf'>): boolean =>
  Boolean(p?.reversalOf);

/** IDs of supplier payments that already have a reversal entry pointing to them. */
export function reversedSupplierPaymentIds(
  payments: Pick<SupplierPayment, 'reversalOf'>[],
): Set<string> {
  const out = new Set<string>();
  for (const p of payments || []) {
    if (p?.reversalOf) out.add(String(p.reversalOf));
  }
  return out;
}

/** Filters out reversal rows AND the originals they reverse, keeping only live payments. */
export function liveSupplierPayments(
  payments: SupplierPayment[] | undefined | null,
): SupplierPayment[] {
  const list = payments || [];
  const reversed = reversedSupplierPaymentIds(list);
  return list.filter(
    (p) =>
      p &&
      !isSupplierPaymentReversal(p) &&
      !reversed.has(String(p.id)) &&
      round2(Number(p.amount) || 0) > 0,
  );
}

/** Plain-language blocker when attempting to reverse a supplier payment, or null if reversible. */
export function supplierPaymentReversalBlocker(
  target: SupplierPayment,
  allPayments: SupplierPayment[],
): string | null {
  if (!target) return 'Payment record not found.';
  if (target.reversalOf) {
    return 'This entry is itself a reversal. Record a new supplier payment instead.';
  }
  if (reversedSupplierPaymentIds(allPayments).has(String(target.id))) {
    return 'This supplier payment has already been reversed.';
  }
  if (!(Math.abs(Number(target.amount) || 0) > 0)) {
    return 'This payment has no amount to reverse.';
  }
  return null;
}

export function buildSupplierPaymentReversal(
  target: SupplierPayment,
  opts: { id: string; nowIso: string; today: string; by: string; reason?: string },
): SupplierPayment {
  const absAmt = round2(Math.abs(Number(target.amount) || 0));
  const origDate = dayOf(target.date || target.createdAt);
  const refPart = target.reference ? ` (${target.reference})` : '';
  const reasonPart = opts.reason?.trim() ? ` — Reason: ${opts.reason.trim()}` : '';
  return {
    id: opts.id,
    supplierName: target.supplierName,
    ...(target.grnId ? { grnId: target.grnId } : {}),
    date: dayOf(opts.today) || origDate,
    amount: round2(-absAmt),
    mode: target.mode,
    reference: target.reference,
    note: `Reversal of ₹${absAmt} ${target.mode} payment dated ${origDate}${refPart}${reasonPart}`,
    recordedBy: opts.by,
    createdAt: opts.nowIso,
    updatedAt: opts.nowIso,
    reversalOf: String(target.id),
    ...(target.isAdvance ? { isAdvance: true } : {}),
  };
}

export type GrnPaymentStatus = 'Paid' | 'Partial' | 'Unpaid' | 'Overpaid';

export interface GrnPayableRow {
  grn: GRN;
  grnDate: string;
  supplierName: string;
  grandTotal: number;
  /** Sum of live cash/bank/UPI payments linked directly to this GRN. */
  paid: number;
  /** Sum of settled supplier credit notes linked directly to this GRN. */
  credited: number;
  /** Remaining due on this GRN (0 when Paid or Overpaid). */
  due: number;
  /** Signed difference round2(grandTotal - paid - credited). Negative when Overpaid. */
  rawDue: number;
  /** Excess settled (paid + credited) above current grandTotal (moved into supplier advance). */
  overpaid: number;
  status: GrnPaymentStatus;
  /** True when dated strictly before openingDate (covered by openingDue). */
  isPreOpening: boolean;
  /** Live linked payments for this GRN. */
  linkedPayments: SupplierPayment[];
  /** Settled credit notes linked directly to this GRN. */
  linkedCreditNotes: SupplierCreditNote[];
}

export interface SupplierLedgerRow {
  supplierKey: string;
  supplierName: string;
  openingDue: number;
  /** Total GRNs grandTotal dated on/after openingDate (up to asOfDate). */
  purchasedTotal: number;
  /** Total GRNs grandTotal within the active period (and on/after openingDate). */
  purchasedInPeriod: number;
  /** Sum of live payments (linked + advance) on/after openingDate (up to asOfDate). */
  paidTotal: number;
  /** Sum of live payments within the active period (and on/after openingDate). */
  paidInPeriod: number;
  /** Sum of settled supplier credit notes on/after openingDate (up to asOfDate). */
  creditedTotal: number;
  /** Sum of settled supplier credit notes within the active period (and on/after openingDate). */
  creditedInPeriod: number;
  /** Net due to supplier: max(0, openingDue + purchasedTotal - paidTotal - creditedTotal). */
  due: number;
  /** Net overall advance credit when paidTotal + creditedTotal > openingDue + purchasedTotal. */
  advance: number;
  /** Total advance/unallocated credit sitting outside GRNs (unlinked advances + unlinked credits + overpaid GRN excess). */
  advancePool: number;
  /** Sum of live unlinked (grnId absent) payments on/after openingDate. */
  unlinkedAdvance: number;
  /** Sum of settled credit notes not linked to a post-opening GRN. */
  unlinkedCredit: number;
  /** Sum of excesses from Overpaid GRNs where paid + credited > grandTotal. */
  overpaidExcess: number;
  grns: GrnPayableRow[];
  payments: SupplierPayment[];
  allPaymentsWithReversals: SupplierPayment[];
  settledCreditNotes: SupplierCreditNote[];
}

export interface SupplierLedgerSummary {
  openingDate: string;
  asOfDate: string;
  totalOpeningDue: number;
  totalPurchased: number;
  totalPurchasedInPeriod: number;
  totalPaid: number;
  totalPaidInPeriod: number;
  totalCredited: number;
  totalCreditedInPeriod: number;
  totalDue: number;
  totalAdvance: number;
  totalAdvancePool: number;
  suppliers: SupplierLedgerRow[];
  grnById: Map<string, GrnPayableRow>;
}

export interface SupplierLedgerInput {
  grns?: GRN[] | null;
  supplierPayments?: SupplierPayment[] | null;
  supplierCreditNotes?: SupplierCreditNote[] | null;
  openingPosition?: Pick<OrganizationProfile, 'openingDate' | 'supplierOpeningDues'> | null;
  /** Cutoff date for balances (inclusive, YYYY-MM-DD). Omit for all dates. */
  asOfDate?: string;
  /** Optional period bounds (inclusive) for flow metrics like purchasedInPeriod / paidInPeriod. */
  periodStart?: string;
  periodEnd?: string;
}

export function computeSupplierLedger(input: SupplierLedgerInput): SupplierLedgerSummary {
  const openingDate = dayOf(input.openingPosition?.openingDate);
  const asOfDate = dayOf(input.asOfDate || input.periodEnd);
  const periodStart = dayOf(input.periodStart);
  const periodEnd = dayOf(input.periodEnd);

  const inAsOf = (d: string): boolean => {
    if (!d) return !asOfDate;
    return !asOfDate || d <= asOfDate;
  };
  const onOrAfterOpening = (d: string): boolean => {
    if (!openingDate) return true;
    return !d || d >= openingDate;
  };
  const inPeriod = (d: string): boolean => {
    if (!d) return !periodStart && !periodEnd;
    if (!onOrAfterOpening(d)) return false;
    if (periodStart && d < periodStart) return false;
    if (periodEnd && d > periodEnd) return false;
    return true;
  };

  const allPayments = input.supplierPayments || [];
  const live = liveSupplierPayments(allPayments);
  const settledNotes = settledSupplierCreditNotes(input.supplierCreditNotes);

  // Collect canonical display names and aggregate opening dues case-insensitively.
  const displayNames = new Map<string, string>();
  const openingDueMap = new Map<string, number>();

  for (const [rawName, rawAmt] of Object.entries(input.openingPosition?.supplierOpeningDues || {})) {
    const key = normSupplierName(rawName);
    if (!key) continue;
    if (!displayNames.has(key)) displayNames.set(key, rawName.trim());
    const amt = round2(Math.max(0, Number(rawAmt) || 0));
    openingDueMap.set(key, round2((openingDueMap.get(key) || 0) + amt));
  }

  for (const g of input.grns || []) {
    const key = normSupplierName(g.supplierName);
    if (key && !displayNames.has(key)) displayNames.set(key, (g.supplierName || '').trim());
  }
  for (const p of allPayments) {
    const key = normSupplierName(p.supplierName);
    if (key && !displayNames.has(key)) displayNames.set(key, (p.supplierName || '').trim());
  }
  for (const n of settledNotes) {
    const key = normSupplierName(n.supplierName);
    if (key && !displayNames.has(key)) displayNames.set(key, (n.supplierName || '').trim());
  }

  const grnsBySupplier = new Map<string, GRN[]>();
  const grnSupplierKeyById = new Map<string, string>();
  for (const g of input.grns || []) {
    const key = normSupplierName(g.supplierName);
    if (!key) continue;
    const gDate = grnEffectiveDate(g);
    if (!inAsOf(gDate)) continue;
    const arr = grnsBySupplier.get(key) || [];
    arr.push(g);
    grnsBySupplier.set(key, arr);
    grnSupplierKeyById.set(String(g.id), key);
  }

  const liveBySupplier = new Map<string, SupplierPayment[]>();
  const liveByGrnId = new Map<string, SupplierPayment[]>();
  for (const p of live) {
    const pDate = dayOf(p.date || p.createdAt);
    if (!inAsOf(pDate)) continue;
    const key = normSupplierName(p.supplierName);
    if (key) {
      const arr = liveBySupplier.get(key) || [];
      arr.push(p);
      liveBySupplier.set(key, arr);
    }
    if (p.grnId) {
      const garr = liveByGrnId.get(String(p.grnId)) || [];
      garr.push(p);
      liveByGrnId.set(String(p.grnId), garr);
    }
  }

  const cnBySupplier = new Map<string, SupplierCreditNote[]>();
  const cnByGrnId = new Map<string, SupplierCreditNote[]>();
  for (const n of settledNotes) {
    const nDate = creditNoteEffectiveDate(n);
    if (!inAsOf(nDate)) continue;
    const key =
      (n.grnId && grnSupplierKeyById.get(String(n.grnId))) ||
      normSupplierName(n.supplierName);
    if (key) {
      const arr = cnBySupplier.get(key) || [];
      arr.push(n);
      cnBySupplier.set(key, arr);
    }
    if (n.grnId) {
      const garr = cnByGrnId.get(String(n.grnId)) || [];
      garr.push(n);
      cnByGrnId.set(String(n.grnId), garr);
    }
  }

  const allBySupplier = new Map<string, SupplierPayment[]>();
  for (const p of allPayments) {
    const key = normSupplierName(p.supplierName);
    if (!key) continue;
    const arr = allBySupplier.get(key) || [];
    arr.push(p);
    allBySupplier.set(key, arr);
  }

  const suppliers: SupplierLedgerRow[] = [];
  const grnById = new Map<string, GrnPayableRow>();

  let totalOpeningDue = 0;
  let totalPurchased = 0;
  let totalPurchasedInPeriod = 0;
  let totalPaid = 0;
  let totalPaidInPeriod = 0;
  let totalCredited = 0;
  let totalCreditedInPeriod = 0;
  let totalDue = 0;
  let totalAdvance = 0;
  let totalAdvancePool = 0;

  for (const [key, displayName] of displayNames.entries()) {
    const openingDue = round2(openingDueMap.get(key) || 0);
    const supGrns = (grnsBySupplier.get(key) || []).slice().sort((a, b) => {
      const da = grnEffectiveDate(a);
      const db = grnEffectiveDate(b);
      if (da !== db) return db.localeCompare(da);
      return String(b.id).localeCompare(String(a.id));
    });

    const grnRows: GrnPayableRow[] = [];
    let supPurchased = 0;
    let supPurchasedInPeriod = 0;
    let supOverpaidExcess = 0;

    for (const g of supGrns) {
      const gDate = grnEffectiveDate(g);
      const isPreOpening = Boolean(openingDate && gDate && gDate < openingDate);
      const grandTotal = round2(Math.max(0, Number(g.grandTotal) || 0));
      const linked = (liveByGrnId.get(String(g.id)) || []).filter((p) => {
        if (isPreOpening) return true;
        return onOrAfterOpening(dayOf(p.date || p.createdAt));
      });
      const linkedCns = (cnByGrnId.get(String(g.id)) || []).filter((n) => {
        if (isPreOpening) return true;
        return onOrAfterOpening(creditNoteEffectiveDate(n));
      });
      const paid = round2(linked.reduce((s, p) => s + round2(Number(p.amount) || 0), 0));
      const credited = round2(linkedCns.reduce((s, n) => s + round2(Number(n.actualAmount) || 0), 0));
      const settledOnGrn = round2(paid + credited);
      const rawDue = round2(grandTotal - settledOnGrn);
      const overpaid = settledOnGrn > grandTotal + 0.004 ? round2(settledOnGrn - grandTotal) : 0;
      const due = rawDue > 0.004 ? rawDue : 0;
      const status: GrnPaymentStatus =
        overpaid > 0.004
          ? 'Overpaid'
          : due <= 0.004
            ? 'Paid'
            : paid > 0.004 || credited > 0.004
              ? 'Partial'
              : 'Unpaid';

      if (!isPreOpening) {
        supPurchased = round2(supPurchased + grandTotal);
        if (inPeriod(gDate)) supPurchasedInPeriod = round2(supPurchasedInPeriod + grandTotal);
        if (overpaid > 0.004) supOverpaidExcess = round2(supOverpaidExcess + overpaid);
      }

      const row: GrnPayableRow = {
        grn: g,
        grnDate: gDate,
        supplierName: displayName,
        grandTotal,
        paid,
        credited,
        due,
        rawDue,
        overpaid,
        status,
        isPreOpening,
        linkedPayments: linked,
        linkedCreditNotes: linkedCns,
      };
      grnRows.push(row);
      grnById.set(String(g.id), row);
    }

    const supLivePayments = (liveBySupplier.get(key) || [])
      .filter((p) => onOrAfterOpening(dayOf(p.date || p.createdAt)))
      .slice()
      .sort((a, b) => {
        const da = dayOf(a.date || a.createdAt);
        const db = dayOf(b.date || b.createdAt);
        if (da !== db) return db.localeCompare(da);
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });

    let supPaid = 0;
    let supPaidInPeriod = 0;
    let supUnlinkedAdvance = 0;
    for (const p of supLivePayments) {
      const amt = round2(Number(p.amount) || 0);
      const pDate = dayOf(p.date || p.createdAt);
      supPaid = round2(supPaid + amt);
      if (inPeriod(pDate)) supPaidInPeriod = round2(supPaidInPeriod + amt);
      const targetRow = p.grnId ? grnById.get(String(p.grnId)) : undefined;
      if (!p.grnId || p.isAdvance || !targetRow || targetRow.isPreOpening) {
        supUnlinkedAdvance = round2(supUnlinkedAdvance + amt);
      }
    }

    const supSettledCns = (cnBySupplier.get(key) || [])
      .filter((n) => onOrAfterOpening(creditNoteEffectiveDate(n)))
      .slice()
      .sort((a, b) => {
        const da = creditNoteEffectiveDate(a);
        const db = creditNoteEffectiveDate(b);
        if (da !== db) return db.localeCompare(da);
        return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
      });

    let supCredited = 0;
    let supCreditedInPeriod = 0;
    let supUnlinkedCredit = 0;
    for (const n of supSettledCns) {
      const amt = round2(Number(n.actualAmount) || 0);
      const nDate = creditNoteEffectiveDate(n);
      supCredited = round2(supCredited + amt);
      if (inPeriod(nDate)) supCreditedInPeriod = round2(supCreditedInPeriod + amt);
      const targetRow = n.grnId ? grnById.get(String(n.grnId)) : undefined;
      if (!n.grnId || !targetRow || targetRow.isPreOpening) {
        supUnlinkedCredit = round2(supUnlinkedCredit + amt);
      }
    }

    const netBalance = round2(openingDue + supPurchased - supPaid - supCredited);
    const due = netBalance > 0.004 ? netBalance : 0;
    const advance = netBalance < -0.004 ? round2(-netBalance) : 0;
    const advancePool = round2(supUnlinkedAdvance + supUnlinkedCredit + supOverpaidExcess);

    const allSupPayments = (allBySupplier.get(key) || []).slice().sort((a, b) => {
      const da = dayOf(a.date || a.createdAt);
      const db = dayOf(b.date || b.createdAt);
      if (da !== db) return db.localeCompare(da);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    suppliers.push({
      supplierKey: key,
      supplierName: displayName,
      openingDue,
      purchasedTotal: supPurchased,
      purchasedInPeriod: supPurchasedInPeriod,
      paidTotal: supPaid,
      paidInPeriod: supPaidInPeriod,
      creditedTotal: supCredited,
      creditedInPeriod: supCreditedInPeriod,
      due,
      advance,
      advancePool,
      unlinkedAdvance: supUnlinkedAdvance,
      unlinkedCredit: supUnlinkedCredit,
      overpaidExcess: supOverpaidExcess,
      grns: grnRows,
      payments: supLivePayments,
      allPaymentsWithReversals: allSupPayments,
      settledCreditNotes: supSettledCns,
    });

    totalOpeningDue = round2(totalOpeningDue + openingDue);
    totalPurchased = round2(totalPurchased + supPurchased);
    totalPurchasedInPeriod = round2(totalPurchasedInPeriod + supPurchasedInPeriod);
    totalPaid = round2(totalPaid + supPaid);
    totalPaidInPeriod = round2(totalPaidInPeriod + supPaidInPeriod);
    totalCredited = round2(totalCredited + supCredited);
    totalCreditedInPeriod = round2(totalCreditedInPeriod + supCreditedInPeriod);
    totalDue = round2(totalDue + due);
    totalAdvance = round2(totalAdvance + advance);
    totalAdvancePool = round2(totalAdvancePool + advancePool);
  }

  suppliers.sort((a, b) => {
    if (b.due !== a.due) return b.due - a.due;
    return a.supplierName.localeCompare(b.supplierName);
  });

  return {
    openingDate,
    asOfDate,
    totalOpeningDue,
    totalPurchased,
    totalPurchasedInPeriod,
    totalPaid,
    totalPaidInPeriod,
    totalCredited,
    totalCreditedInPeriod,
    totalDue,
    totalAdvance,
    totalAdvancePool,
    suppliers,
    grnById,
  };
}

export interface SupplierAllocationLine {
  grnId: string;
  grnNumber: string;
  invoiceNo?: string;
  grnDate: string;
  currentDue: number;
  amount: number;
}

export interface SupplierAllocationPreview {
  allocations: SupplierAllocationLine[];
  /** Remainder kept as unlinked supplier advance (after paying eligible GRNs). */
  advance: number;
}

/**
 * Mirrors `allocateReceipt`: allocates a payment across a supplier's unpaid post-opening GRNs.
 * - If `asAdvanceOnly` is true, 100% goes to advance with no GRN links.
 * - If `targetGrnId` is provided, that GRN is paid first (capped at its due); any remainder cascades
 *   oldest-first across other unpaid GRNs (or becomes advance if `allocateOnlyToTarget` is set).
 * - Otherwise allocates oldest-first (`inwardDate` asc, then `createdAt`, then `id`).
 */
export function previewSupplierPaymentAllocation(args: {
  supplierName: string;
  amount: number;
  grns: GRN[];
  supplierPayments: SupplierPayment[];
  supplierCreditNotes?: SupplierCreditNote[] | null;
  openingPosition?: Pick<OrganizationProfile, 'openingDate' | 'supplierOpeningDues'> | null;
  targetGrnId?: string;
  asAdvanceOnly?: boolean;
  allocateOnlyToTarget?: boolean;
}): SupplierAllocationPreview {
  const cleanAmt = round2(Math.max(0, Number(args.amount) || 0));
  if (cleanAmt <= 0.004) return { allocations: [], advance: 0 };
  if (args.asAdvanceOnly) {
    return { allocations: [], advance: cleanAmt };
  }

  const key = normSupplierName(args.supplierName);
  const ledger = computeSupplierLedger({
    grns: args.grns,
    supplierPayments: args.supplierPayments,
    supplierCreditNotes: args.supplierCreditNotes,
    openingPosition: args.openingPosition,
  });
  const supplier = ledger.suppliers.find((s) => s.supplierKey === key);
  if (!supplier) {
    return { allocations: [], advance: cleanAmt };
  }

  const ordered = supplier.grns
    .filter((r) => !r.isPreOpening && r.due > 0.004)
    .slice()
    .sort((a, b) => {
      if (a.grnDate !== b.grnDate) return a.grnDate.localeCompare(b.grnDate);
      const ca = String(a.grn.createdAt || '');
      const cb = String(b.grn.createdAt || '');
      if (ca !== cb) return ca.localeCompare(cb);
      return String(a.grn.id).localeCompare(String(b.grn.id));
    });

  let candidates = ordered;
  if (args.targetGrnId) {
    const idx = candidates.findIndex((r) => String(r.grn.id) === String(args.targetGrnId));
    if (idx >= 0) {
      const [picked] = candidates.splice(idx, 1);
      candidates = args.allocateOnlyToTarget ? [picked] : [picked, ...candidates];
    } else if (args.allocateOnlyToTarget) {
      candidates = [];
    }
  }

  let remaining = cleanAmt;
  const allocations: SupplierAllocationLine[] = [];
  for (const row of candidates) {
    if (remaining <= 0.004) break;
    const apply = round2(Math.min(remaining, row.due));
    if (apply <= 0.004) continue;
    allocations.push({
      grnId: row.grn.id,
      grnNumber: row.grn.grnNumber || row.grn.id,
      invoiceNo: row.grn.invoiceNo,
      grnDate: row.grnDate,
      currentDue: row.due,
      amount: apply,
    });
    remaining = round2(remaining - apply);
  }

  return {
    allocations,
    advance: remaining > 0.004 ? remaining : 0,
  };
}

/**
 * Builds the `SupplierPayment` row(s) for a payment (one per allocated GRN + optional advance row).
 */
export function buildSupplierPaymentRows(args: {
  supplierName: string;
  amount: number;
  date: string;
  mode: SupplierPaymentMode;
  reference?: string;
  note?: string;
  recordedBy?: string;
  grns: GRN[];
  supplierPayments: SupplierPayment[];
  supplierCreditNotes?: SupplierCreditNote[] | null;
  openingPosition?: Pick<OrganizationProfile, 'openingDate' | 'supplierOpeningDues'> | null;
  targetGrnId?: string;
  asAdvanceOnly?: boolean;
  allocateOnlyToTarget?: boolean;
  nowIso: string;
  newId: (tag?: string) => string;
}): SupplierPayment[] {
  const preview = previewSupplierPaymentAllocation({
    supplierName: args.supplierName,
    amount: args.amount,
    grns: args.grns,
    supplierPayments: args.supplierPayments,
    supplierCreditNotes: args.supplierCreditNotes,
    openingPosition: args.openingPosition,
    targetGrnId: args.targetGrnId,
    asAdvanceOnly: args.asAdvanceOnly,
    allocateOnlyToTarget: args.allocateOnlyToTarget,
  });

  const cleanSupplier = args.supplierName.trim();
  const cleanDate = dayOf(args.date) || dayOf(args.nowIso);
  const rows: SupplierPayment[] = [];

  for (const a of preview.allocations) {
    rows.push({
      id: args.newId('sp'),
      supplierName: cleanSupplier,
      grnId: a.grnId,
      date: cleanDate,
      amount: round2(a.amount),
      mode: args.mode,
      ...(args.reference?.trim() ? { reference: args.reference.trim() } : {}),
      ...(args.note?.trim() ? { note: args.note.trim() } : {}),
      ...(args.recordedBy ? { recordedBy: args.recordedBy } : {}),
      createdAt: args.nowIso,
      updatedAt: args.nowIso,
    });
  }

  if (preview.advance > 0.004) {
    rows.push({
      id: args.newId('spadv'),
      supplierName: cleanSupplier,
      date: cleanDate,
      amount: round2(preview.advance),
      mode: args.mode,
      isAdvance: true,
      ...(args.reference?.trim() ? { reference: args.reference.trim() } : {}),
      note: [args.note?.trim(), 'Supplier advance / on account'].filter(Boolean).join(' · '),
      ...(args.recordedBy ? { recordedBy: args.recordedBy } : {}),
      createdAt: args.nowIso,
      updatedAt: args.nowIso,
    });
  }

  return rows;
}
