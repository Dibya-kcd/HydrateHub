import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  Building2,
  ChevronRight,
  IndianRupee,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useLedger } from '../../context/LedgerContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import type { CanonicalActionIntent, SupplierPayment } from '../../types';
import { money } from '../../utils/billing';
import { notify } from '../../utils/toast';
import {
  computeSupplierLedger,
  isSupplierPaymentReversal,
  normSupplierName,
  reversedSupplierPaymentIds,
  type GrnPaymentStatus,
  type SupplierLedgerRow,
} from '../../utils/supplierLedger';
import { PaySupplierModal } from '../common/PaySupplierModal';
import { CanonicalReturnBanner } from '../common/CanonicalReturnBanner';
import { BodyPortal, ConfirmModal } from '../ui';

type FilterMode = 'all' | 'due' | 'advance' | 'settled';

const grnStatusClass = (status: GrnPaymentStatus) => {
  switch (status) {
    case 'Paid':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Partial':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Overpaid':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    default:
      return 'bg-rose-50 text-rose-700 border-rose-200';
  }
};

export const SupplierLedgerView: React.FC = () => {
  const isPhone = useIsMobile(1023);
  const {
    grns,
    supplierPayments,
    supplierCreditNotes,
    orgProfile,
    currentRole,
    reverseSupplierPayment,
    deleteSupplierPayment,
    deleteSupplierPaymentsForSupplier,
    setTab,
    pendingCanonicalAction,
    clearPendingCanonicalAction,
    returnFromCanonicalAction,
  } = useLedger();

  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [selectedSupplierKey, setSelectedSupplierKey] = useState<string | null>(null);
  const [payModal, setPayModal] = useState<{
    supplierName?: string;
    grnId?: string;
    amount?: number;
  } | null>(null);
  const [paymentToReverse, setPaymentToReverse] = useState<SupplierPayment | null>(null);
  const [paymentToDelete, setPaymentToDelete] = useState<SupplierPayment | null>(null);
  const [supplierToDeleteAll, setSupplierToDeleteAll] = useState<SupplierLedgerRow | null>(null);
  const [phoneDetailTab, setPhoneDetailTab] = useState<'grns' | 'payments' | 'credits'>('grns');
  const [activeReturnIntent, setActiveReturnIntent] = useState<CanonicalActionIntent | null>(null);

  const ledger = useMemo(
    () =>
      computeSupplierLedger({
        grns,
        supplierPayments,
        supplierCreditNotes,
        openingPosition: orgProfile,
      }),
    [grns, supplierPayments, supplierCreditNotes, orgProfile],
  );

  const reversedIds = useMemo(
    () => reversedSupplierPaymentIds(supplierPayments || []),
    [supplierPayments],
  );

  const filteredSuppliers = useMemo(() => {
    const query = q.trim().toLowerCase();
    return ledger.suppliers.filter((s) => {
      if (filter === 'due' && s.due <= 0.004) return false;
      if (filter === 'advance' && s.advance <= 0.004 && s.advancePool <= 0.004) return false;
      if (filter === 'settled' && (s.due > 0.004 || s.advance > 0.004)) return false;
      if (!query) return true;
      return s.supplierName.toLowerCase().includes(query);
    });
  }, [ledger.suppliers, filter, q]);

  const activeSupplier: SupplierLedgerRow | null = useMemo(() => {
    if (!selectedSupplierKey) return null;
    return ledger.suppliers.find((s) => s.supplierKey === selectedSupplierKey) || null;
  }, [ledger.suppliers, selectedSupplierKey]);

  useEffect(() => {
    if (!pendingCanonicalAction || pendingCanonicalAction.entityType !== 'supplier_payment') return;
    const intent = pendingCanonicalAction;
    clearPendingCanonicalAction();
    if (intent.returnTab) setActiveReturnIntent(intent);
    const matchedPayment = (supplierPayments || []).find(
      (p) => String(p.id) === String(intent.entityId),
    );
    const targetSupplierKey = matchedPayment
      ? normSupplierName(matchedPayment.supplierName)
      : normSupplierName(String(intent.entityId || ''));
    const matchedSupplier = ledger.suppliers.find((s) => s.supplierKey === targetSupplierKey);
    if (matchedSupplier) {
      setSelectedSupplierKey(matchedSupplier.supplierKey);
      setPhoneDetailTab('payments');
    }
  }, [pendingCanonicalAction, supplierPayments, ledger.suppliers, clearPendingCanonicalAction]);

  if (currentRole === 'salesman') {
    return (
      <div className="hh-view max-w-2xl mx-auto py-12 text-center">
        <p className="text-sm font-bold text-slate-700">
          Supplier Payables is restricted to the business owner.
        </p>
      </div>
    );
  }

  const handleReversePayment = (p: SupplierPayment, reason?: string) => {
    const res = reverseSupplierPayment(p.id, reason);
    if (res.ok === false) {
      notify('error' in res ? res.error : 'Could not reverse supplier payment.', 'error');
      return;
    }
    notify(`Reversed ₹${money(Math.abs(p.amount))} payment to ${p.supplierName}`, 'success');
    setPaymentToReverse(null);
  };

  const handleDeletePayment = (p: SupplierPayment, reason?: string) => {
    const res = deleteSupplierPayment(p.id, reason);
    if (res.ok === false) {
      notify('error' in res ? res.error : 'Could not delete supplier payment.', 'error');
      return;
    }
    notify(`Deleted ₹${money(Math.abs(p.amount))} payment record for ${p.supplierName}`, 'success');
    setPaymentToDelete(null);
  };

  const handleDeleteAllForSupplier = (s: SupplierLedgerRow, reason?: string) => {
    const res = deleteSupplierPaymentsForSupplier(s.supplierName, reason);
    if (res.ok === false) {
      notify('error' in res ? res.error : 'Could not delete supplier payments.', 'error');
      return;
    }
    notify(
      `Cleared all ${res.deleted.length} payment record(s) for ${s.supplierName}. GRNs are now unpaid.`,
      'success',
    );
    setSupplierToDeleteAll(null);
  };

  const renderSupplierBalanceBadge = (s: SupplierLedgerRow) => {
    if (s.due > 0.004) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold tabular-nums">
          Due ₹{money(s.due)}
        </span>
      );
    }
    if (s.advance > 0.004) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-xs font-extrabold tabular-nums">
          Advance ₹{money(s.advance)}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
        Settled
      </span>
    );
  };

  const reverseModal = paymentToReverse && (
    <ConfirmModal
      isOpen={true}
      onClose={() => setPaymentToReverse(null)}
      variant="warning"
      title="Reverse Supplier Payment?"
      subtitle={`${paymentToReverse.supplierName} · ₹${money(Math.abs(paymentToReverse.amount))} (${paymentToReverse.mode.toUpperCase()})`}
      message="Reversing adds a negative audit entry and restores the supplier / GRN due and cash/bank balance."
      impactItems={[
        {
          label: 'Original Payment',
          detail: `${paymentToReverse.date} · ${paymentToReverse.mode.toUpperCase()}${paymentToReverse.reference ? ` (${paymentToReverse.reference})` : ''}`,
          qtyChange: `-₹${money(Math.abs(paymentToReverse.amount))}`,
        },
      ]}
      rectificationPrompt="Reason for reversal *"
      rectificationPlaceholder="e.g. Wrong supplier selected, duplicate entry, bounced cheque"
      reasonPresets={['Wrong supplier', 'Duplicate entry', 'Wrong amount', 'Cheque returned']}
      commentMinLength={4}
      confirmButtonLabel="Confirm Reversal"
      confirmIcon={<RotateCcw className="w-3.5 h-3.5" />}
      onConfirm={() => {}}
      onConfirmWithComment={(reason) => handleReversePayment(paymentToReverse, reason)}
    />
  );

  const deletePaymentModal = paymentToDelete && (
    <ConfirmModal
      isOpen={true}
      onClose={() => setPaymentToDelete(null)}
      variant="danger"
      title="Delete Supplier Payment?"
      subtitle={`${paymentToDelete.supplierName} · ₹${money(Math.abs(paymentToDelete.amount))} (${paymentToDelete.mode.toUpperCase()})`}
      message="Permanently removes this payment record (and any linked reversal), restores the GRN due, and removes the Cash/Bank Movement entry."
      impactItems={[
        {
          label: `${paymentToDelete.date} · ${paymentToDelete.mode.toUpperCase()}`,
          detail: paymentToDelete.grnId ? 'GRN-linked payment' : paymentToDelete.isAdvance ? 'Supplier advance' : 'On-account payment',
          qtyChange: `₹${money(Math.abs(paymentToDelete.amount))}`,
        },
      ]}
      rectificationPrompt="Reason for deletion *"
      rectificationPlaceholder="e.g. Mistaken paid GRN, start from scratch, duplicate entry"
      reasonPresets={['Start from scratch', 'Mistaken paid GRN', 'Duplicate entry', 'Wrong amount']}
      commentMinLength={4}
      confirmButtonLabel="Delete Permanently"
      confirmIcon={<Trash2 className="w-3.5 h-3.5" />}
      onConfirm={() => {}}
      onConfirmWithComment={(reason) => handleDeletePayment(paymentToDelete, reason)}
    />
  );

  const deleteAllForSupplierModal = supplierToDeleteAll && (
    <ConfirmModal
      isOpen={true}
      onClose={() => setSupplierToDeleteAll(null)}
      variant="danger"
      title={`Delete All Payments for ${supplierToDeleteAll.supplierName}?`}
      subtitle={`${supplierToDeleteAll.allPaymentsWithReversals.length} payment record(s) · ₹${money(supplierToDeleteAll.paidTotal)} net paid`}
      message="Permanently deletes all payment records and Cash/Bank Movements for this supplier so you can start from scratch. All GRNs will return to Unpaid."
      impactItems={supplierToDeleteAll.allPaymentsWithReversals.slice(0, 8).map((p) => ({
        label: `${p.date} · ${p.mode.toUpperCase()}${p.grnId ? ' (GRN linked)' : ''}`,
        detail: p.note || p.reference || undefined,
        qtyChange: `₹${money(Math.abs(p.amount))}`,
      }))}
      rectificationPrompt="Reason for clearing all payments *"
      rectificationPlaceholder="e.g. Start payment records from scratch"
      reasonPresets={['Start from scratch', 'Re-enter GRN payments cleanly']}
      commentMinLength={4}
      confirmButtonLabel="Delete All & Start Fresh"
      confirmIcon={<Trash2 className="w-3.5 h-3.5" />}
      onConfirm={() => {}}
      onConfirmWithComment={(reason) => handleDeleteAllForSupplier(supplierToDeleteAll, reason)}
    />
  );

  // ────────────────────── PHONE / MOBILE LAYOUT (< 1024px) ──────────────────────
  if (isPhone) {
    return (
      <div id="view-supplier-ledger" className="w-full min-w-0 pb-24">
        <header className="hh-sales-top">
          <div className="hh-sales-top__row">
            <h1 className="hh-sales-top__title">Supplier Ledger</h1>
            <button
              type="button"
              onClick={() => setPayModal({})}
              aria-label="Pay supplier"
              className="hh-sales-top__iconbtn"
            >
              <Plus size={20} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="space-y-3">
          {activeReturnIntent && (
            <CanonicalReturnBanner
              intent={activeReturnIntent}
              onReturn={() => {
                const intent = activeReturnIntent;
                setActiveReturnIntent(null);
                returnFromCanonicalAction(intent);
              }}
              onDismiss={() => setActiveReturnIntent(null)}
            />
          )}
          {/* KPI card */}
          <div className="rt-card space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[12px] font-semibold" style={{ color: 'var(--text-2)' }}>
                  Total Still Due to Suppliers
                </div>
                <div
                  className="mt-0.5 text-[26px] font-black tabular-nums leading-tight"
                  style={{ color: ledger.totalDue > 0 ? 'var(--due)' : 'var(--text)' }}
                >
                  ₹{money(ledger.totalDue)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPayModal({})}
                className="rt-btn shrink-0 px-3.5 py-2 min-h-[40px] text-xs"
              >
                + Pay
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
              <div>
                <div className="text-[11px] text-slate-500">Purchased</div>
                <div className="font-extrabold tabular-nums text-slate-900">
                  ₹{money(ledger.totalPurchased)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Paid</div>
                <div className="font-extrabold tabular-nums text-emerald-700">
                  ₹{money(ledger.totalPaid)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Opening Due</div>
                <div className="font-extrabold tabular-nums text-slate-700">
                  ₹{money(ledger.totalOpeningDue)}
                </div>
              </div>
            </div>
            {ledger.totalCredited > 0.004 && (
              <div className="text-[11.5px] font-bold text-teal-700 pt-1">
                Settled Credit Notes deducted: −₹{money(ledger.totalCredited)}
              </div>
            )}
            {ledger.totalAdvancePool > 0.004 && (
              <div className="text-[11.5px] font-bold text-sky-700 pt-1">
                Advance / Unallocated supplier credit: ₹{money(ledger.totalAdvancePool)}
              </div>
            )}
          </div>

          {/* Search */}
          <div className="rt-search-bar">
            <Search size={16} className="text-slate-400 shrink-0" aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search supplier name"
              aria-label="Search suppliers"
            />
            {q && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQ('')}
                className="p-1 text-slate-400 cursor-pointer shrink-0"
              >
                <X size={15} />
              </button>
            )}
          </div>

          {/* Filter chips */}
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar" role="group" aria-label="Filter suppliers">
            {(
              [
                { id: 'all', label: `All (${ledger.suppliers.length})` },
                { id: 'due', label: 'With Due' },
                { id: 'advance', label: 'Advance' },
                { id: 'settled', label: 'Settled' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className="rt-chip shrink-0"
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Supplier rows */}
          {filteredSuppliers.length === 0 ? (
            <div className="rt-card text-center py-8 px-4 space-y-2">
              <div className="text-[15px] font-extrabold text-slate-900">No suppliers found</div>
              <p className="text-xs text-slate-500">
                Record a GRN purchase, add supplier opening dues in Settings, or record a supplier payment.
              </p>
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="rt-btn-outline rt-btn-outline--primary"
              >
                Opening Dues in Settings
              </button>
            </div>
          ) : (
            <div className="hh-set-list hh-tgrid-2">
              {filteredSuppliers.map((s) => (
                <button
                  key={s.supplierKey}
                  type="button"
                  onClick={() => {
                    setSelectedSupplierKey(s.supplierKey);
                    setPhoneDetailTab('grns');
                  }}
                  className="hh-set-row"
                >
                  <span className={`rt-ico ${s.due > 0 ? 'rt-ico--due' : ''}`}>
                    <Building2 size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-bold text-slate-900 truncate uppercase">
                      {s.supplierName}
                    </div>
                    <div className="text-[12px] text-slate-500 truncate mt-0.5">
                      {s.grns.length} GRN{s.grns.length === 1 ? '' : 's'} · Paid ₹{money(s.paidTotal)}
                      {s.creditedTotal > 0.004 ? ` · CN ₹${money(s.creditedTotal)}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0 flex items-center gap-1.5">
                    <div>
                      <div
                        className={`text-[14px] font-extrabold tabular-nums ${
                          s.due > 0 ? 'text-rose-700' : s.advance > 0 ? 'text-sky-700' : 'text-emerald-700'
                        }`}
                      >
                        {s.due > 0 ? `₹${money(s.due)}` : s.advance > 0 ? `+₹${money(s.advance)}` : '₹0'}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-400">
                        {s.due > 0 ? 'Due' : s.advance > 0 ? 'Advance' : 'Settled'}
                      </div>
                    </div>
                    <ChevronRight size={16} className="text-slate-400" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Phone Supplier Detail Bottom Sheet */}
        {activeSupplier && (
          <BodyPortal>
          <div
            className="rt-bsheet-scrim"
            role="dialog"
            aria-modal="true"
            aria-label={`${activeSupplier.supplierName} details`}
            onClick={() => setSelectedSupplierKey(null)}
          >
            <div
              className="rt-bsheet rt-bsheet--white space-y-3 max-h-[90dvh] overflow-y-auto overscroll-contain"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="hh-grab" />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-[17px] font-black text-slate-900 uppercase break-words">
                    {activeSupplier.supplierName}
                  </h2>
                  <div className="mt-1">{renderSupplierBalanceBadge(activeSupplier)}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSupplierKey(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
                  aria-label="Close detail"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="rt-card rt-card--divided text-xs">
                <div className="rt-ln">
                  <span className="text-slate-500">Opening Due</span>
                  <span className="font-bold tabular-nums">₹{money(activeSupplier.openingDue)}</span>
                </div>
                <div className="rt-ln">
                  <span className="text-slate-500">Purchases (since opening)</span>
                  <span className="font-bold tabular-nums">₹{money(activeSupplier.purchasedTotal)}</span>
                </div>
                <div className="rt-ln">
                  <span className="text-slate-500">Total Paid</span>
                  <span className="font-bold tabular-nums text-emerald-700">₹{money(activeSupplier.paidTotal)}</span>
                </div>
                {activeSupplier.creditedTotal > 0.004 && (
                  <div className="rt-ln">
                    <span className="text-slate-500">Credits (CN)</span>
                    <span className="font-bold tabular-nums text-teal-700">−₹{money(activeSupplier.creditedTotal)}</span>
                  </div>
                )}
                <div className="rt-ln">
                  <span className="text-slate-500">Advance Credit</span>
                  <span className="font-bold tabular-nums text-sky-700">₹{money(activeSupplier.advancePool)}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  setPayModal({
                    supplierName: activeSupplier.supplierName,
                    amount: activeSupplier.due > 0 ? activeSupplier.due : undefined,
                  })
                }
                className="rt-btn w-full"
              >
                <IndianRupee size={15} /> Record Payment to {activeSupplier.supplierName}
              </button>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  className="hh-set-seg2__btn flex-1 min-w-max !px-2.5 !py-2 !text-[12px] whitespace-nowrap"
                  aria-pressed={phoneDetailTab === 'grns'}
                  onClick={() => setPhoneDetailTab('grns')}
                >
                  GRNs ({activeSupplier.grns.length})
                </button>
                <button
                  type="button"
                  className="hh-set-seg2__btn flex-1 min-w-max !px-2.5 !py-2 !text-[12px] whitespace-nowrap"
                  aria-pressed={phoneDetailTab === 'payments'}
                  onClick={() => setPhoneDetailTab('payments')}
                >
                  Payments ({activeSupplier.allPaymentsWithReversals.length})
                </button>
                {activeSupplier.settledCreditNotes.length > 0 && (
                  <button
                    type="button"
                    className="hh-set-seg2__btn flex-1 min-w-max !px-2.5 !py-2 !text-[12px] whitespace-nowrap"
                    aria-pressed={phoneDetailTab === 'credits'}
                    onClick={() => setPhoneDetailTab('credits')}
                  >
                    CN ({activeSupplier.settledCreditNotes.length})
                  </button>
                )}
              </div>

              {phoneDetailTab === 'grns' ? (
                <div className="space-y-2">
                  {activeSupplier.grns.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3 text-center">No GRNs for this supplier.</p>
                  ) : (
                    activeSupplier.grns.map((row) => (
                      <div key={row.grn.id} className="rounded-xl border border-slate-200 p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">
                            {row.grn.grnNumber || row.grn.id} · Inv {row.grn.invoiceNo || '—'}
                          </span>
                          {row.isPreOpening ? (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold text-[11px]">
                              Pre-opening
                            </span>
                          ) : (
                            <span className={`px-2 py-0.5 rounded-full border font-bold text-[11px] ${grnStatusClass(row.status)}`}>
                              {row.status}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between text-slate-600 gap-2 flex-wrap">
                          <span>{row.grnDate}</span>
                          <span className="tabular-nums font-bold text-slate-900">
                            Total ₹{money(row.grandTotal)} · Paid ₹{money(row.paid)}
                            {row.credited > 0.004 ? ` · CN −₹${money(row.credited)}` : ''}
                          </span>
                        </div>
                        {row.linkedCreditNotes.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {row.linkedCreditNotes.map((cn) => (
                              <span
                                key={cn.id}
                                className="inline-flex items-center px-2 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[10.5px] font-bold tabular-nums"
                              >
                                CN {cn.creditNoteNumber || 'Settled'} · −₹{money(cn.actualAmount)}
                              </span>
                            ))}
                          </div>
                        )}
                        {!row.isPreOpening && row.due > 0.004 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPayModal({
                                supplierName: activeSupplier.supplierName,
                                grnId: row.grn.id,
                                amount: row.due,
                              })
                            }
                            className="w-full min-h-[36px] rounded-lg bg-emerald-600 text-white font-bold text-xs cursor-pointer"
                          >
                            Pay GRN Due (₹{money(row.due)})
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              ) : phoneDetailTab === 'credits' ? (
                <div className="space-y-2">
                  {activeSupplier.settledCreditNotes.map((cn) => {
                    const linkedGrn = cn.grnId ? ledger.grnById.get(String(cn.grnId)) : undefined;
                    return (
                      <div key={cn.id} className="rounded-xl border border-teal-200 bg-teal-50/40 p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">
                            CN {cn.creditNoteNumber || 'Settled'}
                          </span>
                          <span className="font-black tabular-nums text-teal-700">
                            −₹{money(cn.actualAmount)}
                          </span>
                        </div>
                        <div className="text-slate-600">
                          {cn.creditNoteDate || String(cn.updatedAt || cn.createdAt || '').slice(0, 10)}
                          {linkedGrn
                            ? ` · Applied to ${linkedGrn.grn.grnNumber || linkedGrn.grn.id}${linkedGrn.grn.invoiceNo ? ` (Inv ${linkedGrn.grn.invoiceNo})` : ''}`
                            : ' · On Account (unlinked to GRN)'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  {activeSupplier.allPaymentsWithReversals.length > 0 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setSupplierToDeleteAll(activeSupplier)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-bold text-[11px] cursor-pointer"
                      >
                        <Trash2 size={12} />
                        Delete All Payments
                      </button>
                    </div>
                  )}
                  {activeSupplier.allPaymentsWithReversals.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3 text-center">No payments recorded yet.</p>
                  ) : (
                    activeSupplier.allPaymentsWithReversals.map((p) => {
                      const isRevRow = isSupplierPaymentReversal(p);
                      const isReversedOrig = !isRevRow && reversedIds.has(String(p.id));
                      return (
                        <div
                          key={p.id}
                          className={`rounded-xl border p-3 text-xs space-y-1 ${
                            isRevRow || isReversedOrig
                              ? 'bg-slate-50 border-slate-200 opacity-80'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">
                              {p.date} · {p.mode.toUpperCase()}
                              {p.isAdvance ? ' · Advance' : p.grnId ? ' · GRN linked' : ''}
                            </span>
                            <span
                              className={`font-black tabular-nums ${
                                p.amount < 0 ? 'text-rose-700' : 'text-emerald-700'
                              }`}
                            >
                              {p.amount < 0 ? `-₹${money(Math.abs(p.amount))}` : `₹${money(p.amount)}`}
                            </span>
                          </div>
                          {(p.reference || p.note) && (
                            <p className="text-slate-500 break-words">
                              {[p.reference, p.note].filter(Boolean).join(' · ')}
                            </p>
                          )}
                          <div className="flex items-center justify-between gap-2 pt-1">
                            {isRevRow ? (
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-bold text-[11px]">
                                Reversal Entry
                              </span>
                            ) : isReversedOrig ? (
                              <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold text-[11px]">
                                Reversed
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                By {p.recordedBy || 'Admin'}
                              </span>
                            )}
                            <div className="flex items-center gap-1.5">
                              {!isRevRow && !isReversedOrig && (
                                <button
                                  type="button"
                                  onClick={() => setPaymentToReverse(p)}
                                  className="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 font-bold text-[11px] cursor-pointer"
                                >
                                  Reverse
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setPaymentToDelete(p)}
                                className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-bold text-[11px] cursor-pointer inline-flex items-center gap-1"
                              >
                                <Trash2 size={11} />
                                Delete
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
          </BodyPortal>
        )}

        <PaySupplierModal
          isOpen={Boolean(payModal)}
          onClose={() => setPayModal(null)}
          initialSupplierName={payModal?.supplierName}
          initialGrnId={payModal?.grnId}
          initialAmount={payModal?.amount}
        />
        {reverseModal}
        {deletePaymentModal}
        {deleteAllForSupplierModal}
      </div>
    );
  }

  // ────────────────────── TABLET / DESKTOP LAYOUT (1024px+) ──────────────────────
  return (
    <div className="w-full min-w-0 text-slate-900 pb-24">
      <div className="hh-view w-full min-w-0 max-w-6xl mx-auto space-y-5">
        {activeReturnIntent && (
          <CanonicalReturnBanner
            intent={activeReturnIntent}
            onReturn={() => {
              const intent = activeReturnIntent;
              setActiveReturnIntent(null);
              returnFromCanonicalAction(intent);
            }}
            onDismiss={() => setActiveReturnIntent(null)}
          />
        )}
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 flex items-center gap-2">
              <Building2 className="w-6 h-6 text-[var(--primary)] shrink-0" />
              <span>Supplier Ledger &amp; Payables</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              {ledger.openingDate
                ? `Opening position active from ${ledger.openingDate} · GRNs before this date are covered by opening dues.`
                : 'Live payables across all GRN purchases and supplier payments.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('settings')}
              className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Opening Dues
            </button>
            <button
              type="button"
              onClick={() => setPayModal({})}
              className="min-h-[42px] px-4 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm hover:bg-slate-800 cursor-pointer"
            >
              <Plus size={16} />
              Pay Supplier
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div data-card-tone="neutral" className="rounded-2xl border p-4 shadow-xs">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Opening Dues</div>
            <div className="mt-1 text-xl font-black tabular-nums text-slate-900">
              ₹{money(ledger.totalOpeningDue)}
            </div>
          </div>
          <div data-card-tone="sales" className="rounded-2xl border p-4 shadow-xs">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Total Purchased</div>
            <div className="mt-1 text-xl font-black tabular-nums text-slate-900">
              ₹{money(ledger.totalPurchased)}
            </div>
          </div>
          <div data-card-tone="received" className="rounded-2xl border p-4 shadow-xs">
            <div className="text-xs font-bold uppercase tracking-wide text-emerald-800">Paid to Suppliers</div>
            <div className="mt-1 text-xl font-black tabular-nums text-emerald-800">
              ₹{money(ledger.totalPaid)}
            </div>
            {ledger.totalCredited > 0.004 && (
              <div className="text-[11px] font-bold text-teal-700 mt-0.5 tabular-nums">
                + CN Credits: ₹{money(ledger.totalCredited)}
              </div>
            )}
          </div>
          <div data-card-tone="due" className="rounded-2xl border p-4 shadow-xs">
            <div className="text-xs font-bold uppercase tracking-wide text-rose-800">Still Due</div>
            <div className="mt-1 text-xl font-black tabular-nums text-rose-700">
              ₹{money(ledger.totalDue)}
            </div>
          </div>
          <div data-card-tone="profit" className="rounded-2xl border p-4 shadow-xs col-span-2 lg:col-span-1">
            <div className="text-xs font-bold uppercase tracking-wide text-sky-800">Advance Credits</div>
            <div className="mt-1 text-xl font-black tabular-nums text-sky-800">
              ₹{money(ledger.totalAdvancePool)}
            </div>
          </div>
        </div>

        {/* Search + Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search supplier by name..."
              className="w-full min-h-[44px] pl-10 pr-9 rounded-xl border border-slate-200 bg-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
            {q && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQ('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5" role="group" aria-label="Filter suppliers">
            {(
              [
                { id: 'all', label: `All (${ledger.suppliers.length})` },
                { id: 'due', label: 'With Due' },
                { id: 'advance', label: 'Advance' },
                { id: 'settled', label: 'Settled' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`px-3.5 py-2 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                  filter === f.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Master-Detail Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className={activeSupplier ? 'lg:col-span-5 space-y-2.5' : 'lg:col-span-12 space-y-2.5'}>
            {filteredSuppliers.length === 0 ? (
              <div data-card-tone="neutral" className="rounded-3xl border border-dashed p-10 text-center">
                <p className="text-sm font-bold text-slate-800">No suppliers match the current filter</p>
                <p className="text-xs text-slate-500 mt-1">
                  Record an inward purchase (GRN) or set supplier opening dues in Settings.
                </p>
              </div>
            ) : (
              filteredSuppliers.map((s) => {
                const isSelected = activeSupplier?.supplierKey === s.supplierKey;
                return (
                  <div
                    key={s.supplierKey}
                    data-card-tone={s.due > 0 ? 'due' : s.advance > 0 ? 'sales' : 'neutral'}
                    className={`rounded-2xl border p-4 shadow-xs transition-all flex items-center justify-between gap-3 ${
                      isSelected ? 'ring-2 ring-[var(--primary)]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSupplierKey(s.supplierKey)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-900 uppercase break-words">
                          {s.supplierName}
                        </span>
                        {renderSupplierBalanceBadge(s)}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <div>
                          <span className="text-slate-400">Open:</span>{' '}
                          <span className="font-semibold tabular-nums">₹{money(s.openingDue)}</span>
                        </div>
                        <div>
                          <span className="text-slate-400">Purchased:</span>{' '}
                          <span className="font-semibold tabular-nums">₹{money(s.purchasedTotal)}</span>
                        </div>
                        <div>
                          <span className="text-slate-400">Paid:</span>{' '}
                          <span className="font-semibold text-emerald-700 tabular-nums">₹{money(s.paidTotal)}</span>
                        </div>
                        {s.creditedTotal > 0.004 && (
                          <div>
                            <span className="text-slate-400">CN:</span>{' '}
                            <span className="font-semibold text-teal-700 tabular-nums">−₹{money(s.creditedTotal)}</span>
                          </div>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPayModal({
                            supplierName: s.supplierName,
                            amount: s.due > 0 ? s.due : undefined,
                          })
                        }
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Pay
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedSupplierKey(isSelected ? null : s.supplierKey)}
                        className="p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                        aria-label={`Inspect ${s.supplierName}`}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {activeSupplier && (
            <div className="lg:col-span-7 rounded-3xl border border-slate-200 bg-white shadow-sm p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-lg font-black text-slate-900 uppercase">
                    {activeSupplier.supplierName}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {renderSupplierBalanceBadge(activeSupplier)}
                    {activeSupplier.advancePool > 0.004 && (
                      <span className="text-xs font-bold text-sky-700">
                        Advance pool: ₹{money(activeSupplier.advancePool)}
                        {activeSupplier.overpaidExcess > 0.004
                          ? ` (incl. ₹${money(activeSupplier.overpaidExcess)} overpaid GRN excess)`
                          : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPayModal({
                        supplierName: activeSupplier.supplierName,
                        amount: activeSupplier.due > 0 ? activeSupplier.due : undefined,
                      })
                    }
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowDownLeft size={14} />
                    Pay Supplier
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedSupplierKey(null)}
                    className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
                    aria-label="Close supplier panel"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Breakdown formula strip */}
              <div className={`grid grid-cols-2 ${activeSupplier.creditedTotal > 0.004 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-2.5 text-xs bg-slate-50 rounded-2xl p-3 border border-slate-200/80`}>
                <div>
                  <div className="text-slate-500">Opening Due</div>
                  <div className="font-black text-sm tabular-nums">₹{money(activeSupplier.openingDue)}</div>
                </div>
                <div>
                  <div className="text-slate-500">+ Purchases</div>
                  <div className="font-black text-sm tabular-nums">₹{money(activeSupplier.purchasedTotal)}</div>
                </div>
                <div>
                  <div className="text-slate-500">− Paid</div>
                  <div className="font-black text-sm tabular-nums text-emerald-700">₹{money(activeSupplier.paidTotal)}</div>
                </div>
                {activeSupplier.creditedTotal > 0.004 && (
                  <div>
                    <div className="text-slate-500">− Credits (CN)</div>
                    <div className="font-black text-sm tabular-nums text-teal-700">₹{money(activeSupplier.creditedTotal)}</div>
                  </div>
                )}
                <div>
                  <div className="text-slate-500">= Net Balance</div>
                  <div
                    className={`font-black text-sm tabular-nums ${
                      activeSupplier.due > 0
                        ? 'text-rose-700'
                        : activeSupplier.advance > 0
                          ? 'text-sky-700'
                          : 'text-emerald-700'
                    }`}
                  >
                    {activeSupplier.due > 0
                      ? `₹${money(activeSupplier.due)} Due`
                      : activeSupplier.advance > 0
                        ? `₹${money(activeSupplier.advance)} Adv`
                        : '₹0'}
                  </div>
                </div>
              </div>

              {/* GRNs table */}
              <div className="space-y-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                  GRN Purchases ({activeSupplier.grns.length})
                </h3>
                {activeSupplier.grns.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">No GRNs recorded for this supplier.</p>
                ) : (
                  <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                    {activeSupplier.grns.map((row) => (
                      <div key={row.grn.id} className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">
                              {row.grn.grnNumber || row.grn.id}
                            </span>
                            {row.grn.invoiceNo && (
                              <span className="text-slate-500">Inv {row.grn.invoiceNo}</span>
                            )}
                            {row.isPreOpening ? (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold text-[11px]">
                                Pre-opening
                              </span>
                            ) : (
                              <span className={`px-2 py-0.5 rounded-full border font-bold text-[11px] ${grnStatusClass(row.status)}`}>
                                {row.status}
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 mt-0.5">
                            {row.grnDate} · Total ₹{money(row.grandTotal)} · Paid ₹{money(row.paid)}
                            {row.credited > 0.004 ? ` · CN −₹${money(row.credited)}` : ''}
                            {row.overpaid > 0.004 ? ` · Overpaid +₹${money(row.overpaid)}` : ''}
                          </div>
                          {row.linkedCreditNotes.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {row.linkedCreditNotes.map((cn) => (
                                <span
                                  key={cn.id}
                                  className="inline-flex items-center px-2 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[11px] font-bold tabular-nums"
                                >
                                  CN {cn.creditNoteNumber || 'Settled'} · −₹{money(cn.actualAmount)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {!row.isPreOpening && row.due > 0.004 && (
                            <button
                              type="button"
                              onClick={() =>
                                setPayModal({
                                  supplierName: activeSupplier.supplierName,
                                  grnId: row.grn.id,
                                  amount: row.due,
                                })
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                            >
                              Pay ₹{money(row.due)}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Settled Credit Notes linked to this supplier */}
              {activeSupplier.settledCreditNotes.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-teal-800">
                    Settled Credit Notes ({activeSupplier.settledCreditNotes.length})
                  </h3>
                  <div className="rounded-2xl border border-teal-200/80 bg-teal-50/30 divide-y divide-teal-100 overflow-hidden">
                    {activeSupplier.settledCreditNotes.map((cn) => {
                      const linkedGrn = cn.grnId ? ledger.grnById.get(String(cn.grnId)) : undefined;
                      return (
                        <div key={cn.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900">
                              CN {cn.creditNoteNumber || 'Settled'}
                            </div>
                            <div className="text-slate-600 mt-0.5">
                              {cn.creditNoteDate || String(cn.updatedAt || cn.createdAt || '').slice(0, 10)}
                              {linkedGrn
                                ? ` · Applied to ${linkedGrn.grn.grnNumber || linkedGrn.grn.id}${linkedGrn.grn.invoiceNo ? ` (Inv ${linkedGrn.grn.invoiceNo})` : ''}`
                                : ' · On Account (not linked to a specific GRN)'}
                            </div>
                          </div>
                          <span className="text-sm font-black tabular-nums text-teal-700 shrink-0">
                            −₹{money(cn.actualAmount)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Payment History */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                    Supplier Payment History ({activeSupplier.allPaymentsWithReversals.length})
                  </h3>
                  {activeSupplier.allPaymentsWithReversals.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSupplierToDeleteAll(activeSupplier)}
                      className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      title="Delete all payments for this supplier and start from scratch"
                    >
                      <Trash2 size={12} />
                      Delete All Payments
                    </button>
                  )}
                </div>
                {activeSupplier.allPaymentsWithReversals.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">No supplier payments recorded yet.</p>
                ) : (
                  <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                    {activeSupplier.allPaymentsWithReversals.map((p) => {
                      const isRevRow = isSupplierPaymentReversal(p);
                      const isReversedOrig = !isRevRow && reversedIds.has(String(p.id));
                      return (
                        <div
                          key={p.id}
                          className={`p-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                            isRevRow || isReversedOrig ? 'bg-slate-50/90 opacity-75' : 'bg-white'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-slate-900">
                                {p.date} · {p.mode.toUpperCase()}
                              </span>
                              {p.isAdvance && (
                                <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 font-bold text-[11px]">
                                  Advance
                                </span>
                              )}
                              {isRevRow && (
                                <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[11px]">
                                  Reversal
                                </span>
                              )}
                              {isReversedOrig && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold text-[11px]">
                                  Reversed
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500 mt-0.5 break-words">
                              {[p.reference && `Ref: ${p.reference}`, p.note, p.recordedBy && `By ${p.recordedBy}`]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-sm font-black tabular-nums ${
                                p.amount < 0 ? 'text-rose-700' : 'text-emerald-700'
                              }`}
                            >
                              {p.amount < 0 ? `-₹${money(Math.abs(p.amount))}` : `₹${money(p.amount)}`}
                            </span>
                            {!isRevRow && !isReversedOrig && (
                              <button
                                type="button"
                                onClick={() => setPaymentToReverse(p)}
                                className="px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold cursor-pointer inline-flex items-center gap-1"
                                title="Reverse this payment"
                              >
                                <RotateCcw size={12} />
                                Reverse
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPaymentToDelete(p)}
                              className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer inline-flex items-center gap-1"
                              title="Delete this payment record permanently"
                            >
                              <Trash2 size={12} />
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <PaySupplierModal
        isOpen={Boolean(payModal)}
        onClose={() => setPayModal(null)}
        initialSupplierName={payModal?.supplierName}
        initialGrnId={payModal?.grnId}
        initialAmount={payModal?.amount}
      />
      {reverseModal}
      {deletePaymentModal}
      {deleteAllForSupplierModal}
    </div>
  );
};

export default SupplierLedgerView;
