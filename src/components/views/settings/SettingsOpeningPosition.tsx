import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Landmark, Plus, Trash2 } from 'lucide-react';
import { useLedger } from '../../../context/LedgerContext';
import { useKnownSuppliers } from '../../inward/useKnownSuppliers';
import { money } from '../../../utils/billing';
import { round2 } from '../../../utils/supplierLedger';
import { notify } from '../../../utils/toast';
import { SettingsPhoneToast } from './SettingsPhoneToast';
import { BodyPortal } from '../../ui';
import type { SettingsSection } from './settingsTypes';

interface SupplierDueRow {
  name: string;
  amount: string;
}

function useOpeningPositionForm(onFeedback?: (msg: string) => void) {
  const { orgProfile, grns, supplierPayments, updateOrgProfile } = useLedger();
  const knownSuppliers = useKnownSuppliers(grns);

  const [openingDate, setOpeningDate] = useState(orgProfile.openingDate || '');
  const [openingCash, setOpeningCash] = useState(
    orgProfile.openingCash != null ? String(orgProfile.openingCash) : '',
  );
  const [openingBank, setOpeningBank] = useState(
    orgProfile.openingBank != null ? String(orgProfile.openingBank) : '',
  );
  const [openingStockValue, setOpeningStockValue] = useState(
    orgProfile.openingStockValue != null ? String(orgProfile.openingStockValue) : '',
  );
  const [openingCapital, setOpeningCapital] = useState(
    orgProfile.openingCapital != null ? String(orgProfile.openingCapital) : '',
  );
  const [supplierRows, setSupplierRows] = useState<SupplierDueRow[]>([]);
  const [newSupName, setNewSupName] = useState('');
  const [newSupAmt, setNewSupAmt] = useState('');
  const [saving, setSaving] = useState(false);

  const discoveredSuppliers = useMemo(() => {
    const map = new Map<string, string>();
    for (const name of Object.keys(orgProfile.supplierOpeningDues || {})) {
      const k = name.trim().toLowerCase();
      if (k && !map.has(k)) map.set(k, name.trim());
    }
    for (const s of knownSuppliers) {
      const k = s.name.trim().toLowerCase();
      if (k && !map.has(k)) map.set(k, s.name.trim());
    }
    for (const p of supplierPayments || []) {
      const k = (p.supplierName || '').trim().toLowerCase();
      if (k && !map.has(k)) map.set(k, p.supplierName.trim());
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [orgProfile.supplierOpeningDues, knownSuppliers, supplierPayments]);

  useEffect(() => {
    setOpeningDate(orgProfile.openingDate || '');
    setOpeningCash(orgProfile.openingCash != null ? String(orgProfile.openingCash) : '');
    setOpeningBank(orgProfile.openingBank != null ? String(orgProfile.openingBank) : '');
    setOpeningStockValue(
      orgProfile.openingStockValue != null ? String(orgProfile.openingStockValue) : '',
    );
    setOpeningCapital(orgProfile.openingCapital != null ? String(orgProfile.openingCapital) : '');

    const dues = orgProfile.supplierOpeningDues || {};
    const duesByNorm = new Map<string, number>();
    for (const [k, v] of Object.entries(dues)) {
      duesByNorm.set(k.trim().toLowerCase(), round2(Math.max(0, Number(v) || 0)));
    }
    setSupplierRows(
      discoveredSuppliers.map((name) => {
        const val = duesByNorm.get(name.trim().toLowerCase()) || 0;
        return { name, amount: val > 0 ? String(val) : '' };
      }),
    );
  }, [orgProfile, discoveredSuppliers]);

  const totalSupplierOpeningDue = useMemo(
    () =>
      round2(
        supplierRows.reduce((s, r) => s + Math.max(0, Number(r.amount) || 0), 0),
      ),
    [supplierRows],
  );

  const updateSupplierRow = (index: number, amount: string) => {
    setSupplierRows((prev) => prev.map((r, i) => (i === index ? { ...r, amount } : r)));
  };

  const addCustomSupplierRow = () => {
    const clean = newSupName.trim();
    if (!clean) {
      notify('Enter a supplier name first.');
      return;
    }
    const amt = round2(Math.max(0, Number(newSupAmt) || 0));
    const existsIdx = supplierRows.findIndex(
      (r) => r.name.trim().toLowerCase() === clean.toLowerCase(),
    );
    if (existsIdx >= 0) {
      updateSupplierRow(existsIdx, amt > 0 ? String(amt) : '');
    } else {
      setSupplierRows((prev) => [...prev, { name: clean, amount: amt > 0 ? String(amt) : '' }]);
    }
    setNewSupName('');
    setNewSupAmt('');
  };

  const clearSupplierRow = (index: number) => {
    setSupplierRows((prev) => prev.map((r, i) => (i === index ? { ...r, amount: '' } : r)));
  };

  const handleSaveOpening = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      const duesMap: Record<string, number> = {};
      for (const row of supplierRows) {
        const name = row.name.trim();
        const val = round2(Math.max(0, Number(row.amount) || 0));
        if (name && val > 0) {
          duesMap[name] = val;
        }
      }

      const res = await updateOrgProfile({
        openingDate: openingDate.trim() || undefined,
        openingCash: round2(Number(openingCash) || 0),
        openingBank: round2(Number(openingBank) || 0),
        openingStockValue: round2(Math.max(0, Number(openingStockValue) || 0)),
        openingCapital: round2(Number(openingCapital) || 0),
        supplierOpeningDues: duesMap,
      });

      const msg = res.cloudSynced
        ? 'Opening balances saved & synced to cloud.'
        : 'Opening balances saved locally.';
      notify(msg, 'success');
      onFeedback?.(msg);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save opening balances.';
      notify(message, 'error');
      onFeedback?.(message);
    } finally {
      setSaving(false);
    }
  };

  return {
    openingDate,
    setOpeningDate,
    openingCash,
    setOpeningCash,
    openingBank,
    setOpeningBank,
    openingStockValue,
    setOpeningStockValue,
    openingCapital,
    setOpeningCapital,
    supplierRows,
    updateSupplierRow,
    clearSupplierRow,
    newSupName,
    setNewSupName,
    newSupAmt,
    setNewSupAmt,
    addCustomSupplierRow,
    totalSupplierOpeningDue,
    saving,
    handleSaveOpening,
  };
}

