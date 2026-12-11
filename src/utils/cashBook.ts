import type {
  Bill,
  CashBookEntry,
  CashBookKind,
  CashBoxEntry,
  ExistingCustomer,
  GRN,
  OrganizationProfile,
  PaymentRecord,
  Product,
  Salesman,
  SupplierCreditNote,
  SupplierPayment,
  Trip,
} from '../types';
import { totalDueOf } from './dueSummary';
import { formatBillRef } from './invoiceCommon';
import { isAdvanceAdjustmentRow, isRefundRow, signedPaymentAmount } from './paymentAllocation';
import { isReversalRow, reversedPaymentIds } from './paymentReversal';
import { billNetTotal } from './salesReturns';
import { makeSalesmanMatcher } from './salesmanMatch';
import type { BusinessExpenseRecord } from './storage/types';
import { computeSupplierLedger, liveSupplierPayments, round2 } from './supplierLedger';

const dayOf = (s?: string | null): string => String(s || '').trim().slice(0, 10);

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
  creditedToSuppliersInPeriod: number;
  creditedToSuppliersTotal: number;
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
  supplierCreditNotes?: SupplierCreditNote[] | null;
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
 * Customer Cash & Bank Rules:
 * - All live customer cash receipts (`mode === 'cash'`) and non-credit cash legacy bills enter Cash in Hand
 *   directly on `paymentDate` / `bill.date`, regardless of whether the bill or payment is linked to a trip.
 * - Trip `cashHandedIn` and `cashRecoveries` are kept strictly as symbolic/confirmation records on Trips and
 *   are NOT linked or validated in Cash Book.
 * - Non-cash customer receipts (`upi` / `bank` / `cheque` / `other`) enter Bank Balance directly on `paymentDate`.
 * - Business cash expenses (including `[Trip close]` expenses) deduct from Cash in Hand normally.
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
  const payments = input.payments || [];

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

  // 1. Customer PaymentRecords (excluding reversed/reversal rows and internal advance adjustments)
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
      if (pIn) customerCashIntoOfficeInPeriod = round2(customerCashIntoOfficeInPeriod + signedAmt);
      pushCash(
        {
          id: `cust_cash_${p.id}`,
          date: pDate,
          label: `${p.customerName} (Cash)`,
          sublabel: p.billId ? formatBillRef(p.billId, bills) : p.isAdvance ? 'Advance' : p.referenceNote,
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
          sublabel: p.billId ? formatBillRef(p.billId, bills) : p.isAdvance ? 'Advance' : p.referenceNote,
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

  // Business Expenses
  for (const ex of input.expenses || []) {
    if (!ex) continue;
    const eDate = dayOf(ex.date);
    if (!inAsOf(eDate)) continue;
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

  // 6. Supplier ledger summary (total purchased, paid, settled credit notes, due, advances)
  const supplierLedger = computeSupplierLedger({
    grns: input.grns,
    supplierPayments: input.supplierPayments,
    supplierCreditNotes: input.supplierCreditNotes,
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
    creditedToSuppliersInPeriod: supplierLedger.totalCreditedInPeriod,
    creditedToSuppliersTotal: supplierLedger.totalCredited,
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

export interface CashBoxPersonSummary {
  key: string;
  sourceType: 'salesman' | 'other';
  salesmanId?: string;
  name: string;
  phone?: string;
  appReceivedTillDate: number;
  appReceivedInPeriod: number;
  boxReceivedTillDate: number;
  boxReceivedInPeriod: number;
  pendingTillDate: number;
  lastBoxDate?: string;
}

export interface CashBoxSummary {
  asOfDate: string;
  openingDate: string;
  totalAppCashTillDate: number;
  totalAppCashInPeriod: number;
  totalBoxReceivedTillDate: number;
  totalBoxReceivedInPeriod: number;
  totalPendingTillDate: number;
  people: CashBoxPersonSummary[];
  entriesInPeriod: CashBoxEntry[];
  allEntriesTillDate: CashBoxEntry[];
}

export interface CashBoxReconciliationInput {
  orgProfile?: Pick<OrganizationProfile, 'openingDate'> | null;
  bills?: Bill[] | null;
  payments?: PaymentRecord[] | null;
  salesmen?: Salesman[] | null;
  cashBoxEntries?: CashBoxEntry[] | null;
  asOfDate?: string;
  periodStart?: string;
  periodEnd?: string;
}

/**
 * Temporary Cash Box Reconciliation (Read-only link to Customer Cash Received Till Date).
 * - Does NOT read from or affect `summarizeCashAndInvestment` (Cash in Hand / Bank / Business Position).
 * - Compares cumulative live customer cash receipts till date (per Salesman & Other/Office)
 *   against manual Cash Box entries logged periodically by the owner.
 */
export function summarizeCashBoxReconciliation(
  input: CashBoxReconciliationInput,
): CashBoxSummary {
  const openingDate = dayOf(input.orgProfile?.openingDate);
  const periodStart = dayOf(input.periodStart);
  const periodEnd = dayOf(input.periodEnd);
  const asOfDate = dayOf(input.asOfDate) || periodEnd;

  const onOrAfterOpening = (d: string): boolean => !openingDate || !d || d >= openingDate;
  const inAsOf = (d: string): boolean => onOrAfterOpening(d) && (!asOfDate || !d || d <= asOfDate);
  const inBoxPeriod = (d: string): boolean => {
    if (asOfDate && d && d > asOfDate) return false;
    if (periodStart && d && d < periodStart) return false;
    if (periodEnd && d && d > periodEnd) return false;
    return true;
  };
  const inAppPeriod = (d: string): boolean => {
    if (!inAsOf(d)) return false;
    if (periodStart && d && d < periodStart) return false;
    if (periodEnd && d && d > periodEnd) return false;
    return true;
  };

  const salesmen = input.salesmen || [];
  const salesmanMatchers = salesmen.map((s) => ({
    salesman: s,
    matcher: makeSalesmanMatcher({ id: s.id, name: s.name, phone: s.phone }, salesmen),
  }));

  const findSalesman = (rec: { salesmanId?: string | null; salesman?: string | null }): Salesman | null => {
    for (const item of salesmanMatchers) {
      if (item.matcher(rec)) return item.salesman;
    }
    return null;
  };

  const buckets = new Map<string, CashBoxPersonSummary>();
  for (const s of salesmen) {
    buckets.set(`salesman:${s.id}`, {
      key: `salesman:${s.id}`,
      sourceType: 'salesman',
      salesmanId: s.id,
      name: s.name,
      phone: s.phone,
      appReceivedTillDate: 0,
      appReceivedInPeriod: 0,
      boxReceivedTillDate: 0,
      boxReceivedInPeriod: 0,
      pendingTillDate: 0,
    });
  }
  const otherBucket: CashBoxPersonSummary = {
    key: 'other',
    sourceType: 'other',
    name: 'Other / Office Cash',
    appReceivedTillDate: 0,
    appReceivedInPeriod: 0,
    boxReceivedTillDate: 0,
    boxReceivedInPeriod: 0,
    pendingTillDate: 0,
  };
  buckets.set('other', otherBucket);

  const bills = (input.bills || []).filter(isLiveBill);
  const billById = new Map<number, Bill>();
  for (const b of bills) billById.set(Number(b.id), b);

  const payments = input.payments || [];
  const reversedPayIds = reversedPaymentIds(payments);
  const billsWithRows = new Set<number>();

  let totalAppCashTillDate = 0;
  let totalAppCashInPeriod = 0;

  const creditApp = (key: string, amt: number, countPeriod: boolean) => {
    const b = buckets.get(key) || otherBucket;
    b.appReceivedTillDate = round2(b.appReceivedTillDate + amt);
    totalAppCashTillDate = round2(totalAppCashTillDate + amt);
    if (countPeriod) {
      b.appReceivedInPeriod = round2(b.appReceivedInPeriod + amt);
      totalAppCashInPeriod = round2(totalAppCashInPeriod + amt);
    }
  };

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
    const mode = (p.mode || 'cash').toLowerCase();
    if (mode !== 'cash') continue;

    const pDate = dayOf(p.paymentDate || p.createdAt);
    if (!inAsOf(pDate)) continue;

    const delta = isRef ? round2(-Math.abs(signedAmt)) : round2(signedAmt);
    let sm = findSalesman({ salesmanId: p.salesmanId, salesman: p.recordedBy });
    if (!sm && !p.salesmanId && !String(p.recordedBy || '').trim() && p.billId != null) {
      const linkedBill = billById.get(Number(p.billId));
      if (linkedBill) {
        sm = findSalesman({ salesmanId: linkedBill.salesmanId, salesman: linkedBill.salesman });
      }
    }
    creditApp(sm ? `salesman:${sm.id}` : 'other', delta, inAppPeriod(pDate));
  }

  for (const b of bills) {
    if (billsWithRows.has(Number(b.id))) continue;
    const paid = round2(Math.min(billNetTotal(b), Math.max(0, Number(b.amountPaid) || 0)));
    const mode = (b.paymentMode || 'cash').toLowerCase();
    const bDate = dayOf(b.date);
    if (paid <= 0 || mode !== 'cash' || !inAsOf(bDate)) continue;
    const sm = findSalesman({ salesmanId: b.salesmanId, salesman: b.salesman });
    creditApp(sm ? `salesman:${sm.id}` : 'other', paid, inAppPeriod(bDate));
  }

  let totalBoxReceivedTillDate = 0;
  let totalBoxReceivedInPeriod = 0;
  const allEntriesTillDate: CashBoxEntry[] = [];
  const entriesInPeriod: CashBoxEntry[] = [];

  const sortedBox = (input.cashBoxEntries || [])
    .filter((e) => e && round2(Math.max(0, Number(e.amount) || 0)) > 0)
    .slice()
    .sort(
      (a, b) =>
        dayOf(b.date || b.createdAt).localeCompare(dayOf(a.date || a.createdAt)) ||
        String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
        String(b.id || '').localeCompare(String(a.id || '')),
    );

  for (const ce of sortedBox) {
    const cDate = dayOf(ce.date || ce.createdAt);
    if (asOfDate && cDate && cDate > asOfDate) continue;
    const amt = round2(Math.max(0, Number(ce.amount) || 0));
    if (amt <= 0) continue;

    allEntriesTillDate.push(ce);
    const countPeriod = inBoxPeriod(cDate);
    if (countPeriod) entriesInPeriod.push(ce);

    let bucketKey = 'other';
    if (ce.sourceType === 'salesman') {
      const byId = ce.salesmanId ? salesmen.find((s) => s.id === ce.salesmanId) : undefined;
      const sm = byId || findSalesman({ salesmanId: ce.salesmanId, salesman: ce.sourceName });
      if (sm) bucketKey = `salesman:${sm.id}`;
    }
    const target = buckets.get(bucketKey) || otherBucket;
    target.boxReceivedTillDate = round2(target.boxReceivedTillDate + amt);
    totalBoxReceivedTillDate = round2(totalBoxReceivedTillDate + amt);
    if (countPeriod) {
      target.boxReceivedInPeriod = round2(target.boxReceivedInPeriod + amt);
      totalBoxReceivedInPeriod = round2(totalBoxReceivedInPeriod + amt);
    }
    if (cDate && (!target.lastBoxDate || cDate > target.lastBoxDate)) {
      target.lastBoxDate = cDate;
    }
  }

  const people: CashBoxPersonSummary[] = [];
  for (const b of buckets.values()) {
    b.pendingTillDate = round2(b.appReceivedTillDate - b.boxReceivedTillDate);
    if (b.sourceType === 'other') continue;
    const sm = salesmen.find((s) => s.id === b.salesmanId);
    if (sm?.active !== false || b.appReceivedTillDate !== 0 || b.boxReceivedTillDate !== 0) {
      people.push(b);
    }
  }
  people.sort(
    (a, b) =>
      b.pendingTillDate - a.pendingTillDate ||
      a.name.localeCompare(b.name),
  );
  otherBucket.pendingTillDate = round2(otherBucket.appReceivedTillDate - otherBucket.boxReceivedTillDate);
  people.push(otherBucket);

  const totalPendingTillDate = round2(totalAppCashTillDate - totalBoxReceivedTillDate);

  return {
    asOfDate,
    openingDate,
    totalAppCashTillDate,
    totalAppCashInPeriod,
    totalBoxReceivedTillDate,
    totalBoxReceivedInPeriod,
    totalPendingTillDate,
    people,
    entriesInPeriod,
    allEntriesTillDate,
  };
}

