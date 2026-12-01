import type {
  Bill,
  CashBookEntry,
  CashBookKind,
  ExistingCustomer,
  GRN,
  OrganizationProfile,
  PaymentRecord,
  Product,
  Salesman,
  SupplierPayment,
  Trip,
} from '../types';
import { billBelongsToTrip } from './billing';
import { totalDueOf } from './dueSummary';
import { isAdvanceAdjustmentRow, isRefundRow, signedPaymentAmount } from './paymentAllocation';
import { isReversalRow, reversedPaymentIds } from './paymentReversal';
import { billNetTotal } from './salesReturns';
import { makeSalesmanMatcher } from './salesmanMatch';
import type { BusinessExpenseRecord } from './storage/types';
import { computeSupplierLedger, liveSupplierPayments, round2 } from './supplierLedger';

const dayOf = (s?: string | null): string => String(s || '').trim().slice(0, 10);
const norm = (s?: string | null): string =>
  String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

export const isCashBookReversal = (e: Pick<CashBookEntry, 'reversalOf'>): boolean =>
  Boolean(e?.reversalOf);

/** IDs of cash book entries that have already been reversed. */
export function reversedCashBookIds(
  entries: Pick<CashBookEntry, 'reversalOf'>[],
): Set<string> {
  const out = new Set<string>();
  for (const e of entries || []) {
    if (e?.reversalOf) out.add(String(e.reversalOf));
  }
  return out;
}

/**
 * Excludes reversal rows AND the originals they reverse.
 * Note: CashBookEntry amounts are always positive even on reversal rows, so reversals
 * are identified strictly via `reversalOf`.
 */
export function liveCashEntries(
  entries: CashBookEntry[] | undefined | null,
): CashBookEntry[] {
  const list = entries || [];
  const reversed = reversedCashBookIds(list);
  return list.filter(
    (e) =>
      e &&
      !isCashBookReversal(e) &&
      !reversed.has(String(e.id)) &&
      round2(Math.max(0, Number(e.amount) || 0)) > 0,
  );
}

export function cashBookReversalBlocker(
  target: CashBookEntry,
  entries: CashBookEntry[],
): string | null {
  if (!target) return 'Entry not found.';
  if (target.reversalOf) {
    return 'This entry is itself a reversal. Add a new cash book entry instead.';
  }
  if (reversedCashBookIds(entries).has(String(target.id))) {
    return 'This entry has already been reversed.';
  }
  if (!(round2(Number(target.amount) || 0) > 0)) {
    return 'This entry has no amount to reverse.';
  }
  return null;
}

/**
 * Creates a reversal entry for a CashBookEntry. Amount stays strictly positive per schema,
 * while `reversalOf` points to the original entry so both are excluded from balances.
 */
export function buildCashBookReversal(
  target: CashBookEntry,
  opts: { id: string; nowIso: string; today: string; by: string; reason?: string },
): CashBookEntry {
  const absAmt = round2(Math.abs(Number(target.amount) || 0));
  const origDate = dayOf(target.date || target.createdAt);
  const reasonPart = opts.reason?.trim() ? ` — Reason: ${opts.reason.trim()}` : '';
  return {
    id: opts.id,
    date: dayOf(opts.today) || origDate,
    kind: target.kind,
    amount: absAmt,
    account: target.account,
    note: `Reversal of ₹${absAmt} ${target.kind.replace(/_/g, ' ')} dated ${origDate}${
      target.note ? ` (${target.note})` : ''
    }${reasonPart}`,
    recordedBy: opts.by,
    createdAt: opts.nowIso,
    updatedAt: opts.nowIso,
    reversalOf: String(target.id),
  };
}

export function defaultAccountForKind(kind: CashBookKind): 'cash' | 'bank' {
  if (kind === 'bank_deposit') return 'cash';
  if (kind === 'bank_withdrawal') return 'bank';
  return 'cash';
}

export interface CashDrillItem {
  id: string;
  date: string;
  label: string;
  sublabel?: string;
  account: 'cash' | 'bank';
  /** Positive for inflow into account, negative for outflow. */
  amount: number;
  category:
    | 'customer_office_cash'
    | 'trip_hand_in'
    | 'trip_recovery'
    | 'customer_bank'
    | 'customer_refund'
    | 'supplier_payment'
    | 'expense'
    | CashBookKind;
}