export const SettingsOpeningDesktop: React.FC<{
  setToastMessage: React.Dispatch<React.SetStateAction<string | null>>;
}> = ({ setToastMessage }) => {
  const form = useOpeningPositionForm((msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  });

  return (
    <form onSubmit={form.handleSaveOpening} className="space-y-4">
      <div data-card-tone="neutral" className="rounded-2xl border p-4 sm:p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-black/5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="hh-icon-badge hh-icon-badge--sm hh-icon-badge--blue shrink-0">
              <Landmark className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-neutral-900">
                Opening Financial Position
              </h2>
              <p className="text-xs text-neutral-500">
                Starting cash, bank, owner capital &amp; supplier dues as of your books cutover date
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-5 gap-y-4">
          <div>
            <label className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-1.5 block">
              OPENING / CUTOVER DATE
            </label>
            <input
              type="date"
              value={form.openingDate}
              onChange={(e) => form.setOpeningDate(e.target.value)}
              className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
            <p className="text-[11px] text-neutral-500 mt-1">
              GRNs strictly before this date are covered by Supplier Opening Dues below.
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-1.5 block">
              OPENING CASH IN HAND (₹)
            </label>
            <input
              type="number"
              step="0.01"
              value={form.openingCash}
              onChange={(e) => form.setOpeningCash(e.target.value)}
              placeholder="0"
              className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-1.5 block">
              OPENING BANK BALANCE (₹)
            </label>
            <input
              type="number"
              step="0.01"
              value={form.openingBank}
              onChange={(e) => form.setOpeningBank(e.target.value)}
              placeholder="0"
              className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-1.5 block">
              OPENING STOCK VALUE (₹)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.openingStockValue}
              onChange={(e) => form.setOpeningStockValue(e.target.value)}
              placeholder="0"
              className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
            <p className="text-[11px] text-neutral-500 mt-1">
              Reference stock valuation at cutover date.
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-1.5 block">
              OWNER OPENING CAPITAL (₹)
            </label>
            <input
              type="number"
              step="0.01"
              value={form.openingCapital}
              onChange={(e) => form.setOpeningCapital(e.target.value)}
              placeholder="0"
              className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
            <p className="text-[11px] text-neutral-500 mt-1">
              Owner&apos;s starting capital invested in the business.
            </p>
          </div>
        </div>
      </div>

      {/* Supplier Opening Dues */}
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-100">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-neutral-900">
              Supplier Opening Dues
            </h3>
            <p className="text-xs text-neutral-500">
              Pending payables to each supplier as of {form.openingDate || 'cutover'}
            </p>
          </div>
          <span className="px-3 py-1 rounded-full bg-rose-50 border border-rose-200 text-xs font-extrabold text-rose-700 tabular-nums">
            Total Opening Due: ₹{money(form.totalSupplierOpeningDue)}
          </span>
        </div>

        {form.supplierRows.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {form.supplierRows.map((row, idx) => (
              <div
                key={row.name}
                className="flex items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50/60 px-3 py-2"
              >
                <span className="text-xs font-bold text-neutral-800 flex-1 min-w-0 truncate">
                  {row.name}
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={row.amount}
                  onChange={(e) => form.updateSupplierRow(idx, e.target.value)}
                  placeholder="0"
                  aria-label={`Opening due for ${row.name}`}
                  className="w-32 bg-white border border-neutral-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-neutral-900 text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
                />
                {Number(row.amount) > 0 && (
                  <button
                    type="button"
                    onClick={() => form.clearSupplierRow(idx)}
                    aria-label={`Clear opening due for ${row.name}`}
                    className="p-1.5 text-neutral-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-100">
          <input
            type="text"
            value={form.newSupName}
            onChange={(e) => form.setNewSupName(e.target.value)}
            placeholder="Add another supplier name..."
            className="flex-1 min-w-[180px] bg-white border border-neutral-300 rounded-xl px-3 py-2 text-xs text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
          />
          <input
            type="number"
            min="0"
            step="0.01"
            value={form.newSupAmt}
            onChange={(e) => form.setNewSupAmt(e.target.value)}
            placeholder="Opening due ₹"
            className="w-36 bg-white border border-neutral-300 rounded-xl px-3 py-2 text-xs text-neutral-800 text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
          />
          <button
            type="button"
            onClick={form.addCustomSupplierRow}
            className="px-3.5 py-2 rounded-xl border border-neutral-300 bg-white text-xs font-bold text-neutral-800 hover:bg-neutral-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} /> Add Supplier
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={form.saving}
        className="w-full bg-[var(--primary)] text-white font-semibold py-3 px-6 rounded-xl transition-all cursor-pointer text-sm shadow-xs disabled:opacity-50"
      >
        {form.saving ? 'Saving opening balances...' : 'Save opening balances'}
      </button>
    </form>
  );
};

export const SettingsOpeningMobile: React.FC<{
  setMobileSection: React.Dispatch<React.SetStateAction<SettingsSection | null>>;
  toastMessage: string | null;
  setToastMessage: React.Dispatch<React.SetStateAction<string | null>>;
}> = ({ setMobileSection, toastMessage, setToastMessage }) => {
  const form = useOpeningPositionForm((msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  });

  return (
    <BodyPortal>
    <div id="view-settings" className="rt-flow-phone">
      <div className="hh-sales-top hh-sales-top--flush hh-inv-top hh-inv-top--flow">
        <div className="hh-sales-top__row">
          <button type="button" className="hh-inv-backbtn" onClick={() => setMobileSection(null)}>
            <ChevronLeft size={20} strokeWidth={2.4} aria-hidden="true" />
            <span>Opening Balances</span>
          </button>
        </div>
      </div>

      <div className="rt-flow-phone__body space-y-3 hh-inv-pb">
        <label className="hh-inv-field">
          <span className="hh-inv-field__label">OPENING / CUTOVER DATE</span>
          <input
            type="date"
            value={form.openingDate}
            onChange={(e) => form.setOpeningDate(e.target.value)}
          />
        </label>
        <p className="text-[11px] text-slate-500 px-1">
          GRNs before this date are covered by supplier opening dues below.
        </p>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="hh-inv-field">
            <span className="hh-inv-field__label">OPENING CASH (₹)</span>
            <input
              type="number"
              step="0.01"
              inputMode="decimal"
              value={form.openingCash}
              onChange={(e) => form.setOpeningCash(e.target.value)}
              placeholder="0"
            />
          </label>
          <label className="hh-inv-field">
            <span className="hh-inv-field__label">OPENING BANK (₹)</span>
            <input
              type="number"
              step="0.01"
              inputMode="decimal"
              value={form.openingBank}
              onChange={(e) => form.setOpeningBank(e.target.value)}
              placeholder="0"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="hh-inv-field">
            <span className="hh-inv-field__label">OPENING STOCK (₹)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={form.openingStockValue}
              onChange={(e) => form.setOpeningStockValue(e.target.value)}
              placeholder="0"
            />
          </label>
          <label className="hh-inv-field">
            <span className="hh-inv-field__label">OPENING CAPITAL (₹)</span>
            <input
              type="number"
              step="0.01"
              inputMode="decimal"
              value={form.openingCapital}
              onChange={(e) => form.setOpeningCapital(e.target.value)}
              placeholder="0"
            />
          </label>
        </div>

        <div className="pt-1 space-y-2">
          <div className="flex items-center justify-between px-1">
            <div className="hh-set-section-lbl !mb-0">SUPPLIER OPENING DUES</div>
            <span className="text-xs font-extrabold text-rose-700 tabular-nums">
              ₹{money(form.totalSupplierOpeningDue)}
            </span>
          </div>

          {form.supplierRows.map((row, idx) => (
            <div key={row.name} className="hh-inv-card flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 flex-1 min-w-0 truncate">
                {row.name}
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={row.amount}
                onChange={(e) => form.updateSupplierRow(idx, e.target.value)}
                placeholder="0"
                aria-label={`Opening due for ${row.name}`}
                className="w-28 min-h-[40px] rounded-xl border border-slate-200 px-2.5 text-xs font-extrabold text-right tabular-nums"
              />
            </div>
          ))}

          <div className="hh-inv-card space-y-2">
            <div className="text-xs font-bold text-slate-600">Add another supplier due</div>
            <div className="flex gap-2">
              <input
                type="text"
                value={form.newSupName}
                onChange={(e) => form.setNewSupName(e.target.value)}
                placeholder="Supplier name"
                className="flex-1 min-w-0 min-h-[40px] rounded-xl border border-slate-200 px-2.5 text-xs font-semibold"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={form.newSupAmt}
                onChange={(e) => form.setNewSupAmt(e.target.value)}
                placeholder="₹ Due"
                className="w-24 min-h-[40px] rounded-xl border border-slate-200 px-2.5 text-xs font-bold text-right"
              />
            </div>
            <button
              type="button"
              onClick={form.addCustomSupplierRow}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
            >
              + Add Supplier
            </button>
          </div>
        </div>
      </div>

      <SettingsPhoneToast isSaving={form.saving} toastMessage={toastMessage} />

      <div className="hh-set-footer">
        <button
          type="button"
          disabled={form.saving}
          onClick={() => form.handleSaveOpening()}
          className="hh-inv-btn-primary w-full"
        >
          {form.saving ? 'Saving...' : 'Save opening balances'}
        </button>
      </div>
    </div>
    </BodyPortal>
  );
};
