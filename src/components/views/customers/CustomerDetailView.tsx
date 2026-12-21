import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { MessageCircle } from "lucide-react";
import {
  Bill,
  BillingSettings,
  CustomerAdjustment,
  CustomerAdjustmentCategory,
  CustomerAdjustmentDirection,
  ExistingCustomer,
  OrganizationProfile,
  PaymentMode,
  PaymentRecord,
  Product,
} from "../../../types";
import { money } from "../../../utils/billing";
import { adjustmentCategoryLabel } from "../../../utils/customerAdjustments";
import { openExternalUrl } from "../../../utils/openExternalUrl";
import type { DateMismatchedReversal } from "../../../utils/paymentReversal";
import { normCustName } from "../../../context/ledgerHelpers";
import { nameFromMap } from "../../../hooks/useAutoOdiaName";
import { ConfirmModal } from "../../ui";
import { RecordPaymentModal } from "../../common/RecordPaymentModal";
import { RecordRefundModal } from "../../common/RecordRefundModal";
import { CustomerAdjustmentModal } from "../../common/CustomerAdjustmentModal";
import { computeCustomerDetailLedger } from "./useCustomerDetailLedger";
import { CustomerDetailPhoneSection } from "./CustomerDetailPhoneSection";
import { CustomerDetailDesktopSection } from "./CustomerDetailDesktopSection";

export interface CustomerDetailViewProps {
  customer: ExistingCustomer;
  isPhone: boolean;
  language: "en" | "or";
  t: (key: string, vars?: Record<string, string | number>) => string;
  customerNameMap: Map<string, string>;
  customerTypeById: Map<string, string>;
  customerTypeByName: Map<string, string>;
  orgProfile?: OrganizationProfile;
  billingSettings: BillingSettings;
  products: Product[];
  existingCustomers: ExistingCustomer[];
  bills: Bill[];
  palette: any;
  phoneDetailTab: "summary" | "ledger";
  setPhoneDetailTab: React.Dispatch<React.SetStateAction<"summary" | "ledger">>;
  ledgerFilter: "all" | "bill" | "payment" | "return" | "adjustment";
  setLedgerFilter: React.Dispatch<React.SetStateAction<"all" | "bill" | "payment" | "return" | "adjustment">>;
  expandedLedgerEntryId: string | null;
  setExpandedLedgerEntryId: React.Dispatch<React.SetStateAction<string | null>>;
  waPhonePrompt: { text: string; input: string } | null;
  setWaPhonePrompt: React.Dispatch<React.SetStateAction<{ text: string; input: string } | null>>;
  showRecordPayment: boolean;
  setShowRecordPayment: React.Dispatch<React.SetStateAction<boolean>>;
  showRefund: boolean;
  setShowRefund: React.Dispatch<React.SetStateAction<boolean>>;
  onRouteBillAction: (bill: Bill, action: "edit" | "delete") => void;
  onRoutePaymentAction: (payment: PaymentRecord, action: "edit" | "delete") => void;
  customerToDelete: ExistingCustomer | null;
  setCustomerToDelete: React.Dispatch<React.SetStateAction<ExistingCustomer | null>>;
  setSelectedCustomer: React.Dispatch<React.SetStateAction<ExistingCustomer | null>>;
  openEditCustomer: (ec: ExistingCustomer) => void;
  startBillForCustomer: (name: string, phone?: string) => void;
  getCustomerLedger: (customerKey: string, phone?: string, altPhone?: string) => any;
  getCustomerCreditSummary: (customerName: string) => any;
  applyAdvanceToInvoices: (customerName: string) => void;
  recordCustomerRefund: (
    customerName: string,
    amount: number,
    date: string,
    mode?: PaymentMode,
    note?: string,
    customerId?: string,
  ) => boolean;
  recordCustomerPayment: (
    customerName: string,
    amount: number,
    paymentDate: string,
    mode?: PaymentMode,
    referenceNote?: string,
    billId?: number,
    customerId?: string,
  ) => boolean;
  updatePayment?: (updated: PaymentRecord, reason?: string) => boolean;
  deleteCustomer: (id: string, comment?: string, opts?: { removePayments?: boolean }) => void;
  addCustomerAdjustment?: (
    adj: Omit<CustomerAdjustment, "id" | "createdAt" | "updatedAt" | "recordedBy">,
  ) => CustomerAdjustment | null;
  updateCustomerAdjustment?: (
    id: string,
    patch: Partial<Pick<CustomerAdjustment, "date" | "direction" | "category" | "amount" | "note">>,
  ) => CustomerAdjustment | null;
  deleteCustomerAdjustment?: (id: string, reason?: string) => boolean;
}