export interface InvestmentAndCashSummary {
  openingDate: string;
  asOfDate: string;
  openingCash: number;
  openingBank: number;
  openingStockValue: number;
  openingCapital: number;
  openingSupplierDues: number;

  // Closing / As-Of Balances
  cashBalance: number;
  bankBalance: number;
  cashAndBank: number;
  stockValue: number;
  customerReceivables: number;
  supplierPayables: number;
  supplierAdvances: number;
  ownerInvestment: number;
  businessPosition: number;

  // Period Flows (within periodStart..periodEnd, respecting >= openingDate)
  purchasedInPeriod: number;
  purchasedTotal: number;
  paidToSuppliersCashInPeriod: number;
  paidToSuppliersBankInPeriod: number;
  paidToSuppliersInPeriod: number;
  paidToSuppliersTotal: number;
  cashDepositedToBankInPeriod: number;
  cashWithdrawnFromBankInPeriod: number;
  ownerCapitalInPeriod: number;
  ownerDrawingsInPeriod: number;
  customerCashIntoOfficeInPeriod: number;
  customerBankInPeriod: number;
  expensesCashInPeriod: number;
  expensesBankInPeriod: number;

  // Drill-down rows (period-filtered for flows, or as-of for movements)
  cashMovementsInPeriod: CashDrillItem[];
  bankMovementsInPeriod: CashDrillItem[];
  allCashMovementsAsOf: CashDrillItem[];
  allBankMovementsAsOf: CashDrillItem[];
}

export interface CashAndInvestmentInput {
  orgProfile?: Pick<
    OrganizationProfile,
    | 'openingDate'
    | 'openingCash'
    | 'openingBank'
    | 'openingStockValue'
    | 'openingCapital'
    | 'supplierOpeningDues'
  > | null;
  bills?: Bill[] | null;
  payments?: PaymentRecord[] | null;
  trips?: Trip[] | null;
  salesmen?: Salesman[] | null;
  expenses?: BusinessExpenseRecord[] | null;
  supplierPayments?: SupplierPayment[] | null;
  cashEntries?: CashBookEntry[] | null;
  grns?: GRN[] | null;
  products?: Product[] | null;
  remainingStock?: ((productId: number) => number) | null;
  existingCustomers?: ExistingCustomer[] | null;
  /** Optional period start/end (YYYY-MM-DD, inclusive). Balances are as-of periodEnd (or all dates). */
  periodStart?: string;
  periodEnd?: string;
}

const isLiveBill = (b: Bill): boolean =>
  b.status !== 'cancelled' && !b.cancelled && !b.cancellation;

/**
 * Identifies the expense marker created by `useCloseTrip` for fuel/toll/loading paid directly out of trip cash
 * before handing over `trip.cashHandedIn`. Those are already netted out of `trip.cashHandedIn` and must not be
 * subtracted a second time from office cash.
 */
const isTripCloseDeductedExpense = (
  e: BusinessExpenseRecord,
  closedTripById: Map<number, Trip>,
): boolean => {
  if (e.tripId == null) return false;
  const note = String(e.note || '');
  if (!note.startsWith('[Trip close]')) return false;
  const t = closedTripById.get(Number(e.tripId));
  return Boolean(t && t.cashHandedIn != null);
};

/**
 * ASSUMPTION (Trip vs Office Customer Cash):
 * - Customer cash collected on a trip's bills (dated on/before `closedDate || trip.date` when closed, or any date
 *   while the trip is still `'out'`) and same-day cash collections by that trip's salesman are collected on the van.
 * - That van cash enters office cash ONLY when the trip is closed via `trip.cashHandedIn` (on `trip.closedDate || trip.date`)
 *   plus later `trip.cashRecoveries` (on each recovery's `date`). Open trips contribute ₹0 to office cash.
 * - Cash payments recorded at the office on non-trip bills, advances without a salesman trip, or receipts dated after a
 *   closed trip's close date enter office cash directly on `paymentDate`.
 * - Non-cash customer receipts (upi/bank/cheque/other) enter bank balance directly on `paymentDate`.
 */
