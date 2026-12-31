import React from "react";
import {
  ArrowLeft,
  Building2,
  CreditCard,
  Edit2,
  FileText,
  Phone,
  Receipt,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { nameFromMap } from "../../../hooks/useAutoOdiaName";
import {
  Bill,
  BillingSettings,
  CustomerAdjustment,
  ExistingCustomer,
  PaymentRecord,
  Product,
} from "../../../types";
import { money } from "../../../utils/billing";
import { adjustmentCategoryLabel } from "../../../utils/customerAdjustments";
import { formatBillNumber, formatBillRef, isGstExcludedBill } from "../../../utils/invoiceCommon";
import type { DateMismatchedReversal } from "../../../utils/paymentReversal";
import {
  formatEntryDate,
  type LedgerEntryWithBalance,
} from "./useCustomerDetailLedger";

export interface CustomerDetailDesktopSectionProps {
  customer: ExistingCustomer;
  language: "en" | "or";
  customerNameMap: Map<string, string>;
  billingSettings: BillingSettings;
  products: Product[];
  bills?: Bill[];
  ledger: any;
  creditLimit: number;
  openingBal: number;
  balanceDue: number;
  rawBalance: number;
  isOverLimit: boolean;
  creditSummary: any;
  statementWaText: string;
  statementWaUrl: string | null;
  setWaPhonePrompt: React.Dispatch<React.SetStateAction<{ text: string; input: string } | null>>;
  entriesWithBalance: LedgerEntryWithBalance[];
  showReversed: boolean;
  setShowReversed: React.Dispatch<React.SetStateAction<boolean>>;
  pairedReversedCount: number;
  reversedOriginalIds: Set<string>;
  mismatchedReversals: DateMismatchedReversal[];
  onAlignReversalDates: (items: DateMismatchedReversal[]) => void;
  setSelectedCustomer: React.Dispatch<React.SetStateAction<ExistingCustomer | null>>;
  setShowRecordPayment: React.Dispatch<React.SetStateAction<boolean>>;
  setShowRefund: React.Dispatch<React.SetStateAction<boolean>>;
  onRouteBillAction: (bill: Bill, action: "edit" | "delete") => void;
  onRoutePaymentAction: (payment: PaymentRecord, action: "edit" | "delete") => void;
  setCustomerToDelete: React.Dispatch<React.SetStateAction<ExistingCustomer | null>>;
  openEditCustomer: (ec: ExistingCustomer) => void;
  startBillForCustomer: (name: string, phone?: string) => void;
  applyAdvanceToInvoices: (customerName: string) => void;
  totalAdjustments?: number;
  onOpenAdjustment?: () => void;
  onEditAdjustment?: (adj: CustomerAdjustment) => void;
  onDeleteAdjustment?: (adj: CustomerAdjustment) => void;
}

export const CustomerDetailDesktopSection: React.FC<CustomerDetailDesktopSectionProps> = ({
  customer: c,
  language,
  customerNameMap,
  billingSettings,
  products,
  bills,
  ledger,
  creditLimit,
  openingBal,
  balanceDue,
  rawBalance,
  isOverLimit,
  creditSummary,
  statementWaText,
  statementWaUrl,
  setWaPhonePrompt,
  entriesWithBalance,
  showReversed,
  setShowReversed,
  pairedReversedCount,
  reversedOriginalIds,
  mismatchedReversals,
  onAlignReversalDates,
  setSelectedCustomer,
  setShowRecordPayment,
  setShowRefund,
  onRouteBillAction,
  onRoutePaymentAction,
  setCustomerToDelete,
  openEditCustomer,
  startBillForCustomer,
  applyAdvanceToInvoices,
  totalAdjustments = 0,
  onOpenAdjustment,
  onEditAdjustment,
  onDeleteAdjustment,
}) => (
  <>
    {/* Sticky header — works on mobile & desktop */}
    <div className="sticky top-0 z-20 bg-[var(--bg)]/95 backdrop-blur border-b border-black/5 px-0 py-3 flex items-center gap-2 sm:gap-3 w-full">
      <button
        type="button"
        onClick={() => {
          setSelectedCustomer(null);
          setShowRecordPayment(false);
        }}
        className="p-2 -ml-1 rounded-full hover:bg-black/5 cursor-pointer shrink-0"
        aria-label="Back"
      >
        <ArrowLeft className="w-5 h-5 text-slate-800" />
      </button>
      <div className="min-w-0 flex-1">
        <h1 className="text-base sm:text-lg font-bold text-slate-900 min-w-0 break-words lg:truncate">
          {nameFromMap(customerNameMap, c, language)}
        </h1>
        <p className="text-xs text-slate-500 min-w-0 break-words lg:truncate">
          {c.phone || "No phone"}
        </p>
      </div>
      <button
        type="button"
        onClick={() => openEditCustomer(c)}
        className="text-sm font-semibold text-[var(--primary)] px-2.5 sm:px-3 py-1.5 rounded-lg hover:bg-[var(--primary)]/10 cursor-pointer shrink-0"
      >
        Edit
      </button>
    </div>

    <div className="hh-detail-cols px-0 py-4 space-y-3 w-full">
      {/* Summary card */}
      <div
        data-card-tone={
          rawBalance < 0 ? "received" : balanceDue > 0 ? "due" : "sales"
        }
        className="rounded-2xl border shadow-sm p-4 space-y-3 transition-colors"
      >
        <div className="flex flex-wrap justify-between items-baseline gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`text-xs font-bold uppercase tracking-wider ${
                rawBalance < 0
                  ? "text-emerald-800"
                  : balanceDue > 0
                    ? "text-rose-800"
                    : "text-slate-600"
              }`}
            >
              {rawBalance < 0 ? "Advance on Account" : "Balance due"}
            </span>
            {rawBalance < 0 && (
              <span className="px-2 py-0.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white shadow-xs">
                ADVANCE CREDIT
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isOverLimit && (
              <span className="text-xs font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                Over limit
              </span>
            )}
            <span
              className={`text-xl sm:text-2xl font-black tabular-nums ${
                rawBalance < 0
                  ? "text-emerald-700"
                  : balanceDue > 0
                    ? "text-rose-600"
                    : "text-emerald-700"
              }`}
            >
              {rawBalance < 0
                ? `₹${money(Math.abs(rawBalance))} (Advance)`
                : `₹${money(balanceDue)}`}
            </span>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
          <div className="rounded-xl bg-white/75 border border-black/5 px-2.5 py-2">
            <div className="text-xs text-slate-500">Total billed</div>
            <div className="font-bold text-slate-900 tabular-nums">
              ₹{money(ledger.totalBilled)}
            </div>
          </div>
          {(ledger.totalReturns || 0) > 0 && (
            <div className="rounded-xl bg-white/75 border border-black/5 px-2.5 py-2">
              <div className="text-xs text-slate-500">Sales returns</div>
              <div className="font-bold text-blue-700 tabular-nums">
                -₹{money(ledger.totalReturns)}
              </div>
            </div>
          )}
          {openingBal !== 0 && (
            <div className="rounded-xl bg-white/75 border border-black/5 px-2.5 py-2">
              <div className="text-xs text-slate-500">Opening bal.</div>
              <div className="font-bold text-slate-900 tabular-nums">
                ₹{money(openingBal)}
              </div>
            </div>
          )}
          {totalAdjustments !== 0 && (
            <div className="rounded-xl bg-white/75 border border-black/5 px-2.5 py-2">
              <div className="text-xs text-slate-500">Adjustments</div>
              <div
                className={`font-bold tabular-nums ${
                  totalAdjustments > 0 ? "text-rose-600" : "text-emerald-700"
                }`}
              >
                {totalAdjustments > 0 ? "+" : "−"}₹{money(Math.abs(totalAdjustments))}
              </div>
            </div>
          )}
          <div className="rounded-xl bg-white/75 border border-black/5 px-2.5 py-2">
            <div className="text-xs text-slate-500">Total paid</div>
            <div className="font-bold text-emerald-700 tabular-nums">
              ₹{money(ledger.totalPaid)}
            </div>
          </div>
          <div className="rounded-xl bg-white/75 border border-black/5 px-2.5 py-2">
            <div className="text-xs text-slate-500">Credit limit</div>
            <div className="font-bold text-slate-900 tabular-nums">
              {creditLimit > 0 ? `₹${money(creditLimit)}` : "No limit"}
            </div>
          </div>
        </div>
      </div>

      {/* Address */}
      {(c.address || c.city || c.gstin) && (
        <div
          data-card-tone="neutral"
          className="rounded-2xl border shadow-sm p-4 space-y-1.5 text-sm"
        >
          {c.address && <p className="text-slate-700">{c.address}</p>}
          {c.city && <p className="text-slate-500">{c.city}</p>}
          {c.gstin && (
            <p className="font-mono text-xs text-slate-600">
              GSTIN {c.gstin}
            </p>
          )}
        </div>
      )}

      {/* Advance / credit: use it on unpaid invoices or pay it back */}
      {(creditSummary.advance > 0.004 || creditSummary.overpaid > 0.004 || creditSummary.refundable > 0.004) && (
        <div className="p-3 rounded-xl border border-sky-200 bg-sky-50 text-sky-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>
            {creditSummary.advance > 0.004 && <>Advance on account: <b>₹{money(creditSummary.advance)}</b>. </>}
            {creditSummary.overpaid > 0.004 && <>Paid above invoice value (returns): <b>₹{money(creditSummary.overpaid)}</b>. </>}
            {creditSummary.refundable > 0.004 && <>Net credit owed to customer: <b>₹{money(creditSummary.refundable)}</b>.</>}
          </span>
          <span className="flex gap-2 shrink-0">
            {creditSummary.canApply && (
              <button
                type="button"
                onClick={() => applyAdvanceToInvoices(c.name)}
                className="px-3 py-1.5 rounded-lg bg-sky-700 text-white font-bold hover:bg-sky-800 cursor-pointer"
              >
                Use on unpaid invoices
              </button>
            )}
            {creditSummary.refundable > 0.004 && (
              <button
                type="button"
                onClick={() => setShowRefund(true)}
                className="px-3 py-1.5 rounded-lg bg-white border border-sky-300 text-sky-900 font-bold hover:bg-sky-100 cursor-pointer"
              >
                Refund to customer
              </button>
            )}
          </span>
        </div>
      )}

      {/* Primary actions — unchanged on mobile/tablet; balanced two-row layout on desktop (lg+) */}
      <div className="flex flex-col sm:flex-row lg:flex-col gap-2 lg:gap-2.5">
        <div className="contents lg:grid lg:grid-cols-2 lg:gap-2.5">
          <button
            type="button"
            onClick={() => startBillForCustomer(c.name, c.phone)}
            className="flex-1 lg:w-full px-4 py-3 rounded-xl bg-[var(--primary)] hover:opacity-95 text-white font-semibold text-sm cursor-pointer active:scale-[0.99] transition-opacity flex items-center justify-center gap-2 whitespace-nowrap min-h-[44px]"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>New bill</span>
          </button>
          <button
            type="button"
            onClick={() => setShowRecordPayment(true)}
            className="flex-1 lg:w-full px-4 py-3 rounded-xl bg-white hover:bg-slate-50 border border-[var(--primary)]/30 text-[var(--primary)] font-semibold text-sm cursor-pointer active:scale-[0.99] transition-colors flex items-center justify-center gap-2 whitespace-nowrap min-h-[44px]"
          >
            <CreditCard className="w-4 h-4 shrink-0" />
            <span>Record payment</span>
          </button>
        </div>
        <div className="contents lg:flex lg:flex-row lg:items-stretch lg:gap-2">
          {onOpenAdjustment && (
            <button
              type="button"
              onClick={onOpenAdjustment}
              className="lg:flex-1 px-4 py-3 rounded-xl bg-white border border-black/15 text-slate-800 font-semibold text-sm flex items-center justify-center gap-1.5 hover:bg-slate-50 cursor-pointer transition-colors whitespace-nowrap min-h-[44px]"
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0 text-slate-600" />
              <span>Adjust</span>
            </button>
          )}
          {statementWaUrl ? (
            <a
              href={statementWaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="lg:flex-1 px-4 py-3 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-sm flex items-center justify-center gap-1.5 hover:bg-emerald-100 transition-colors whitespace-nowrap min-h-[44px]"
            >
              <Share2 className="w-4 h-4 shrink-0 text-emerald-700" />
              <span>Share</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={() => setWaPhonePrompt({ text: statementWaText, input: "" })}
              className="lg:flex-1 px-4 py-3 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-sm flex items-center justify-center gap-1.5 hover:bg-emerald-100 cursor-pointer transition-colors whitespace-nowrap min-h-[44px]"
            >
              <Share2 className="w-4 h-4 shrink-0 text-emerald-700" />
              <span>Share</span>
            </button>
          )}
          <div className="flex gap-2 lg:contents">
            {c.phone && (
              <a
                href={`tel:${c.phone}`}
                className="flex-1 sm:flex-none lg:flex-1 px-4 py-3 rounded-xl bg-white hover:bg-slate-50 border border-black/10 text-slate-800 font-semibold text-sm flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap min-h-[44px]"
              >
                <Phone className="w-4 h-4 shrink-0" />
                <span>Call</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => setCustomerToDelete(c)}
              className="px-3 lg:px-0 lg:w-11 py-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-100 cursor-pointer transition-colors flex items-center justify-center shrink-0 min-h-[44px]"
              aria-label="Delete customer"
              title="Delete customer"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      </div>

      {/* Ledger */}
      <div className="bg-white rounded-2xl border border-black/5 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-black/5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Receipt className="w-4 h-4 text-[var(--primary)]" />
            Customer ledger
          </h2>
          <div className="flex items-center gap-2.5">
            {pairedReversedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowReversed((v) => !v)}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                  showReversed
                    ? "bg-slate-800 text-white border-slate-800"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {showReversed ? "Hide reversed" : `Show reversed (${pairedReversedCount})`}
              </button>
            )}
            <span className="text-xs text-slate-500">
              {entriesWithBalance.length} entr
              {entriesWithBalance.length === 1 ? "y" : "ies"}
            </span>
          </div>
        </div>
        {mismatchedReversals.length > 0 && (
          <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
            <span>
              {mismatchedReversals.length === 1
                ? `A reversal is dated ${formatEntryDate(mismatchedReversals[0].reversalDate)} instead of ${formatEntryDate(mismatchedReversals[0].originalDate)} (making Today's collection negative).`
                : `${mismatchedReversals.length} reversals are dated after their original receipts.`}
            </span>
            <button
              type="button"
              onClick={() => onAlignReversalDates(mismatchedReversals)}
              className="px-3 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold cursor-pointer shrink-0"
            >
              {mismatchedReversals.length === 1
                ? `Move to ${formatEntryDate(mismatchedReversals[0].originalDate)}`
                : "Move to original dates"}
            </button>
          </div>
        )}

        {entriesWithBalance.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <Receipt className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-500">No transactions yet</p>
            <p className="text-xs text-slate-400 mt-1">
              Create a bill or record a payment to start the ledger
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-black/5">
            {entriesWithBalance.map((entry) => {
              if (entry.kind === "opening") {
                return (
                  <li
                    key={entry.id}
                    className="px-3 sm:px-4 py-3 flex gap-3 items-start"
                  >
                    <div className="mt-0.5 hh-icon-badge hh-icon-badge--sm hh-icon-badge--slate">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-800">
                          Opening balance
                        </span>
                        <span
                          className={`text-sm font-bold tabular-nums ${
                            entry.amount > 0
                              ? "text-rose-600"
                              : "text-emerald-700"
                          }`}
                        >
                          {entry.amount > 0 ? "+" : ""}₹
                          {money(Math.abs(entry.amount))}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mt-0.5">
                        <span className="text-xs text-slate-500">
                          {formatEntryDate(entry.date)}
                        </span>
                        <span className="text-xs text-slate-400 tabular-nums">
                          Bal {entry.runningBalance < 0 ? `₹${money(Math.abs(entry.runningBalance))} (Adv)` : `₹${money(entry.runningBalance)}`}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              }

              if (entry.kind === "return") {
                const ret = entry.salesReturn;
                return (
                  <li
                    key={entry.id}
                    className="px-3 sm:px-4 py-3 flex gap-3 items-start group"
                  >
                    <div className="mt-0.5 hh-icon-badge hh-icon-badge--sm hh-icon-badge--blue">
                      <RotateCcw className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-800">
                          Sales Return {ret.creditNoteNo ? `· CN #${ret.creditNoteNo}` : ""}
                        </span>
                        <span className="text-sm font-bold tabular-nums text-blue-700">
                          −₹{money(entry.amount)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                        <span className="text-xs text-slate-500">
                          {formatEntryDate(entry.date)}
                        </span>
                        <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                          {isGstExcludedBill(entry.bill, products) ? "Memo" : "Invoice"} #{formatBillNumber(entry.bill, billingSettings)}
                        </span>
                        {ret.reason && (
                          <span className="text-xs text-slate-400 truncate max-w-[10rem] sm:max-w-xs">
                            {ret.reason}
                          </span>
                        )}
                        <span className="text-xs text-slate-400 tabular-nums ml-auto">
                          Bal {entry.runningBalance < 0 ? `₹${money(Math.abs(entry.runningBalance))} (Adv)` : `₹${money(entry.runningBalance)}`}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              }

              if (entry.kind === "bill") {
                const b = entry.bill;
                const invNo = formatBillNumber(b, billingSettings);
                const isNg = isGstExcludedBill(b, products);
                return (
                  <li
                    key={entry.id}
                    className="px-3 sm:px-4 py-3 flex gap-3 items-start group"
                  >
                    <div className="mt-0.5 hh-icon-badge hh-icon-badge--sm hh-icon-badge--amber">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5">
                          <span>{isNg ? "Cash Memo" : "Bill"} {invNo}</span>
                          {isNg && (
                            <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 uppercase">
                              Non-GST
                            </span>
                          )}
                        </span>
                        <span className="text-sm font-bold tabular-nums text-rose-600">
                          +₹{money(entry.amount)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                        <span className="text-xs text-slate-500">
                          {formatEntryDate(entry.date)}
                        </span>
                        {entry.due > 0 && (
                          <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-rose-50 text-rose-600">
                            Due ₹{money(entry.due)}
                          </span>
                        )}
                        {entry.due <= 0 && (
                          <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                            Paid
                          </span>
                        )}
                        <span className="text-xs text-slate-400 tabular-nums ml-auto">
                          Bal {entry.runningBalance < 0 ? `₹${money(Math.abs(entry.runningBalance))} (Adv)` : `₹${money(entry.runningBalance)}`}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        <button
                          type="button"
                          onClick={() => onRouteBillAction(b, "edit")}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary)] px-2 py-1 rounded-lg hover:bg-[var(--primary)]/10 cursor-pointer"
                        >
                          <Edit2 className="w-3 h-3" /> Edit in Billing
                        </button>
                        <button
                          type="button"
                          onClick={() => onRouteBillAction(b, "delete")}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 px-2 py-1 rounded-lg hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete in Billing
                        </button>
                      </div>
                    </div>
                  </li>
                );
              }

              if (entry.kind === "adjustment") {
                const adj = entry.adjustment;
                const isDebit = adj.direction === "debit";
                return (
                  <li
                    key={entry.id}
                    className="px-3 sm:px-4 py-3 flex gap-3 items-start group"
                  >
                    <div
                      className={`mt-0.5 hh-icon-badge hh-icon-badge--sm ${
                        isDebit ? "hh-icon-badge--amber" : "hh-icon-badge--blue"
                      }`}
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5 flex-wrap">
                          <span>{adjustmentCategoryLabel(adj.category)}</span>
                          <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {isDebit ? "Added to due" : "Discount / Credit"}
                          </span>
                        </span>
                        <span
                          className={`text-sm font-bold tabular-nums ${
                            isDebit ? "text-rose-600" : "text-emerald-700"
                          }`}
                        >
                          {isDebit ? "+" : "−"}₹{money(adj.amount)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                        <span className="text-xs text-slate-500">
                          {formatEntryDate(entry.date)}
                        </span>
                        {adj.note && (
                          <span className="text-xs text-slate-500 truncate max-w-[14rem] sm:max-w-xs">
                            {adj.note}
                          </span>
                        )}
                        <span className="text-xs text-slate-400 tabular-nums ml-auto">
                          Bal {entry.runningBalance < 0 ? `₹${money(Math.abs(entry.runningBalance))} (Adv)` : `₹${money(entry.runningBalance)}`}
                        </span>
                      </div>
                      {(onEditAdjustment || onDeleteAdjustment) && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {onEditAdjustment && (
                            <button
                              type="button"
                              onClick={() => onEditAdjustment(adj)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary)] px-2 py-1 rounded-lg hover:bg-[var(--primary)]/10 cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" /> Edit
                            </button>
                          )}
                          {onDeleteAdjustment && (
                            <button
                              type="button"
                              onClick={() => onDeleteAdjustment(adj)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 px-2 py-1 rounded-lg hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" /> Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                );
              }

              // payment
              const p = entry.payment;
              const modeLabel = (p.mode || "cash").toUpperCase();
              const isReversal = Boolean(p.reversalOf);
              const isReversedOrig = Boolean(p.id && reversedOriginalIds.has(String(p.id)));
              return (
                <li
                  key={entry.id}
                  className={`px-3 sm:px-4 py-3 flex gap-3 items-start group ${isReversal || isReversedOrig ? "bg-slate-50/70" : ""}`}
                >
                  <div className="mt-0.5 hh-icon-badge hh-icon-badge--sm hh-icon-badge--green">
                    <CreditCard className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5 flex-wrap">
                        <span>
                          {p.isRefund ? "Refund paid" : "Payment"}
                          {p.billId ? ` · Bill ${formatBillRef(p.billId, bills ?? ledger?.bills, billingSettings)}` : ""}
                        </span>
                        {isReversal && (
                          <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                            Reversal
                          </span>
                        )}
                        {isReversedOrig && (
                          <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600">
                            Reversed
                          </span>
                        )}
                      </span>
                      <span className={`text-sm font-bold tabular-nums ${entry.amount < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                        {entry.amount < 0 ? "+" : "−"}₹{money(Math.abs(entry.amount))}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      <span className="text-xs text-slate-500">
                        {formatEntryDate(entry.date)}
                      </span>
                      <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {modeLabel}
                      </span>
                      {p.referenceNote && (
                        <span className="text-xs text-slate-400 truncate max-w-[10rem] sm:max-w-xs">
                          {p.referenceNote}
                        </span>
                      )}
                      <span className="text-xs text-slate-400 tabular-nums ml-auto">
                        Bal {entry.runningBalance < 0 ? `₹${money(Math.abs(entry.runningBalance))} (Adv)` : `₹${money(entry.runningBalance)}`}
                      </span>
                    </div>
                    {!entry.isLegacy && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {!p.isRefund && !isReversedOrig && (
                        <button
                          type="button"
                          onClick={() => onRoutePaymentAction(p, "edit")}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary)] px-2 py-1 rounded-lg hover:bg-[var(--primary)]/10 cursor-pointer"
                        >
                          <Edit2 className="w-3 h-3" /> {isReversal ? "Edit date in Payments" : "Edit in Payments"}
                        </button>
                        )}
                        {!isReversal && !isReversedOrig && (
                        <button
                          type="button"
                          onClick={() => onRoutePaymentAction(p, "delete")}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 px-2 py-1 rounded-lg hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete in Payments
                        </button>
                        )}
                      </div>
                    )}
                    {entry.isLegacy && (
                      <p className="text-xs text-slate-400 mt-1">
                        Linked to invoice payment (edit via bill)
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  </>
);