export const CustomerDetailView: React.FC<CustomerDetailViewProps> = ({
  customer: c,
  isPhone,
  language,
  t,
  customerNameMap,
  customerTypeById,
  customerTypeByName,
  orgProfile,
  billingSettings,
  products,
  existingCustomers,
  bills,
  palette,
  phoneDetailTab,
  setPhoneDetailTab,
  ledgerFilter,
  setLedgerFilter,
  expandedLedgerEntryId,
  setExpandedLedgerEntryId,
  waPhonePrompt,
  setWaPhonePrompt,
  showRecordPayment,
  setShowRecordPayment,
  showRefund,
  setShowRefund,
  onRouteBillAction,
  onRoutePaymentAction,
  customerToDelete,
  setCustomerToDelete,
  setSelectedCustomer,
  openEditCustomer,
  startBillForCustomer,
  getCustomerLedger,
  getCustomerCreditSummary,
  applyAdvanceToInvoices,
  recordCustomerRefund,
  recordCustomerPayment,
  updatePayment,
  deleteCustomer,
  addCustomerAdjustment,
  updateCustomerAdjustment,
  deleteCustomerAdjustment,
}) => {
  const [showReversed, setShowReversed] = useState(false);
  const [showAdjustmentModal, setShowAdjustmentModal] = useState(false);
  const [adjustmentToEdit, setAdjustmentToEdit] = useState<CustomerAdjustment | null>(null);
  const [adjustmentToDelete, setAdjustmentToDelete] = useState<CustomerAdjustment | null>(null);
  useEffect(() => {
    setShowReversed(false);
  }, [c.id, c.name]);

  const {
    ledger,
    creditLimit,
    openingBal,
    balanceDue,
    rawBalance,
    isOverLimit,
    entriesWithBalance,
    pairedReversedCount,
    reversedOriginalIds,
    mismatchedReversals,
    statementWaText,
    statementWaUrl,
    customerTypeLabel,
    creditSummary,
    hasAdvanceScreen,
    creditLimitPct,
    phoneLedgerEntries,
    totalAdjustments,
    adjustmentsCount,
  } = computeCustomerDetailLedger({
    customer: c,
    language,
    customerNameMap,
    customerTypeById,
    customerTypeByName,
    orgProfile,
    ledgerFilter,
    showReversed,
    getCustomerLedger,
    getCustomerCreditSummary,
  });

  const handleAlignReversalDates = (items: DateMismatchedReversal[]) => {
    if (!updatePayment) return;
    for (const item of items) {
      updatePayment(
        { ...item.reversal, paymentDate: item.originalDate },
        `Aligned reversal date to original receipt (${item.originalDate})`,
      );
    }
  };

  return (
    <div id="view-customers" className="hh-view w-full min-w-0 pb-24">
      {isPhone ? (
        <CustomerDetailPhoneSection
          customer={c}
          language={language}
          t={t}
          customerNameMap={customerNameMap}
          billingSettings={billingSettings}
          bills={bills}
          ledger={ledger}
          creditLimit={creditLimit}
          openingBal={openingBal}
          balanceDue={balanceDue}
          rawBalance={rawBalance}
          isOverLimit={isOverLimit}
          creditSummary={creditSummary}
          hasAdvanceScreen={hasAdvanceScreen}
          creditLimitPct={creditLimitPct}
          customerTypeLabel={customerTypeLabel}
          statementWaText={statementWaText}
          statementWaUrl={statementWaUrl}
          phoneLedgerEntries={phoneLedgerEntries}
          showReversed={showReversed}
          setShowReversed={setShowReversed}
          pairedReversedCount={pairedReversedCount}
          reversedOriginalIds={reversedOriginalIds}
          mismatchedReversals={mismatchedReversals}
          onAlignReversalDates={handleAlignReversalDates}
          phoneDetailTab={phoneDetailTab}
          setPhoneDetailTab={setPhoneDetailTab}
          ledgerFilter={ledgerFilter}
          setLedgerFilter={setLedgerFilter}
          expandedLedgerEntryId={expandedLedgerEntryId}
          setExpandedLedgerEntryId={setExpandedLedgerEntryId}
          setWaPhonePrompt={setWaPhonePrompt}
          setShowRecordPayment={setShowRecordPayment}
          setShowRefund={setShowRefund}
          onRouteBillAction={onRouteBillAction}
          onRoutePaymentAction={onRoutePaymentAction}
          setCustomerToDelete={setCustomerToDelete}
          setSelectedCustomer={setSelectedCustomer}
          openEditCustomer={openEditCustomer}
          startBillForCustomer={startBillForCustomer}
          applyAdvanceToInvoices={applyAdvanceToInvoices}
          adjustmentsCount={adjustmentsCount}
          totalAdjustments={totalAdjustments}
          onOpenAdjustment={
            addCustomerAdjustment
              ? () => {
                  setAdjustmentToEdit(null);
                  setShowAdjustmentModal(true);
                }
              : undefined
          }
          onEditAdjustment={
            updateCustomerAdjustment
              ? (adj) => {
                  setAdjustmentToEdit(adj);
                  setShowAdjustmentModal(true);
                }
              : undefined
          }
          onDeleteAdjustment={
            deleteCustomerAdjustment ? (adj) => setAdjustmentToDelete(adj) : undefined
          }
        />
      ) : (
        <CustomerDetailDesktopSection
          customer={c}
          language={language}
          customerNameMap={customerNameMap}
          billingSettings={billingSettings}
          products={products}
          bills={bills}
          ledger={ledger}
          creditLimit={creditLimit}
          openingBal={openingBal}
          balanceDue={balanceDue}
          rawBalance={rawBalance}
          isOverLimit={isOverLimit}
          creditSummary={creditSummary}
          statementWaText={statementWaText}
          statementWaUrl={statementWaUrl}
          setWaPhonePrompt={setWaPhonePrompt}
          entriesWithBalance={entriesWithBalance}
          showReversed={showReversed}
          setShowReversed={setShowReversed}
          pairedReversedCount={pairedReversedCount}
          reversedOriginalIds={reversedOriginalIds}
          mismatchedReversals={mismatchedReversals}
          onAlignReversalDates={handleAlignReversalDates}
          setSelectedCustomer={setSelectedCustomer}
          setShowRecordPayment={setShowRecordPayment}
          setShowRefund={setShowRefund}
          onRouteBillAction={onRouteBillAction}
          onRoutePaymentAction={onRoutePaymentAction}
          setCustomerToDelete={setCustomerToDelete}
          openEditCustomer={openEditCustomer}
          startBillForCustomer={startBillForCustomer}
          applyAdvanceToInvoices={applyAdvanceToInvoices}
          totalAdjustments={totalAdjustments}
          onOpenAdjustment={
            addCustomerAdjustment
              ? () => {
                  setAdjustmentToEdit(null);
                  setShowAdjustmentModal(true);
                }
              : undefined
          }
          onEditAdjustment={
            updateCustomerAdjustment
              ? (adj) => {
                  setAdjustmentToEdit(adj);
                  setShowAdjustmentModal(true);
                }
              : undefined
          }
          onDeleteAdjustment={
            deleteCustomerAdjustment ? (adj) => setAdjustmentToDelete(adj) : undefined
          }
        />
      )}

      {/* Delete customer */}
      {customerToDelete && (
        <ConfirmModal
          isOpen
          title="Delete customer?"
          subtitle={`${customerToDelete.name}${customerToDelete.phone ? ` · ${customerToDelete.phone}` : ""}`}
          message="Remove this customer from the directory? Past bills and every payment stay in the records."
          impactItems={[
            { label: "Total Billed", detail: `₹${money(ledger.totalBilled)}` },
            { label: "Balance Due", detail: balanceDue > 0 ? `₹${money(balanceDue)}` : "Settled" },
          ]}
          confirmButtonLabel="Delete Customer"
          variant="danger"
          rectificationPrompt="Reason for deleting customer *"
          rectificationPlaceholder="e.g. Duplicate customer, merged account, business closed"
          reasonPresets={["Duplicate customer", "Merged account", "Business closed", "Test entry"]}
          commentMinLength={4}
          onConfirmWithOptions={({ comment, optionalChecked }) => {
            if (customerToDelete.id) {
              deleteCustomer(customerToDelete.id, comment || undefined, {
                removePayments: optionalChecked,
              });
            }
            setCustomerToDelete(null);
            setSelectedCustomer(null);
          }}
          onConfirm={() => {}}
          onClose={() => setCustomerToDelete(null)}
        />
      )}

      {/* Refund credit to customer */}
      {showRefund && (
        <RecordRefundModal
          customerName={nameFromMap(customerNameMap, c, language)}
          maxAmount={getCustomerCreditSummary(c.name).refundable}
          onClose={() => setShowRefund(false)}
          onSave={(amount, date, mode, note) =>
            recordCustomerRefund(c.name, amount, date, mode, note, c.id)
          }
        />
      )}

      {/* Non-cash balance adjustment (transportation, discount, rounding, other) */}
      {showAdjustmentModal && (
        <CustomerAdjustmentModal
          customerName={nameFromMap(customerNameMap, c, language)}
          currentRawBalance={rawBalance}
          adjustmentToEdit={adjustmentToEdit}
          onClose={() => {
            setShowAdjustmentModal(false);
            setAdjustmentToEdit(null);
          }}
          onSave={(payload: {
            date: string;
            direction: CustomerAdjustmentDirection;
            category: CustomerAdjustmentCategory;
            amount: number;
            note?: string;
          }) => {
            if (adjustmentToEdit && updateCustomerAdjustment) {
              return Boolean(updateCustomerAdjustment(adjustmentToEdit.id, payload));
            }
            if (!addCustomerAdjustment) return false;
            return Boolean(
              addCustomerAdjustment({
                customerId: c.id,
                customerName: c.name,
                customerPhone: c.phone || undefined,
                ...payload,
              }),
            );
          }}
        />
      )}

      {/* Delete adjustment confirm */}
      {adjustmentToDelete && deleteCustomerAdjustment && (
        <ConfirmModal
          isOpen
          variant="danger"
          title="Delete adjustment?"
          subtitle={`${adjustmentCategoryLabel(adjustmentToDelete.category)} · ${adjustmentToDelete.direction === "debit" ? "+" : "−"}₹${money(adjustmentToDelete.amount)}`}
          message={`Remove this ${adjustmentCategoryLabel(adjustmentToDelete.category).toLowerCase()} adjustment from ${c.name}'s ledger? Their balance will recalculate immediately.`}
          confirmButtonLabel="Delete Adjustment"
          onClose={() => setAdjustmentToDelete(null)}
          onConfirm={() => {
            deleteCustomerAdjustment(adjustmentToDelete.id, "Removed from customer ledger");
            setAdjustmentToDelete(null);
          }}
        />
      )}

      {/* Record payment */}
      {showRecordPayment && (
        <RecordPaymentModal
          isOpen
          onClose={() => setShowRecordPayment(false)}
          initialCustomerName={nameFromMap(customerNameMap, c, language)}
          existingCustomers={existingCustomers}
          bills={bills}
          palette={palette}
          onSavePayment={(payload) => {
            recordCustomerPayment(
              payload.customerName,
              payload.amount,
              payload.paymentDate,
              payload.mode,
              payload.referenceNote,
              payload.billId,
              normCustName(payload.customerName) === normCustName(c.name) ? c.id : undefined,
            );
            setShowRecordPayment(false);
          }}
        />
      )}
      {/* WhatsApp missing phone prompt (mobile + desktop) */}
      {waPhonePrompt &&
        createPortal(
          <div
            data-esc-close
            className="fixed inset-0 z-[100] bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top,0px)]"
            onClick={() => setWaPhonePrompt(null)}
            role="dialog"
            aria-modal="true"
            aria-label={t("parties.whatsappReminder")}
          >
            <div
              className="w-full sm:max-w-sm max-h-[90dvh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3.5 text-slate-900"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1 rounded-full bg-slate-200 mx-auto sm:hidden" />
              <div className="text-base font-extrabold text-slate-900">
                {t("parties.whatsappReminder")}
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t("parties.phoneLabel")}
                </span>
                <input
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                  type="tel"
                  inputMode="tel"
                  placeholder="98765 43210"
                  value={waPhonePrompt.input}
                  onChange={(e) =>
                    setWaPhonePrompt((prev) =>
                      prev ? { ...prev, input: e.target.value } : null,
                    )
                  }
                  autoFocus
                />
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setWaPhonePrompt(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t("common.cancel") || "Cancel"}
                </button>
                <button
                  type="button"
                  disabled={waPhonePrompt.input.replace(/\D/g, "").length < 10}
                  onClick={() => {
                    const digits = waPhonePrompt.input.replace(/\D/g, "");
                    const dest = digits.length === 10 ? `91${digits}` : digits;
                    const url = `https://wa.me/${dest}?text=${encodeURIComponent(waPhonePrompt.text)}`;
                    openExternalUrl(url);
                    setWaPhonePrompt(null);
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <MessageCircle size={16} /> {t("parties.whatsappReminder")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
