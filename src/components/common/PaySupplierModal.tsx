import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  IndianRupee,
  Receipt,
  X,
} from 'lucide-react';
import { useLedger } from '../../context/LedgerContext';
import type { SupplierPaymentMode } from '../../types';
import { money } from '../../utils/billing';
import { todayISO, toLocalISODate } from '../../utils/dateLocal';
import { notify } from '../../utils/toast';
import {
  computeSupplierLedger,
  normSupplierName,
  previewSupplierPaymentAllocation,
  round2,
} from '../../utils/supplierLedger';
import { useKnownSuppliers } from '../inward/useKnownSuppliers';
import { NumberPad } from '../ui/HomeKit';
import { BodyPortal } from '../ui/BodyPortal';

export interface PaySupplierModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSupplierName?: string;
  initialGrnId?: string;
  initialAmount?: number;
  initialDate?: string;
  initialMode?: SupplierPaymentMode;
}

const MODES: { id: SupplierPaymentMode; label: string }[] = [
  { id: 'cash', label: 'Cash' },
  { id: 'upi', label: 'UPI / QR' },
  { id: 'bank', label: 'Bank / NEFT' },
  { id: 'cheque', label: 'Cheque' },
  { id: 'other', label: 'Other' },
];

type AllocationMode = 'oldest' | 'specific' | 'advance';