export function summarizeCashAndInvestment(
  input: CashAndInvestmentInput,
): InvestmentAndCashSummary {
  const openingDate = dayOf(input.orgProfile?.openingDate);
  const periodStart = dayOf(input.periodStart);
  const periodEnd = dayOf(input.periodEnd);
  const asOfDate = periodEnd;

  const openingCash = round2(Number(input.orgProfile?.openingCash) || 0);
  const openingBank = round2(Number(input.orgProfile?.openingBank) || 0);
  const openingStockValue = round2(Number(input.orgProfile?.openingStockValue) || 0);
  const openingCapital = round2(Number(input.orgProfile?.openingCapital) || 0);

  const onOrAfterOpening = (d: string): boolean => !openingDate || !d || d >= openingDate;
  const inAsOf = (d: string): boolean => onOrAfterOpening(d) && (!asOfDate || !d || d <= asOfDate);
  const inPeriod = (d: string): boolean => {
    if (!inAsOf(d)) return false;
    if (periodStart && d && d < periodStart) return false;
    if (periodEnd && d && d > periodEnd) return false;
    return true;
  };

  const bills = (input.bills || []).filter(isLiveBill);
  const trips = input.trips || [];
  const salesmen = input.salesmen || [];
  const payments = input.payments || [];

  // Map closed trips with cashHandedIn so [Trip close] fuel/toll expenses aren't double-subtracted.
  const closedTripWithCashById = new Map<number, Trip>();
  for (const t of trips) {
    if (t.status === 'closed' && t.cashHandedIn != null) {
      closedTripWithCashById.set(Number(t.id), t);
    }
  }

  // Build trip ownership sets so van-collected cash is NOT double-counted with trip.cashHandedIn
  // and uncollected open-trip cash NEVER enters office cash prematurely.
  const tripBillCutoffs = new Map<number, string>(); // billId -> max cutoff ('9999-12-31' if trip still out)
  const tripDayMatchers: { tripDay: string; matcher: ReturnType<typeof makeSalesmanMatcher> }[] = [];

  for (const t of trips) {
    const tripDay = dayOf(t.date);
    const closedDay = t.status === 'closed' ? dayOf(t.closedDate) : '';
    const cutoff =
      t.status === 'closed'
        ? closedDay && (!tripDay || closedDay >= tripDay)
          ? closedDay
          : tripDay || '9999-12-31'
        : '9999-12-31';

    for (const b of bills) {
      if (billBelongsToTrip(t, b)) {
        const prev = tripBillCutoffs.get(Number(b.id));
        if (!prev || cutoff > prev) {
          tripBillCutoffs.set(Number(b.id), cutoff);
        }
      }
    }

    if (tripDay) {
      const byName = t.salesmanId ? [] : salesmen.filter((s) => norm(s.name) === norm(t.salesman));
      const me = {
        id: t.salesmanId || (byName.length === 1 ? byName[0].id : undefined),
        name: t.salesman,
        phone: t.salesmanPhone,
      };
      if (me.id || me.name || me.phone) {
        tripDayMatchers.push({ tripDay, matcher: makeSalesmanMatcher(me, salesmen) });
      }
    }
  }

  const isCoveredByTripVanCash = (p: PaymentRecord, pDate: string): boolean => {
    if (p.mode !== 'cash') return false;
    if (p.isAdvance || isRefundRow(p) || isAdvanceAdjustmentRow(p)) return false;
    if (p.billId != null) {
      const cutoff = tripBillCutoffs.get(Number(p.billId));
      if (cutoff && (!pDate || pDate <= cutoff)) return true;
    }
    // Check salesman oldDue rule from computeTripMoney (cash payment collected on tripDay by trip's salesman)
    if (pDate) {
      for (const tm of tripDayMatchers) {
        if (tm.tripDay === pDate && tm.matcher({ salesmanId: p.salesmanId, salesman: p.recordedBy })) {
          return true;
        }
      }
    }
    return false;
  };

  let cashDelta = 0;
  let bankDelta = 0;
  let ownerCapitalInAsOf = 0;
  let ownerDrawingAsOf = 0;

  let cashDepositedToBankInPeriod = 0;
  let cashWithdrawnFromBankInPeriod = 0;
  let ownerCapitalInPeriod = 0;
  let ownerDrawingsInPeriod = 0;
  let customerCashIntoOfficeInPeriod = 0;
  let customerBankInPeriod = 0;
  let paidToSuppliersCashInPeriod = 0;
  let paidToSuppliersBankInPeriod = 0;
  let expensesCashInPeriod = 0;
  let expensesBankInPeriod = 0;

  const allCashMovementsAsOf: CashDrillItem[] = [];
  const allBankMovementsAsOf: CashDrillItem[] = [];
  const cashMovementsInPeriod: CashDrillItem[] = [];
  const bankMovementsInPeriod: CashDrillItem[] = [];

  const pushCash = (item: CashDrillItem, countInPeriod: boolean) => {
    cashDelta = round2(cashDelta + item.amount);
    allCashMovementsAsOf.push(item);
    if (countInPeriod) cashMovementsInPeriod.push(item);
  };
  const pushBank = (item: CashDrillItem, countInPeriod: boolean) => {
    bankDelta = round2(bankDelta + item.amount);
    allBankMovementsAsOf.push(item);
    if (countInPeriod) bankMovementsInPeriod.push(item);
  };

  // 1. Closed trip cash hand-ins & cash shortage recoveries
  for (const t of trips) {
    if (t.status !== 'closed') continue;
    const handDate = dayOf(t.closedDate || t.date);
    if (inAsOf(handDate) && t.cashHandedIn != null) {
      const amt = round2(Number(t.cashHandedIn) || 0);
      if (amt !== 0) {
        const pIn = inPeriod(handDate);
        if (pIn) customerCashIntoOfficeInPeriod = round2(customerCashIntoOfficeInPeriod + amt);
        pushCash(
          {
            id: `trip_handin_${t.id}`,
            date: handDate,
            label: `Trip #${t.id} cash hand-in${t.salesman ? ` (${t.salesman})` : ''}`,
            sublabel: t.vehicle || undefined,
            account: 'cash',
            amount: amt,
            category: 'trip_hand_in',
          },
          pIn,
        );
      }
    }
    for (const rec of t.cashRecoveries || []) {
      const rDate = dayOf(rec.date);
      const amt = round2(Math.max(0, Number(rec.amount) || 0));
      if (amt <= 0 || !inAsOf(rDate)) continue;
      const pIn = inPeriod(rDate);
      if (pIn) customerCashIntoOfficeInPeriod = round2(customerCashIntoOfficeInPeriod + amt);
      pushCash(
        {
          id: `trip_rec_${t.id}_${rec.id}`,
          date: rDate,
          label: `Trip #${t.id} shortfall recovery`,
          sublabel: rec.note || t.salesman || undefined,
          account: 'cash',
          amount: amt,
          category: 'trip_recovery',
        },
        pIn,
      );
    }
  }

  // 2. Customer PaymentRecords (excluding reversed/reversal rows and internal advance adjustments)
  const reversedPayIds = reversedPaymentIds(payments);
  const billsWithRows = new Set<number>();

  for (const p of payments) {
    if (!p) continue;
    const signedAmt = signedPaymentAmount(p);
    const isRef = isRefundRow(p);
    if (!isRef && signedAmt > 0 && p.billId != null) {
      billsWithRows.add(Number(p.billId));
    }
    if (
      isReversalRow(p) ||
      (p.id && reversedPayIds.has(String(p.id))) ||
      signedAmt === 0 ||
      p.mode === 'credit' ||
      isAdvanceAdjustmentRow(p)
    ) {
      continue;
    }

    const pDate = dayOf(p.paymentDate || p.createdAt);
    if (!inAsOf(pDate)) continue;
    const pIn = inPeriod(pDate);
    const mode = (p.mode || 'cash').toLowerCase();

    if (isRef) {
      const amt = round2(-Math.abs(signedAmt));
      if (mode === 'cash') {
        if (pIn) customerCashIntoOfficeInPeriod = round2(customerCashIntoOfficeInPeriod + amt);
        pushCash(
          {
            id: `cust_refund_${p.id}`,
            date: pDate,
            label: `Refund to ${p.customerName}`,
            sublabel: p.referenceNote || undefined,
            account: 'cash',
            amount: amt,
            category: 'customer_refund',
          },
          pIn,
        );
      } else {
        if (pIn) customerBankInPeriod = round2(customerBankInPeriod + amt);
        pushBank(
          {
            id: `cust_refund_${p.id}`,
            date: pDate,
            label: `Refund to ${p.customerName} (${mode.toUpperCase()})`,
            sublabel: p.referenceNote || undefined,
            account: 'bank',
            amount: amt,
            category: 'customer_refund',
          },
          pIn,
        );
      }
      continue;
    }

    if (mode === 'cash') {
      if (isCoveredByTripVanCash(p, pDate)) continue;
      if (pIn) customerCashIntoOfficeInPeriod = round2(customerCashIntoOfficeInPeriod + signedAmt);
      pushCash(
        {
          id: `cust_cash_${p.id}`,
          date: pDate,
          label: `${p.customerName} (Office cash)`,
          sublabel: p.billId ? `Inv #${p.billId}` : p.isAdvance ? 'Advance' : p.referenceNote,
          account: 'cash',
          amount: round2(signedAmt),
          category: 'customer_office_cash',
        },
        pIn,
      );
    } else {
      // upi | bank | cheque | other non-credit goes to bank
      if (pIn) customerBankInPeriod = round2(customerBankInPeriod + signedAmt);
      pushBank(
        {
          id: `cust_bank_${p.id}`,
          date: pDate,
          label: `${p.customerName} (${mode.toUpperCase()})`,
          sublabel: p.billId ? `Inv #${p.billId}` : p.isAdvance ? 'Advance' : p.referenceNote,
          account: 'bank',
          amount: round2(signedAmt),
          category: 'customer_bank',
        },
        pIn,
      );
    }
  }

  // Legacy bills without payment rows (non-credit)
  for (const b of bills) {
    if (billsWithRows.has(Number(b.id))) continue;
    const paid = round2(Math.min(billNetTotal(b), Math.max(0, Number(b.amountPaid) || 0)));
    const mode = (b.paymentMode || 'cash').toLowerCase();
    const bDate = dayOf(b.date);
    if (paid <= 0 || mode === 'credit' || !inAsOf(bDate)) continue;
    const pIn = inPeriod(bDate);
    if (mode === 'cash') {
      if (tripBillCutoffs.has(Number(b.id))) continue; // van bill settled via trip close
      if (pIn) customerCashIntoOfficeInPeriod = round2(customerCashIntoOfficeInPeriod + paid);
      pushCash(
        {
          id: `bill_cash_${b.id}`,
          date: bDate,
          label: `${b.retailer} (Cash bill #${b.id})`,
          account: 'cash',
          amount: paid,
          category: 'customer_office_cash',
        },
        pIn,
      );
    } else {
      if (pIn) customerBankInPeriod = round2(customerBankInPeriod + paid);
      pushBank(
        {
          id: `bill_bank_${b.id}`,
          date: bDate,
          label: `${b.retailer} (${mode.toUpperCase()} bill #${b.id})`,
          account: 'bank',
          amount: paid,
          category: 'customer_bank',
        },
        pIn,
      );
    }
  }

  // 3. Supplier Payments (live only)
  for (const sp of liveSupplierPayments(input.supplierPayments)) {
    const sDate = dayOf(sp.date || sp.createdAt);
    if (!inAsOf(sDate)) continue;
    const amt = round2(Number(sp.amount) || 0);
    if (amt <= 0) continue;
    const pIn = inPeriod(sDate);
    const mode = (sp.mode || 'cash').toLowerCase();
    if (mode === 'cash') {
      if (pIn) paidToSuppliersCashInPeriod = round2(paidToSuppliersCashInPeriod + amt);
      pushCash(
        {
          id: `sup_pay_${sp.id}`,
          date: sDate,
          label: `Paid ${sp.supplierName}`,
          sublabel: sp.grnId ? `GRN linked` : sp.isAdvance ? 'Advance' : sp.reference,
          account: 'cash',
          amount: round2(-amt),
          category: 'supplier_payment',
        },
        pIn,
      );
    } else {
      if (pIn) paidToSuppliersBankInPeriod = round2(paidToSuppliersBankInPeriod + amt);
      pushBank(
        {
          id: `sup_pay_${sp.id}`,
          date: sDate,
          label: `Paid ${sp.supplierName} (${mode.toUpperCase()})`,
          sublabel: sp.grnId ? `GRN linked` : sp.isAdvance ? 'Advance' : sp.reference,
          account: 'bank',
          amount: round2(-amt),
          category: 'supplier_payment',
        },
        pIn,
      );
    }
  }

  // 4. Business Expenses
  for (const ex of input.expenses || []) {
    if (!ex) continue;
    const eDate = dayOf(ex.date);
    if (!inAsOf(eDate)) continue;
    if (isTripCloseDeductedExpense(ex, closedTripWithCashById)) continue;
    const amt = round2(Math.max(0, Number(ex.amount) || 0));
    if (amt <= 0) continue;
    const pIn = inPeriod(eDate);
    const mode = (ex.mode || 'cash').toLowerCase();
    if (mode === 'cash') {
      if (pIn) expensesCashInPeriod = round2(expensesCashInPeriod + amt);
      pushCash(
        {
          id: `exp_${ex.id}`,
          date: eDate,
          label: `Expense: ${ex.category}${ex.paidTo ? ` (${ex.paidTo})` : ''}`,
          sublabel: ex.note || undefined,
          account: 'cash',
          amount: round2(-amt),
          category: 'expense',
        },
        pIn,
      );
    } else {
      if (pIn) expensesBankInPeriod = round2(expensesBankInPeriod + amt);
      pushBank(
        {
          id: `exp_${ex.id}`,
          date: eDate,
          label: `Expense (${mode.toUpperCase()}): ${ex.category}${ex.paidTo ? ` (${ex.paidTo})` : ''}`,
          sublabel: ex.note || undefined,
          account: 'bank',
          amount: round2(-amt),
          category: 'expense',
        },
        pIn,
      );
    }
  }

  // 5. Cash Book entries (bank deposits/withdrawals, capital in/drawings, other in/out)
  for (const ce of liveCashEntries(input.cashEntries)) {
    const cDate = dayOf(ce.date || ce.createdAt);
    if (!inAsOf(cDate)) continue;
    const amt = round2(Math.max(0, Number(ce.amount) || 0));
    if (amt <= 0) continue;
    const pIn = inPeriod(cDate);

    if (ce.kind === 'bank_deposit') {
      if (pIn) cashDepositedToBankInPeriod = round2(cashDepositedToBankInPeriod + amt);
      pushCash(
        {
          id: `cb_out_${ce.id}`,
          date: cDate,
          label: 'Cash deposited to bank',
          sublabel: ce.note || undefined,
          account: 'cash',
          amount: round2(-amt),
          category: 'bank_deposit',
        },
        pIn,
      );
      pushBank(
        {
          id: `cb_in_${ce.id}`,
          date: cDate,
          label: 'Cash deposited from office',
          sublabel: ce.note || undefined,
          account: 'bank',
          amount: amt,
          category: 'bank_deposit',
        },
        pIn,
      );
    } else if (ce.kind === 'bank_withdrawal') {
      if (pIn) cashWithdrawnFromBankInPeriod = round2(cashWithdrawnFromBankInPeriod + amt);
      pushBank(
        {
          id: `cb_out_${ce.id}`,
          date: cDate,
          label: 'Cash withdrawn from bank',
          sublabel: ce.note || undefined,
          account: 'bank',
          amount: round2(-amt),
          category: 'bank_withdrawal',
        },
        pIn,
      );
      pushCash(
        {
          id: `cb_in_${ce.id}`,
          date: cDate,
          label: 'Cash withdrawn from bank',
          sublabel: ce.note || undefined,
          account: 'cash',
          amount: amt,
          category: 'bank_withdrawal',
        },
        pIn,
      );
    } else if (ce.kind === 'owner_capital_in') {
      ownerCapitalInAsOf = round2(ownerCapitalInAsOf + amt);
      if (pIn) ownerCapitalInPeriod = round2(ownerCapitalInPeriod + amt);
      const item: CashDrillItem = {
        id: `cb_${ce.id}`,
        date: cDate,
        label: 'Owner capital added',
        sublabel: ce.note || undefined,
        account: ce.account,
        amount: amt,
        category: 'owner_capital_in',
      };
      if (ce.account === 'bank') pushBank(item, pIn);
      else pushCash(item, pIn);
    } else if (ce.kind === 'owner_drawing') {
      ownerDrawingAsOf = round2(ownerDrawingAsOf + amt);
      if (pIn) ownerDrawingsInPeriod = round2(ownerDrawingsInPeriod + amt);
      const item: CashDrillItem = {
        id: `cb_${ce.id}`,
        date: cDate,
        label: 'Owner drawing / withdrawal',
        sublabel: ce.note || undefined,
        account: ce.account,
        amount: round2(-amt),
        category: 'owner_drawing',
      };
      if (ce.account === 'bank') pushBank(item, pIn);
      else pushCash(item, pIn);
    } else if (ce.kind === 'other_in') {
      const item: CashDrillItem = {
        id: `cb_${ce.id}`,
        date: cDate,
        label: 'Other money in',
        sublabel: ce.note || undefined,
        account: ce.account,
        amount: amt,
        category: 'other_in',
      };
      if (ce.account === 'bank') pushBank(item, pIn);
      else pushCash(item, pIn);
    } else if (ce.kind === 'other_out') {
      const item: CashDrillItem = {
        id: `cb_${ce.id}`,
        date: cDate,
        label: 'Other money out',
        sublabel: ce.note || undefined,
        account: ce.account,
        amount: round2(-amt),
        category: 'other_out',
      };
      if (ce.account === 'bank') pushBank(item, pIn);
      else pushCash(item, pIn);
    }
  }

  // 6. Supplier ledger summary (total purchased, paid, due, advances)
  const supplierLedger = computeSupplierLedger({
    grns: input.grns,
    supplierPayments: input.supplierPayments,
    openingPosition: input.orgProfile,
    asOfDate: asOfDate || undefined,
    periodStart: periodStart || undefined,
    periodEnd: periodEnd || undefined,
  });

  // 7. Existing inventory valuation (reuses InventoryReport valuation formula: rem * (effectiveCost || cost || 0))
  const stockValue = round2(
    (input.products || []).reduce((sum, p) => {
      const rem = input.remainingStock ? input.remainingStock(p.id) : Number(p.opening) || 0;
      const unitCost = p.effectiveCost || p.cost || 0;
      return sum + Math.max(0, rem) * unitCost;
    }, 0),
  );

  // 8. Existing customer receivables (reuses totalDueOf)
  const customerReceivables = round2(
    totalDueOf({ existingCustomers: input.existingCustomers, bills }),
  );

  const cashBalance = round2(openingCash + cashDelta);
  const bankBalance = round2(openingBank + bankDelta);
  const cashAndBank = round2(cashBalance + bankBalance);
  const supplierPayables = supplierLedger.totalDue;
  const ownerInvestment = round2(openingCapital + ownerCapitalInAsOf - ownerDrawingAsOf);
  const businessPosition = round2(
    cashBalance + bankBalance + stockValue + customerReceivables - supplierPayables,
  );

  const sortDesc = (a: CashDrillItem, b: CashDrillItem) =>
    b.date.localeCompare(a.date) || b.id.localeCompare(a.id);

  return {
    openingDate,
    asOfDate,
    openingCash,
    openingBank,
    openingStockValue,
    openingCapital,
    openingSupplierDues: supplierLedger.totalOpeningDue,

    cashBalance,
    bankBalance,
    cashAndBank,
    stockValue,
    customerReceivables,
    supplierPayables,
    supplierAdvances: supplierLedger.totalAdvancePool,
    ownerInvestment,
    businessPosition,

    purchasedInPeriod: supplierLedger.totalPurchasedInPeriod,
    purchasedTotal: supplierLedger.totalPurchased,
    paidToSuppliersCashInPeriod,
    paidToSuppliersBankInPeriod,
    paidToSuppliersInPeriod: supplierLedger.totalPaidInPeriod,
    paidToSuppliersTotal: supplierLedger.totalPaid,
    cashDepositedToBankInPeriod,
    cashWithdrawnFromBankInPeriod,
    ownerCapitalInPeriod,
    ownerDrawingsInPeriod,
    customerCashIntoOfficeInPeriod,
    customerBankInPeriod,
    expensesCashInPeriod,
    expensesBankInPeriod,

    cashMovementsInPeriod: cashMovementsInPeriod.sort(sortDesc),
    bankMovementsInPeriod: bankMovementsInPeriod.sort(sortDesc),
    allCashMovementsAsOf: allCashMovementsAsOf.sort(sortDesc),
    allBankMovementsAsOf: allBankMovementsAsOf.sort(sortDesc),
  };
}
