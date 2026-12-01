import type {
  GRN,
  OrganizationProfile,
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
  /** Sum of live payments linked directly to this GRN. */
  paid: number;
  /** Remaining due on this GRN (0 when Paid or Overpaid). */
  due: number;
  /** Signed difference round2(grandTotal - paid). Negative when Overpaid. */
  rawDue: number;
  /** Excess paid above current grandTotal (moved into supplier advance). */
  overpaid: number;
  status: GrnPaymentStatus;
  /** True when dated strictly before openingDate (covered by openingDue). */
  isPreOpening: boolean;
  /** Live linked payments for this GRN. */
  linkedPayments: SupplierPayment[];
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
  /** Net due to supplier: max(0, openingDue + purchasedTotal - paidTotal). */
  due: number;
  /** Net overall advance credit when paidTotal > openingDue + purchasedTotal. */
  advance: number;
  /** Total advance/unallocated credit sitting outside GRNs (unlinked advances + overpaid GRN excess). */
  advancePool: number;
  /** Sum of live unlinked (grnId absent) payments on/after openingDate. */
  unlinkedAdvance: number;
  /** Sum of excesses from Overpaid GRNs where paid > grandTotal after edits. */
  overpaidExcess: number;
  grns: GrnPayableRow[];
  payments: SupplierPayment[];
  allPaymentsWithReversals: SupplierPayment[];
}

export interface SupplierLedgerSummary {
  openingDate: string;
  asOfDate: string;
  totalOpeningDue: number;
  totalPurchased: number;
  totalPurchasedInPeriod: number;
  totalPaid: number;
  totalPaidInPeriod: number;
  totalDue: number;
  totalAdvance: number;
  totalAdvancePool: number;
  suppliers: SupplierLedgerRow[];
  grnById: Map<string, GrnPayableRow>;
}

export interface SupplierLedgerInput {
  grns?: GRN[] | null;
  supplierPayments?: SupplierPayment[] | null;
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

  const grnsBySupplier = new Map<string, GRN[]>();
  for (const g of input.grns || []) {
    const key = normSupplierName(g.supplierName);
    if (!key) continue;
    const gDate = grnEffectiveDate(g);
    if (!inAsOf(gDate)) continue;
    const arr = grnsBySupplier.get(key) || [];
    arr.push(g);
    grnsBySupplier.set(key, arr);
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
      const paid = round2(linked.reduce((s, p) => s + round2(Number(p.amount) || 0), 0));
      const rawDue = round2(grandTotal - paid);
      const overpaid = paid > grandTotal + 0.004 ? round2(paid - grandTotal) : 0;
      const due = rawDue > 0.004 ? rawDue : 0;
      const status: GrnPaymentStatus =
        overpaid > 0.004
          ? 'Overpaid'
          : due <= 0.004
            ? 'Paid'
            : paid > 0.004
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
        due,
        rawDue,
        overpaid,
        status,
        isPreOpening,
        linkedPayments: linked,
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
      if (!p.grnId || p.isAdvance || !grnById.has(String(p.grnId))) {
        supUnlinkedAdvance = round2(supUnlinkedAdvance + amt);
      }
    }

    const netBalance = round2(openingDue + supPurchased - supPaid);
    const due = netBalance > 0.004 ? netBalance : 0;
    const advance = netBalance < -0.004 ? round2(-netBalance) : 0;
    const advancePool = round2(supUnlinkedAdvance + supOverpaidExcess);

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
      due,
      advance,
      advancePool,
      unlinkedAdvance: supUnlinkedAdvance,
      overpaidExcess: supOverpaidExcess,
      grns: grnRows,
      payments: supLivePayments,
      allPaymentsWithReversals: allSupPayments,
    });

    totalOpeningDue = round2(totalOpeningDue + openingDue);
    totalPurchased = round2(totalPurchased + supPurchased);
    totalPurchasedInPeriod = round2(totalPurchasedInPeriod + supPurchasedInPeriod);
    totalPaid = round2(totalPaid + supPaid);
    totalPaidInPeriod = round2(totalPaidInPeriod + supPaidInPeriod);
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