export const PaySupplierModal: React.FC<PaySupplierModalProps> = ({
  isOpen,
  onClose,
  initialSupplierName = '',
  initialGrnId,
  initialAmount,
  initialDate,
  initialMode = 'bank',
}) => {
  const {
    grns,
    supplierPayments,
    supplierCreditNotes,
    orgProfile,
    palette,
    recordSupplierPayment,
  } = useLedger();

  const knownSuppliers = useKnownSuppliers(grns);
  const todayStr = todayISO();
  const yesterdayStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return toLocalISODate(d);
  }, []);

  const [supplierName, setSupplierName] = useState(initialSupplierName);
  const [allocMode, setAllocMode] = useState<AllocationMode>(
    initialGrnId ? 'specific' : 'oldest',
  );
  const [targetGrnId, setTargetGrnId] = useState<string>(initialGrnId || '');
  const [keepExcessAsAdvance, setKeepExcessAsAdvance] = useState<boolean>(false);
  const [amount, setAmount] = useState<string>(
    initialAmount !== undefined && initialAmount > 0 ? String(round2(initialAmount)) : '',
  );
  const [date, setDate] = useState<string>(initialDate || todayStr);
  const [mode, setMode] = useState<SupplierPaymentMode>(initialMode);
  const [reference, setReference] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [showPad, setShowPad] = useState<boolean>(false);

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

  const supplierOptions = useMemo(() => {
    const map = new Map<string, { name: string; due: number; advance: number }>();
    for (const row of ledger.suppliers) {
      map.set(row.supplierKey, {
        name: row.supplierName,
        due: row.due,
        advance: row.advance,
      });
    }
    for (const ks of knownSuppliers) {
      const k = normSupplierName(ks.name);
      if (k && !map.has(k)) {
        map.set(k, { name: ks.name, due: 0, advance: 0 });
      }
    }
    for (const rawName of Object.keys(orgProfile?.supplierOpeningDues || {})) {
      const k = normSupplierName(rawName);
      if (k && !map.has(k)) {
        map.set(k, {
          name: rawName.trim(),
          due: round2(Number(orgProfile?.supplierOpeningDues?.[rawName]) || 0),
          advance: 0,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (b.due !== a.due) return b.due - a.due;
      return a.name.localeCompare(b.name);
    });
  }, [ledger.suppliers, knownSuppliers, orgProfile?.supplierOpeningDues]);

  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;

  const initKey = [
    isOpen ? 1 : 0,
    initialSupplierName,
    initialGrnId ?? '',
    initialAmount ?? '',
    initialDate ?? '',
    initialMode,
  ].join('|');
  const lastInitKeyRef = useRef<string>('');

  useEffect(() => {
    if (lastInitKeyRef.current === initKey) return;
    lastInitKeyRef.current = initKey;
    setSupplierName(initialSupplierName);
    setAllocMode(initialGrnId ? 'specific' : 'oldest');
    setTargetGrnId(initialGrnId || '');
    setKeepExcessAsAdvance(false);
    setDate(initialDate || todayStr);
    setMode(initialMode);
    setReference('');
    setNote('');
    setError(null);
    setShowPad(false);

    if (initialAmount !== undefined && initialAmount > 0) {
      setAmount(String(round2(initialAmount)));
    } else if (initialGrnId) {
      const grnRow = ledgerRef.current.grnById.get(String(initialGrnId));
      setAmount(grnRow && grnRow.due > 0 ? String(grnRow.due) : '');
    } else if (initialSupplierName) {
      const key = normSupplierName(initialSupplierName);
      const sup = ledgerRef.current.suppliers.find((s) => s.supplierKey === key);
      setAmount(sup && sup.due > 0 ? String(sup.due) : '');
    } else {
      setAmount('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initKey]);

  const selectedSupplier = useMemo(() => {
    const key = normSupplierName(supplierName);
    if (!key) return undefined;
    return ledger.suppliers.find((s) => s.supplierKey === key);
  }, [ledger.suppliers, supplierName]);

  const unpaidGrns = useMemo(
    () =>
      (selectedSupplier?.grns || [])
        .filter((r) => !r.isPreOpening && r.due > 0.004)
        .slice()
        .sort((a, b) => a.grnDate.localeCompare(b.grnDate)),
    [selectedSupplier],
  );

  const selectedGrnRow = useMemo(
    () => unpaidGrns.find((r) => String(r.grn.id) === String(targetGrnId)),
    [unpaidGrns, targetGrnId],
  );

  const numericAmount = round2(Math.max(0, Number(String(amount).replace(/,/g, '')) || 0));

  const preview = useMemo(() => {
    if (!supplierName.trim() || numericAmount <= 0) {
      return { allocations: [], advance: 0 };
    }
    return previewSupplierPaymentAllocation({
      supplierName: supplierName.trim(),
      amount: numericAmount,
      grns: grns || [],
      supplierPayments: supplierPayments || [],
      supplierCreditNotes: supplierCreditNotes || [],
      openingPosition: orgProfile,
      targetGrnId: allocMode === 'specific' && targetGrnId ? targetGrnId : undefined,
      asAdvanceOnly: allocMode === 'advance',
      allocateOnlyToTarget: allocMode === 'specific' && keepExcessAsAdvance,
    });
  }, [
    supplierName,
    numericAmount,
    grns,
    supplierPayments,
    supplierCreditNotes,
    orgProfile,
    allocMode,
    targetGrnId,
    keepExcessAsAdvance,
  ]);

  if (!isOpen) return null;

  const handleSupplierChange = (val: string) => {
    setSupplierName(val);
    setTargetGrnId('');
    setError(null);
    const key = normSupplierName(val);
    const matched = ledger.suppliers.find((s) => s.supplierKey === key);
    if (matched && matched.due > 0 && !amount) {
      setAmount(String(matched.due));
    }
  };

  const handlePadKey = (key: string) => {
    setAmount((prev) => {
      const cur = String(prev ?? '');
      if (key === 'back') return cur.slice(0, -1);
      if (key === '.') return cur.includes('.') ? cur : cur === '' ? '0.' : `${cur}.`;
      if (/^\d+\.\d{2}$/.test(cur)) return cur;
      return cur === '0' ? key : cur + key;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanName = supplierName.trim();
    if (!cleanName) {
      setError('Please enter or select a supplier name.');
      return;
    }
    if (!(numericAmount > 0)) {
      setError('Please enter a valid payment amount greater than 0.');
      return;
    }
    if (!date.trim()) {
      setError('Please select the payment date.');
      return;
    }
    if (allocMode === 'specific' && !targetGrnId) {
      setError('Please pick a GRN or switch to Auto (Oldest First) / Advance.');
      return;
    }

    const res = recordSupplierPayment({
      supplierName: cleanName,
      amount: numericAmount,
      date: date.slice(0, 10),
      mode,
      targetGrnId: allocMode === 'specific' ? targetGrnId : undefined,
      asAdvanceOnly: allocMode === 'advance',
      allocateOnlyToTarget: allocMode === 'specific' && keepExcessAsAdvance,
      reference: reference.trim() || undefined,
      note: note.trim() || undefined,
    });

    if (res.ok === false) {
      setError('error' in res ? res.error : 'Could not save supplier payment.');
      return;
    }

    notify(
      `Recorded ₹${money(numericAmount)} payment to ${cleanName}`,
      'success',
    );
    onClose();
  };

  return (
    <BodyPortal>
    <div
      className="fixed inset-0 z-[75] flex items-start sm:items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-supplier-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg lg:max-w-4xl rounded-2xl shadow-2xl border-2 overflow-hidden bg-white my-auto"
        style={{ borderColor: palette.line }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-4 flex items-center justify-between border-b text-white"
          style={{ backgroundColor: palette.navy }}
        >
          <div className="flex items-center gap-2.5">
            <Building2 size={20} className="text-amber-300 shrink-0" />
            <div>
              <h2
                id="pay-supplier-modal-title"
                className="font-bold text-base sm:text-lg text-white leading-tight"
              >
                Record Supplier Payment
              </h2>
              <p className="hidden sm:block text-xs text-blue-200">
                Allocate oldest-first, settle a specific GRN, or record supplier advance
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-4 sm:p-5 grid gap-4 lg:grid-cols-2 lg:gap-x-8 lg:items-start"
        >
          {error && (
            <div className="lg:col-span-2 p-3 rounded-xl text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200">
              {error}
            </div>
          )}

          {/* Left column: Supplier + Allocation */}
          <div className="space-y-4 min-w-0">
            <div className="space-y-1.5">
              <label
                htmlFor="pay-supplier-name"
                className="block text-xs font-bold text-slate-700"
              >
                Supplier / Company *
              </label>
              <div className="relative">
                <Building2
                  size={16}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  id="pay-supplier-name"
                  type="text"
                  list="pay-supplier-options"
                  placeholder="Type or select supplier name..."
                  value={supplierName}
                  onChange={(e) => handleSupplierChange(e.target.value)}
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-xs sm:text-sm font-semibold border-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  style={{ borderColor: palette.line }}
                  required
                />
                <datalist id="pay-supplier-options">
                  {supplierOptions.map((opt) => (
                    <option key={opt.name} value={opt.name}>
                      {opt.due > 0
                        ? `Due: ₹${money(opt.due)}`
                        : opt.advance > 0
                          ? `Advance: ₹${money(opt.advance)}`
                          : 'Settled'}
                    </option>
                  ))}
                </datalist>
              </div>
            </div>

            {selectedSupplier && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 uppercase">
                    {selectedSupplier.supplierName}
                  </span>
                  <span
                    className={`font-black ${
                      selectedSupplier.due > 0
                        ? 'text-rose-700'
                        : selectedSupplier.advance > 0
                          ? 'text-sky-700'
                          : 'text-emerald-700'
                    }`}
                  >
                    {selectedSupplier.due > 0
                      ? `₹${money(selectedSupplier.due)} Due`
                      : selectedSupplier.advance > 0
                        ? `₹${money(selectedSupplier.advance)} Advance`
                        : 'Settled'}
                  </span>
                </div>
                <div className={`grid grid-cols-2 ${selectedSupplier.creditedTotal > 0.004 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-2 pt-1 border-t border-slate-200/80 text-[11px]`}>
                  <div>
                    <span className="text-slate-500 block">Opening Due</span>
                    <span className="font-bold tabular-nums text-slate-800">
                      ₹{money(selectedSupplier.openingDue)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Purchases</span>
                    <span className="font-bold tabular-nums text-slate-800">
                      ₹{money(selectedSupplier.purchasedTotal)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Paid</span>
                    <span className="font-bold tabular-nums text-emerald-700">
                      ₹{money(selectedSupplier.paidTotal)}
                    </span>
                  </div>
                  {selectedSupplier.creditedTotal > 0.004 && (
                    <div>
                      <span className="text-slate-500 block">Credits (CN)</span>
                      <span className="font-bold tabular-nums text-teal-700">
                        −₹{money(selectedSupplier.creditedTotal)}
                      </span>
                    </div>
                  )}
                  <div>
                    <span className="text-slate-500 block">Advance Credit</span>
                    <span className="font-bold tabular-nums text-sky-700">
                      ₹{money(selectedSupplier.advancePool)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Allocation mode */}
            <div className="space-y-2">
              <span className="block text-xs font-bold text-slate-700">
                Payment Allocation
              </span>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Allocation mode">
                {(
                  [
                    { id: 'oldest', label: 'Oldest GRNs' },
                    { id: 'specific', label: 'Specific GRN' },
                    { id: 'advance', label: 'Advance' },
                  ] as const
                ).map((opt) => {
                  const active = allocMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setAllocMode(opt.id);
                        if (opt.id !== 'specific') setTargetGrnId('');
                      }}
                      className={`min-h-[42px] px-2 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-blue-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {allocMode === 'specific' && (
                <div className="space-y-2 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                  <label
                    htmlFor="pay-supplier-grn"
                    className="block text-xs font-bold text-slate-700"
                  >
                    Select Unpaid / Partial GRN
                  </label>
                  {unpaidGrns.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No unpaid post-opening GRNs for this supplier. Switch to Advance or Oldest GRNs.
                    </p>
                  ) : (
                    <>
                      <select
                        id="pay-supplier-grn"
                        value={targetGrnId}
                        onChange={(e) => {
                          const gid = e.target.value;
                          setTargetGrnId(gid);
                          const hit = unpaidGrns.find((r) => String(r.grn.id) === String(gid));
                          if (hit && hit.due > 0) setAmount(String(hit.due));
                        }}
                        className="w-full min-h-[42px] px-3 py-2 text-xs sm:text-sm font-semibold border rounded-xl bg-white border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        <option value="">Choose a GRN...</option>
                        {unpaidGrns.map((r) => (
                          <option key={r.grn.id} value={r.grn.id}>
                            {r.grn.grnNumber || r.grn.id} · Inv {r.grn.invoiceNo || '—'} · {r.grnDate}
                            {r.credited > 0.004 ? ` · CN -₹${money(r.credited)}` : ''} · Due ₹{money(r.due)}
                          </option>
                        ))}
                      </select>
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={keepExcessAsAdvance}
                          onChange={(e) => setKeepExcessAsAdvance(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <span>Keep any excess above this GRN as supplier advance</span>
                      </label>
                    </>
                  )}
                </div>
              )}

              {/* Live Allocation Preview */}
              {numericAmount > 0 && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-blue-950">
                    <Receipt size={14} className="text-sky-700" />
                    <span>Live Allocation Preview</span>
                  </div>
                  {preview.allocations.length > 0 ? (
                    <ul className="space-y-1 text-slate-700">
                      {preview.allocations.map((a) => (
                        <li key={a.grnId} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {a.grnNumber} {a.invoiceNo ? `(Inv ${a.invoiceNo})` : ''} · {a.grnDate}
                          </span>
                          <span className="font-bold tabular-nums shrink-0 text-emerald-700">
                            ₹{money(a.amount)}
                            {a.amount >= a.currentDue - 0.004 ? ' (Full)' : ' (Part)'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-slate-600">No post-opening unpaid GRNs matched.</p>
                  )}

                  {preview.advance > 0.004 && (
                    <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
                      <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        <strong>₹{money(preview.advance)}</strong> will be recorded as{' '}
                        <strong>Supplier Advance</strong> (paid on account, reduces total supplier due).
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right column: Date, Amount, Mode, Reference/Note */}
          <div className="space-y-4 min-w-0">
            <div className="space-y-1.5 bg-sky-50/60 p-3.5 rounded-xl border border-sky-200">
              <label
                htmlFor="pay-supplier-date"
                className="flex items-center gap-1.5 text-xs font-black text-blue-950"
              >
                <Calendar size={14} className="text-sky-700" />
                <span>Payment Date *</span>
              </label>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  id="pay-supplier-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="flex-1 min-h-[42px] px-3 py-2 text-xs sm:text-sm font-bold border-2 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  style={{ borderColor: palette.line }}
                  required
                />
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setDate(todayStr)}
                    className={`px-2.5 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                      date === todayStr
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setDate(yesterdayStr)}
                    className={`px-2.5 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                      date === yesterdayStr
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Yesterday
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pay-supplier-amount"
                className="block text-xs font-bold text-slate-700"
              >
                Amount Paid (₹) *
              </label>
              <div className="relative">
                <IndianRupee
                  size={16}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  id="pay-supplier-amount"
                  type="number"
                  inputMode={showPad ? 'none' : 'decimal'}
                  step="0.01"
                  min="0.01"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="hh-collect__amount w-full pl-9 pr-3 py-2.5 font-black border-2 rounded-xl"
                  style={{ borderColor: palette.line }}
                  required
                />
              </div>

              {selectedSupplier && (selectedSupplier.due > 0 || (selectedGrnRow && selectedGrnRow.due > 0)) && (
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  {selectedGrnRow && selectedGrnRow.due > 0 && (
                    <button
                      type="button"
                      onClick={() => setAmount(String(selectedGrnRow.due))}
                      className="hh-pill hh-pill--received min-h-[40px] px-3 cursor-pointer"
                    >
                      Pay GRN Due (₹{money(selectedGrnRow.due)})
                    </button>
                  )}
                  {selectedSupplier.due > 0 && (
                    <button
                      type="button"
                      onClick={() => setAmount(String(selectedSupplier.due))}
                      className="px-3 py-2 min-h-[40px] text-xs font-bold rounded-full bg-sky-50 text-blue-800 border border-blue-300 hover:bg-sky-100 cursor-pointer"
                    >
                      Pay Full Due (₹{money(selectedSupplier.due)})
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="lg:hidden">
              <button
                type="button"
                onClick={() => setShowPad((v) => !v)}
                aria-pressed={showPad}
                className={`hh-chip ${showPad ? '' : 'border border-slate-200'}`}
                data-active={showPad}
              >
                {showPad ? 'Hide number pad' : 'Number pad'}
              </button>
              {showPad && (
                <div className="hh-pad-wrap mt-3">
                  <NumberPad onKey={handlePadKey} backspaceLabel="⌫" />
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-slate-700">Payment Mode *</span>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2" role="group" aria-label="Payment Mode">
                {MODES.map((m) => {
                  const active = mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMode(m.id)}
                      className={`min-h-[42px] px-2 py-2 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-blue-500'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">
                Cash deducts from Office Cash; UPI/Bank/Cheque/Other deducts from Bank Balance.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="pay-supplier-ref" className="block text-xs font-bold text-slate-700">
                  UTR / Cheque # (Optional)
                </label>
                <input
                  id="pay-supplier-ref"
                  type="text"
                  placeholder="e.g. UTR 41928371"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-xs border-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  style={{ borderColor: palette.line }}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="pay-supplier-note" className="block text-xs font-bold text-slate-700">
                  Note (Optional)
                </label>
                <input
                  id="pay-supplier-note"
                  type="text"
                  placeholder="e.g. April stock settlement"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-xs border-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  style={{ borderColor: palette.line }}
                />
              </div>
            </div>
          </div>

          <div
            className="lg:col-span-2 pt-3 border-t space-y-2"
            style={{ borderColor: palette.line }}
          >
            <button
              type="submit"
              className="hh-btn hh-btn--success w-full"
              style={{ minHeight: 52, fontSize: 16 }}
            >
              <Check size={19} aria-hidden="true" />
              <span>Save Supplier Payment</span>
            </button>
            <button type="button" onClick={onClose} className="hh-btn hh-btn--ghost w-full">
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
    </BodyPortal>
  );
};
