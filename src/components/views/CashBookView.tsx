import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Building,
  ChevronLeft,
  Inbox,
  Landmark,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useLedger } from '../../context/LedgerContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import type { CanonicalActionIntent, CashAccount, CashBookEntry, CashBookKind, CashBoxEntry, CashBoxSourceType } from '../../types';
import { money } from '../../utils/billing';
import { todayISO, toLocalISODate } from '../../utils/dateLocal';
import { notify } from '../../utils/toast';
import {
  defaultAccountForKind,
  isCashBookReversal,
  reversedCashBookIds,
  summarizeCashAndInvestment,
  summarizeCashBoxReconciliation,
  type CashBoxPersonSummary,
  type CashDrillItem,
} from '../../utils/cashBook';
import { CanonicalReturnBanner } from '../common/CanonicalReturnBanner';
import { BodyPortal, ConfirmModal } from '../ui';

type PeriodKey = 'today' | '7days' | 'month' | 'all';
type ViewTab = 'entries' | 'cash_ledger' | 'bank_ledger' | 'cash_box';

const KIND_META: Record<
  CashBookKind,
  { label: string; shortLabel: string; hint: string; badgeClass: string; isTransfer?: boolean }
> = {
  bank_deposit: {
    label: 'Cash Deposited to Bank',
    shortLabel: 'Bank Deposit',
    hint: 'Moves money from Office Cash → Bank',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    isTransfer: true,
  },
  bank_withdrawal: {
    label: 'Cash Withdrawn from Bank',
    shortLabel: 'Bank Withdrawal',
    hint: 'Moves money from Bank → Office Cash',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    isTransfer: true,
  },
  owner_capital_in: {
    label: 'Owner Capital Introduced',
    shortLabel: 'Capital In',
    hint: 'Increases Cash/Bank and Owner Investment',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  owner_drawing: {
    label: 'Owner Drawing',
    shortLabel: 'Owner Drawing',
    hint: 'Owner withdrawal; reduces Cash/Bank and Investment',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  other_in: {
    label: 'Other Money In',
    shortLabel: 'Other In',
    hint: 'Non-sale inflow (e.g. scrap sale, refund received)',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  other_out: {
    label: 'Other Money Out',
    shortLabel: 'Other Out',
    hint: 'Non-expense outflow (e.g. security deposit paid)',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
};

const ALL_KINDS: CashBookKind[] = [
  'bank_deposit',
  'bank_withdrawal',
  'owner_capital_in',
  'owner_drawing',
  'other_in',
  'other_out',
];

function periodBounds(period: PeriodKey, today: string): { start?: string; end?: string; label: string } {
  if (period === 'today') return { start: today, end: today, label: 'Today' };
  if (period === '7days') {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() - 6);
    return { start: toLocalISODate(d), end: today, label: 'Last 7 Days' };
  }
  if (period === 'month') {
    return { start: `${today.slice(0, 7)}-01`, end: today, label: 'This Month' };
  }
  return { label: 'All Time' };
}

export const CashBookView: React.FC = () => {
  const isPhone = useIsMobile(1023);
  const {
    orgProfile,
    bills,
    payments,
    trips,
    salesmen,
    expenses,
    supplierPayments,
    supplierCreditNotes,
    cashEntries,
    cashBoxEntries,
    grns,
    products,
    remainingStock,
    existingCustomers,
    currentRole,
    palette,
    addCashBookEntry,
    reverseCashBookEntry,
    addCashBoxEntry,
    updateCashBoxEntry,
    deleteCashBoxEntry,
    pendingCanonicalAction,
    clearPendingCanonicalAction,
    returnFromCanonicalAction,
  } = useLedger();

  const today = useMemo(() => todayISO(), []);
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [accountFilter, setAccountFilter] = useState<'all' | CashAccount>('all');
  const [kindFilter, setKindFilter] = useState<'all' | CashBookKind>('all');
  const [viewTab, setViewTab] = useState<ViewTab>('entries');
  const [q, setQ] = useState('');

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [formDate, setFormDate] = useState(today);
  const [formKind, setFormKind] = useState<CashBookKind>('bank_deposit');
  const [formAccount, setFormAccount] = useState<CashAccount>('cash');
  const [formAmount, setFormAmount] = useState('');
  const [formNote, setFormNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [entryToReverse, setEntryToReverse] = useState<CashBookEntry | null>(null);

  // Cash Box (temporary manual tracker) state
  const [boxSourceFilter, setBoxSourceFilter] = useState<'all' | CashBoxSourceType>('all');
  const [showBoxForm, setShowBoxForm] = useState(false);
  const [editingBoxEntry, setEditingBoxEntry] = useState<CashBoxEntry | null>(null);
  const [boxDate, setBoxDate] = useState(today);
  const [boxSourceType, setBoxSourceType] = useState<CashBoxSourceType>('salesman');
  const [boxSalesmanId, setBoxSalesmanId] = useState('');
  const [boxOtherName, setBoxOtherName] = useState('');
  const [boxAmount, setBoxAmount] = useState('');
  const [boxNote, setBoxNote] = useState('');
  const [boxFormError, setBoxFormError] = useState<string | null>(null);
  const [boxToDelete, setBoxToDelete] = useState<CashBoxEntry | null>(null);
  const [activeReturnIntent, setActiveReturnIntent] = useState<CanonicalActionIntent | null>(null);
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingCanonicalAction || pendingCanonicalAction.entityType !== 'cash_entry') return;
    const intent = pendingCanonicalAction;
    clearPendingCanonicalAction();
    if (intent.returnTab) setActiveReturnIntent(intent);
    setViewTab('entries');
    setPeriod('all');
    setAccountFilter('all');
    setKindFilter('all');
    setQ('');
    const target = (cashEntries || []).find((e) => String(e.id) === String(intent.entityId));
    if (target) {
      setHighlightedEntryId(String(target.id));
    }
  }, [pendingCanonicalAction, cashEntries, clearPendingCanonicalAction]);

  const bounds = useMemo(() => periodBounds(period, today), [period, today]);

  const summary = useMemo(
    () =>
      summarizeCashAndInvestment({
        orgProfile,
        bills,
        payments,
        trips,
        salesmen,
        expenses,
        supplierPayments,
        supplierCreditNotes,
        cashEntries,
        grns,
        products,
        remainingStock,
        existingCustomers,
        periodStart: bounds.start,
        periodEnd: bounds.end,
      }),
    [
      orgProfile,
      bills,
      payments,
      trips,
      salesmen,
      expenses,
      supplierPayments,
      supplierCreditNotes,
      cashEntries,
      grns,
      products,
      remainingStock,
      existingCustomers,
      bounds.start,
      bounds.end,
    ],
  );

  const reversedIds = useMemo(() => reversedCashBookIds(cashEntries || []), [cashEntries]);

  const filteredEntries = useMemo(() => {
    const query = q.trim().toLowerCase();
    return (cashEntries || [])
      .filter((e) => {
        const d = String(e.date || e.createdAt || '').slice(0, 10);
        if (bounds.start && d < bounds.start) return false;
        if (bounds.end && d > bounds.end) return false;
        if (accountFilter !== 'all') {
          const touchesAccount =
            e.kind === 'bank_deposit' || e.kind === 'bank_withdrawal'
              ? true
              : e.account === accountFilter;
          if (!touchesAccount) return false;
        }
        if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
        if (!query) return true;
        const meta = KIND_META[e.kind];
        return (
          meta.label.toLowerCase().includes(query) ||
          (e.note || '').toLowerCase().includes(query) ||
          String(e.amount).includes(query)
        );
      })
      .slice()
      .sort(
        (a, b) =>
          String(b.date || '').localeCompare(String(a.date || '')) ||
          String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
      );
  }, [cashEntries, bounds.start, bounds.end, accountFilter, kindFilter, q]);

  const filteredDrill = (rows: CashDrillItem[]) => {
    const query = q.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(
      (r) =>
        r.label.toLowerCase().includes(query) ||
        (r.sublabel || '').toLowerCase().includes(query) ||
        String(Math.abs(r.amount)).includes(query),
    );
  };

  const boxSummary = useMemo(
    () =>
      summarizeCashBoxReconciliation({
        orgProfile,
        bills,
        payments,
        salesmen,
        cashBoxEntries,
        asOfDate: today,
        periodStart: bounds.start,
        periodEnd: bounds.end,
      }),
    [orgProfile, bills, payments, salesmen, cashBoxEntries, today, bounds.start, bounds.end],
  );

  const filteredBoxEntries = useMemo(() => {
    const query = q.trim().toLowerCase();
    return boxSummary.entriesInPeriod.filter((e) => {
      if (boxSourceFilter !== 'all' && e.sourceType !== boxSourceFilter) return false;
      if (!query) return true;
      return (
        e.sourceName.toLowerCase().includes(query) ||
        (e.note || '').toLowerCase().includes(query) ||
        String(e.amount).includes(query)
      );
    });
  }, [boxSummary.entriesInPeriod, boxSourceFilter, q]);

  if (currentRole === 'salesman') {
    return (
      <div className="hh-view max-w-2xl mx-auto py-12 text-center">
        <p className="text-sm font-bold text-slate-700">
          Cash Book &amp; Bank Register is restricted to the business owner.
        </p>
      </div>
    );
  }

  const openCreateModal = (presetKind: CashBookKind = 'bank_deposit') => {
    setFormKind(presetKind);
    setFormAccount(defaultAccountForKind(presetKind));
    setFormDate(today);
    setFormAmount('');
    setFormNote('');
    setFormError(null);
    setShowForm(true);
  };

  const handleKindSelect = (kind: CashBookKind) => {
    setFormKind(kind);
    if (kind === 'bank_deposit') setFormAccount('cash');
    else if (kind === 'bank_withdrawal') setFormAccount('bank');
  };

  const handleSaveEntry = (e?: React.FormEvent) => {
    e?.preventDefault();
    setFormError(null);
    const amt = Number(String(formAmount).replace(/,/g, '')) || 0;
    if (!(amt > 0)) {
      setFormError('Please enter an amount greater than 0.');
      return;
    }
    const res = addCashBookEntry({
      date: (formDate || today).slice(0, 10),
      kind: formKind,
      amount: amt,
      account: formAccount,
      note: formNote.trim() || undefined,
    });
    if (res.ok === false) {
      setFormError('error' in res ? res.error : 'Could not save Cash Book entry.');
      return;
    }
    notify(`Saved ${KIND_META[formKind].shortLabel} of ₹${money(amt)}`, 'success');
    setShowForm(false);
  };

  const handleReverse = (entry: CashBookEntry, reason?: string) => {
    const res = reverseCashBookEntry(entry.id, reason);
    if (res.ok === false) {
      notify('error' in res ? res.error : 'Could not reverse Cash Book entry.', 'error');
      return;
    }
    notify(`Reversed ${KIND_META[entry.kind].shortLabel} of ₹${money(entry.amount)}`, 'success');
    setEntryToReverse(null);
  };

  const reverseModal = entryToReverse && (
    <ConfirmModal
      isOpen={true}
      onClose={() => setEntryToReverse(null)}
      variant="warning"
      title="Reverse Cash Book Entry?"
      subtitle={`${KIND_META[entryToReverse.kind].label} · ₹${money(entryToReverse.amount)}`}
      message="Cash Book entries are never deleted. Reversing appends a reversal entry and cancels this transaction from Cash, Bank & Investment balances."
      impactItems={[
        {
          label: 'Original Entry',
          detail: `${entryToReverse.date} · Account: ${entryToReverse.account.toUpperCase()}${entryToReverse.note ? ` · ${entryToReverse.note}` : ''}`,
          qtyChange: `₹${money(entryToReverse.amount)}`,
        },
      ]}
      rectificationPrompt="Reason for reversal *"
      rectificationPlaceholder="e.g. Wrong amount, wrong date, duplicate bank deposit"
      reasonPresets={['Wrong amount', 'Duplicate entry', 'Wrong account/date', 'Cancelled transfer']}
      commentMinLength={4}
      confirmButtonLabel="Confirm Reversal"
      confirmIcon={<RotateCcw className="w-3.5 h-3.5" />}
      onConfirm={() => {}}
      onConfirmWithComment={(reason) => handleReverse(entryToReverse, reason)}
    />
  );

  const accountLocked = formKind === 'bank_deposit' || formKind === 'bank_withdrawal';

  const activeSalesmen = useMemo(
    () => (salesmen || []).filter((s) => s.active !== false),
    [salesmen],
  );

  const openBoxCreateModal = (preset?: CashBoxPersonSummary) => {
    setEditingBoxEntry(null);
    setBoxDate(today);
    setBoxFormError(null);
    setBoxNote('');
    if (preset) {
      if (preset.sourceType === 'salesman' && preset.salesmanId) {
        setBoxSourceType('salesman');
        setBoxSalesmanId(preset.salesmanId);
        setBoxOtherName('');
      } else {
        setBoxSourceType('other');
        setBoxSalesmanId(activeSalesmen[0]?.id || '');
        setBoxOtherName('Office / Other');
      }
      setBoxAmount(preset.pendingTillDate > 0 ? String(preset.pendingTillDate) : '');
    } else {
      const hasSalesmen = activeSalesmen.length > 0;
      setBoxSourceType(hasSalesmen ? 'salesman' : 'other');
      setBoxSalesmanId(activeSalesmen[0]?.id || '');
      setBoxOtherName('');
      setBoxAmount('');
    }
    setShowBoxForm(true);
  };

  const openBoxEditModal = (entry: CashBoxEntry) => {
    setEditingBoxEntry(entry);
    setBoxDate(entry.date || today);
    setBoxSourceType(entry.sourceType);
    setBoxSalesmanId(entry.salesmanId || activeSalesmen[0]?.id || '');
    setBoxOtherName(entry.sourceType === 'other' ? entry.sourceName : '');
    setBoxAmount(String(entry.amount));
    setBoxNote(entry.note || '');
    setBoxFormError(null);
    setShowBoxForm(true);
  };

  const handleSaveBoxEntry = (e?: React.FormEvent) => {
    e?.preventDefault();
    setBoxFormError(null);
    const amt = Number(String(boxAmount).replace(/,/g, '')) || 0;
    if (!(amt > 0)) {
      setBoxFormError('Please enter an amount greater than 0.');
      return;
    }
    const chosenSalesman = salesmen.find((s) => s.id === boxSalesmanId);
    const sourceName =
      boxSourceType === 'salesman'
        ? chosenSalesman?.name || ''
        : boxOtherName.trim() || 'Other';

    if (boxSourceType === 'salesman' && !sourceName) {
      setBoxFormError('Please select a salesman.');
      return;
    }

    if (editingBoxEntry) {
      const res = updateCashBoxEntry(editingBoxEntry.id, {
        date: (boxDate || today).slice(0, 10),
        sourceType: boxSourceType,
        salesmanId: boxSourceType === 'salesman' ? chosenSalesman?.id : undefined,
        sourceName,
        amount: amt,
        note: boxNote.trim() || undefined,
      });
      if (res.ok === false) {
        setBoxFormError('error' in res ? res.error : 'Could not update entry.');
        return;
      }
      notify(`Updated Cash Box receipt (${sourceName} · ₹${money(amt)})`, 'success');
    } else {
      const res = addCashBoxEntry({
        date: (boxDate || today).slice(0, 10),
        sourceType: boxSourceType,
        salesmanId: boxSourceType === 'salesman' ? chosenSalesman?.id : undefined,
        sourceName,
        amount: amt,
        note: boxNote.trim() || undefined,
      });
      if (res.ok === false) {
        setBoxFormError('error' in res ? res.error : 'Could not save entry.');
        return;
      }
      notify(`Logged ₹${money(amt)} in Cash Box from ${sourceName}`, 'success');
    }
    setShowBoxForm(false);
    setEditingBoxEntry(null);
  };

  const deleteBoxModal = boxToDelete && (
    <ConfirmModal
      isOpen={true}
      onClose={() => setBoxToDelete(null)}
      variant="warning"
      title="Delete Cash Box Receipt?"
      subtitle={`${boxToDelete.sourceName} · ₹${money(boxToDelete.amount)}`}
      message="This removes the temporary Cash Box entry. It does not affect Cash in Hand, Bank Balance, Bills, Trips, or Customer Ledger."
      confirmButtonLabel="Delete Entry"
      confirmIcon={<Trash2 className="w-3.5 h-3.5" />}
      onConfirm={() => {
        deleteCashBoxEntry(boxToDelete.id);
        notify(`Removed Cash Box entry of ₹${money(boxToDelete.amount)}`, 'success');
        setBoxToDelete(null);
      }}
    />
  );

  const renderBoxFormFields = () => (
    <div className="space-y-4">
      {boxFormError && (
        <div className="p-3 rounded-xl text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200">
          {boxFormError}
        </div>
      )}

      <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11.5px] text-amber-950">
        Temporary Cash Box record only. Linked read-only to Money Received Till Date; never changes Cash in Hand or Bank balances.
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-bold text-slate-700">Received From *</span>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'salesman' as const, label: 'Salesman' },
              { id: 'other' as const, label: 'Other / Office' },
            ]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={boxSourceType === opt.id}
              onClick={() => setBoxSourceType(opt.id)}
              className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                boxSourceType === opt.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {boxSourceType === 'salesman' ? (
        <div className="space-y-1">
          <label htmlFor="cbox-salesman" className="block text-xs font-bold text-slate-700">
            Salesman *
          </label>
          <select
            id="cbox-salesman"
            value={boxSalesmanId}
            onChange={(e) => setBoxSalesmanId(e.target.value)}
            className="w-full min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold border-2 rounded-xl bg-white border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            required
          >
            <option value="">Select salesman...</option>
            {salesmen.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.phone ? ` (${s.phone})` : ''}
                {s.active === false ? ' [Inactive]' : ''}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="space-y-1">
          <label htmlFor="cbox-other" className="block text-xs font-bold text-slate-700">
            Person / Source Name *
          </label>
          <input
            id="cbox-other"
            type="text"
            value={boxOtherName}
            onChange={(e) => setBoxOtherName(e.target.value)}
            placeholder="e.g. Office Counter / Driver / Other"
            className="w-full min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold border-2 rounded-xl bg-white border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            required
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor="cbox-date" className="block text-xs font-bold text-slate-700">
            Date *
          </label>
          <input
            id="cbox-date"
            type="date"
            value={boxDate}
            onChange={(e) => setBoxDate(e.target.value || today)}
            className="w-full min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold border-2 rounded-xl bg-white border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            required
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="cbox-amount" className="block text-xs font-bold text-slate-700">
            Cash Put in Box (₹) *
          </label>
          <input
            id="cbox-amount"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            placeholder="0.00"
            value={boxAmount}
            onChange={(e) => setBoxAmount(e.target.value)}
            className="hh-collect__amount w-full px-3 py-2 font-black border-2 rounded-xl border-slate-200"
            required
          />
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor="cbox-note" className="block text-xs font-bold text-slate-700">
          Note (Optional)
        </label>
        <input
          id="cbox-note"
          type="text"
          value={boxNote}
          onChange={(e) => setBoxNote(e.target.value)}
          placeholder="e.g. Weekly cash box handover, denomination notes"
          className="w-full min-h-[42px] px-3 py-2 text-xs sm:text-sm border-2 rounded-xl border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
      </div>
    </div>
  );

  const renderFormFields = () => (
    <div className="space-y-4">
      {formError && (
        <div className="p-3 rounded-xl text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200">
          {formError}
        </div>
      )}

      <div className="space-y-1.5">
        <span className="block text-xs font-bold text-slate-700">Entry Type *</span>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {ALL_KINDS.map((k) => {
            const active = formKind === k;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                onClick={() => handleKindSelect(k)}
                className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-bold text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-400'
                }`}
              >
                {KIND_META[k].shortLabel}
              </button>
            );
          })}
        </div>
        <p className="text-[11.5px] text-slate-500">{KIND_META[formKind].hint}</p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor="cb-date" className="block text-xs font-bold text-slate-700">
            Date *
          </label>
          <input
            id="cb-date"
            type="date"
            value={formDate}
            onChange={(e) => setFormDate(e.target.value || today)}
            className="w-full min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold border-2 rounded-xl bg-white border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            required
          />
        </div>

        <div className="space-y-1">
          <span className="block text-xs font-bold text-slate-700">Account</span>
          {accountLocked ? (
            <div className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-100 text-xs sm:text-sm font-bold text-slate-800 flex items-center">
              {formKind === 'bank_deposit' ? 'Cash → Bank' : 'Bank → Cash'}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {(['cash', 'bank'] as const).map((acc) => (
                <button
                  key={acc}
                  type="button"
                  aria-pressed={formAccount === acc}
                  onClick={() => setFormAccount(acc)}
                  className={`min-h-[44px] rounded-xl border text-xs font-bold uppercase cursor-pointer ${
                    formAccount === acc
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {acc}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor="cb-amount" className="block text-xs font-bold text-slate-700">
          Amount (₹) *
        </label>
        <input
          id="cb-amount"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0.01"
          placeholder="0.00"
          value={formAmount}
          onChange={(e) => setFormAmount(e.target.value)}
          className="hh-collect__amount w-full px-3.5 py-2.5 font-black border-2 rounded-xl border-slate-200"
          required
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="cb-note" className="block text-xs font-bold text-slate-700">
          Note / Slip Reference (Optional)
        </label>
        <input
          id="cb-note"
          type="text"
          placeholder={
            formKind === 'bank_deposit'
              ? 'e.g. SBI cash deposit slip #302'
              : 'e.g. Details / reference'
          }
          value={formNote}
          onChange={(e) => setFormNote(e.target.value)}
          className="w-full min-h-[42px] px-3 py-2 text-xs sm:text-sm border-2 rounded-xl border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
      </div>
    </div>
  );

  // ────────────────────── PHONE FORM SCREEN ──────────────────────
  if (isPhone && showForm) {
    return (
      <BodyPortal>
      <div id="view-cashbook" className="rt-flow-phone">
        <header className="hh-sales-top">
          <button
            type="button"
            className="rt-back-link"
            onClick={() => setShowForm(false)}
          >
            <ChevronLeft size={20} strokeWidth={2.5} aria-hidden="true" />
            <span>New Cash Book Entry</span>
          </button>
        </header>
        <div className="rt-flow-phone__body">{renderFormFields()}</div>
        <div className="rt-flow-phone__footer">
          <button type="button" onClick={() => handleSaveEntry()} className="rt-btn w-full">
            Save Entry
          </button>
        </div>
      </div>
      </BodyPortal>
    );
  }

  // ────────────────────── PHONE CASH BOX FORM SCREEN ──────────────────────
  if (isPhone && showBoxForm) {
    return (
      <BodyPortal>
      <div id="view-cashbook" className="rt-flow-phone">
        <header className="hh-sales-top">
          <button
            type="button"
            className="rt-back-link"
            onClick={() => {
              setShowBoxForm(false);
              setEditingBoxEntry(null);
            }}
          >
            <ChevronLeft size={20} strokeWidth={2.5} aria-hidden="true" />
            <span>{editingBoxEntry ? 'Edit Cash Box Receipt' : 'Log Cash Box Receipt'}</span>
          </button>
        </header>
        <div className="rt-flow-phone__body">{renderBoxFormFields()}</div>
        <div className="rt-flow-phone__footer">
          <button type="button" onClick={() => handleSaveBoxEntry()} className="rt-btn w-full">
            {editingBoxEntry ? 'Update Cash Box Entry' : 'Save to Cash Box'}
          </button>
        </div>
      </div>
      </BodyPortal>
    );
  }

  // ────────────────────── PHONE MAIN VIEW ──────────────────────
  if (isPhone) {
    return (
      <div id="view-cashbook" className="w-full min-w-0 pb-24">
        <header className="hh-sales-top">
          <div className="hh-sales-top__row">
            <h1 className="hh-sales-top__title">Cash Book</h1>
            <button
              type="button"
              onClick={() =>
                viewTab === 'cash_box' ? openBoxCreateModal() : openCreateModal('bank_deposit')
              }
              aria-label={viewTab === 'cash_box' ? 'Log cash box receipt' : 'Add cash book entry'}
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
          {/* Period pills */}
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar" role="group" aria-label="Period">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7days', label: '7 Days' },
                { id: 'month', label: 'This Month' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={period === p.id}
                onClick={() => setPeriod(p.id)}
                className="rt-chip shrink-0"
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Balances card */}
          <div className="rt-card space-y-2.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-500">Cash in Hand</div>
                <div className="text-[20px] font-black tabular-nums text-emerald-700 leading-tight">
                  ₹{money(summary.cashBalance)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-slate-500">Bank Balance</div>
                <div className="text-[20px] font-black tabular-nums text-sky-700 leading-tight">
                  ₹{money(summary.bankBalance)}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
              <div>
                <div className="text-[11px] text-slate-500">Deposited ({bounds.label})</div>
                <div className="font-extrabold tabular-nums text-slate-900">
                  ₹{money(summary.cashDepositedToBankInPeriod)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Owner Investment</div>
                <div className="font-extrabold tabular-nums text-slate-900">
                  ₹{money(summary.ownerInvestment)}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => openCreateModal('bank_deposit')}
                className="rt-btn !px-2.5 !text-[12px] min-h-[40px] whitespace-nowrap"
              >
                Deposit to Bank
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('owner_capital_in')}
                className="rt-btn-outline rt-btn-outline--primary !px-2.5 !text-[12px] min-h-[40px] whitespace-nowrap"
              >
                + Capital / Other
              </button>
            </div>
          </div>

          {summary.creditedToSuppliersTotal > 0.004 && (
            <div className="rounded-xl border border-teal-200 bg-teal-50/80 px-3 py-2 text-[11.5px] text-teal-900">
              Settled Supplier Credit Notes (<strong>₹{money(summary.creditedToSuppliersTotal)}</strong>) reduce Supplier Payables on linked GRNs in Supplier Ledger without changing Cash/Bank balances.
            </div>
          )}

          {/* Sub-tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { id: 'entries', label: 'Entries' },
                { id: 'cash_ledger', label: `Cash (${summary.cashMovementsInPeriod.length})` },
                { id: 'bank_ledger', label: `Bank (${summary.bankMovementsInPeriod.length})` },
                { id: 'cash_box', label: `Box (${boxSummary.entriesInPeriod.length})` },
              ] as const
            ).map((tb) => (
              <button
                key={tb.id}
                type="button"
                aria-pressed={viewTab === tb.id}
                onClick={() => setViewTab(tb.id)}
                className="hh-set-seg2__btn flex-1 min-w-max !px-2.5 !py-2 !text-[12px] whitespace-nowrap"
              >
                {tb.label}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="rt-search-bar">
            <Search size={16} className="text-slate-400 shrink-0" aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search note, type, or amount"
              aria-label="Search cash book"
            />
            {q && (
              <button type="button" onClick={() => setQ('')} className="p-1 text-slate-400">
                <X size={15} />
              </button>
            )}
          </div>

          {viewTab === 'entries' && (
            <>
              {filteredEntries.length === 0 ? (
                <div className="rt-card text-center py-8 px-4 space-y-2">
                  <div className="text-[15px] font-extrabold text-slate-900">
                    No Cash Book entries in {bounds.label}
                  </div>
                  <p className="text-xs text-slate-500">
                    Record bank deposits, withdrawals, owner capital, or drawings here.
                  </p>
                  <button
                    type="button"
                    onClick={() => openCreateModal('bank_deposit')}
                    className="rt-btn"
                  >
                    + Add Entry
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredEntries.map((ce) => {
                    const isRevRow = isCashBookReversal(ce);
                    const isReversedOrig = !isRevRow && reversedIds.has(String(ce.id));
                    const meta = KIND_META[ce.kind];
                    return (
                      <div
                        key={ce.id}
                        className={`rt-card space-y-1.5 ${
                          isRevRow || isReversedOrig ? 'opacity-75 bg-slate-50' : ''
                        } ${highlightedEntryId === String(ce.id) ? 'ring-2 ring-sky-500' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${meta.badgeClass}`}
                              >
                                {meta.shortLabel}
                              </span>
                              <span className="text-[11px] font-bold uppercase text-slate-500">
                                {ce.kind === 'bank_deposit'
                                  ? 'Cash → Bank'
                                  : ce.kind === 'bank_withdrawal'
                                    ? 'Bank → Cash'
                                    : ce.account}
                              </span>
                            </div>
                            <div className="text-xs text-slate-600 mt-1 break-words">
                              {ce.date}
                              {ce.note ? ` · ${ce.note}` : ''}
                            </div>
                          </div>
                          <div className="text-[15px] font-black tabular-nums text-slate-900 shrink-0">
                            ₹{money(ce.amount)}
                          </div>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                          {isRevRow ? (
                            <span className="text-[11px] font-bold text-rose-700">Reversal Entry</span>
                          ) : isReversedOrig ? (
                            <span className="text-[11px] font-bold text-slate-500">Reversed</span>
                          ) : (
                            <>
                              <span className="text-[11px] text-slate-400">
                                By {ce.recordedBy || 'Admin'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEntryToReverse(ce)}
                                className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-bold text-[11px]"
                              >
                                Reverse
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {(viewTab === 'cash_ledger' || viewTab === 'bank_ledger') && (
            <div className="space-y-2">
              {(() => {
                const rows = filteredDrill(
                  viewTab === 'cash_ledger'
                    ? summary.cashMovementsInPeriod
                    : summary.bankMovementsInPeriod,
                );
                if (rows.length === 0) {
                  return (
                    <div className="rt-card text-center py-8 text-xs text-slate-500">
                      No movements in {bounds.label}.
                    </div>
                  );
                }
                return rows.map((m) => (
                  <div key={m.id} className="rt-card flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 break-words">{m.label}</div>
                      <div className="text-slate-500">
                        {m.date}
                        {m.sublabel ? ` · ${m.sublabel}` : ''}
                      </div>
                    </div>
                    <span
                      className={`font-black tabular-nums shrink-0 ${
                        m.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {m.amount >= 0 ? `+₹${money(m.amount)}` : `-₹${money(Math.abs(m.amount))}`}
                    </span>
                  </div>
                ));
              })()}
            </div>
          )}

          {viewTab === 'cash_box' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11.5px] text-amber-950">
                <strong>Temporary Cash Box Tracker:</strong> Linked only to Money Received Till Date for reference. Does not change Cash in Hand, Bank, Trips, or Ledger balances.
              </div>

              <div className="rt-card space-y-2.5">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Money Received Till Date</div>
                    <div className="text-base font-black tabular-nums text-slate-900">
                      ₹{money(boxSummary.totalAppCashTillDate)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">In Cash Box (Till Date)</div>
                    <div className="text-base font-black tabular-nums text-emerald-700">
                      ₹{money(boxSummary.totalBoxReceivedTillDate)}
                    </div>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-slate-500">Pending Cash Receipt (Till Date)</div>
                    <div
                      className={`text-lg font-black tabular-nums ${
                        boxSummary.totalPendingTillDate > 0.004
                          ? 'text-amber-700'
                          : boxSummary.totalPendingTillDate < -0.004
                            ? 'text-sky-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {boxSummary.totalPendingTillDate < -0.004
                        ? `Excess ₹${money(Math.abs(boxSummary.totalPendingTillDate))}`
                        : `₹${money(Math.max(0, boxSummary.totalPendingTillDate))}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openBoxCreateModal()}
                    className="rt-btn !text-xs !py-2 !px-3 min-h-[38px] whitespace-nowrap shrink-0"
                  >
                    + Log Cash Box
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-extrabold uppercase tracking-wide text-slate-500 px-1">
                  Pending by Salesman &amp; Other
                </div>
                {boxSummary.people.map((p) => (
                  <div key={p.key} className="rt-card space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-black text-slate-900 truncate">{p.name}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              p.sourceType === 'salesman'
                                ? 'bg-sky-50 text-sky-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {p.sourceType === 'salesman' ? 'Salesman' : 'Other'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          Received ₹{money(p.appReceivedTillDate)} · Cash Box ₹{money(p.boxReceivedTillDate)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openBoxCreateModal(p)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold shrink-0"
                      >
                        + Log
                      </button>
                    </div>
                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 text-xs">
                      <span className="text-slate-500">Pending Receipt</span>
                      <span
                        className={`font-black tabular-nums ${
                          p.pendingTillDate > 0.004
                            ? 'text-amber-700'
                            : p.pendingTillDate < -0.004
                              ? 'text-sky-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {p.pendingTillDate > 0.004
                          ? `₹${money(p.pendingTillDate)}`
                          : p.pendingTillDate < -0.004
                            ? `Excess ₹${money(Math.abs(p.pendingTillDate))}`
                            : 'Settled (₹0)'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                    Cash Box Ledger ({bounds.label}: ₹{money(boxSummary.totalBoxReceivedInPeriod)})
                  </span>
                </div>
                {filteredBoxEntries.length === 0 ? (
                  <div className="rt-card text-center py-6 text-xs text-slate-500">
                    No Cash Box entries in {bounds.label}.
                  </div>
                ) : (
                  filteredBoxEntries.map((ce) => (
                    <div key={ce.id} className="rt-card space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                ce.sourceType === 'salesman'
                                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {ce.sourceType === 'salesman' ? 'Salesman' : 'Other'}
                            </span>
                            <span className="text-xs font-extrabold text-slate-900">{ce.sourceName}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 break-words">
                            {ce.date}
                            {ce.note ? ` · ${ce.note}` : ''}
                          </div>
                        </div>
                        <span className="text-sm font-black tabular-nums text-emerald-700 shrink-0">
                          +₹{money(ce.amount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => openBoxEditModal(ce)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Pencil size={11} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setBoxToDelete(ce)}
                          className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {reverseModal}
        {deleteBoxModal}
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
              <Landmark className="w-6 h-6 text-emerald-700 shrink-0" />
              <span>Cash Book &amp; Bank Register</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Track bank deposits, withdrawals, owner capital &amp; drawings, plus live Cash &amp; Bank balances.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openCreateModal('bank_deposit')}
              className="min-h-[42px] px-3.5 rounded-xl border border-sky-200 bg-sky-50 text-sky-900 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 hover:bg-sky-100 cursor-pointer"
            >
              <ArrowLeftRight size={15} />
              Bank Deposit
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('owner_capital_in')}
              className="min-h-[42px] px-4 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm hover:bg-slate-800 cursor-pointer"
            >
              <Plus size={16} />
              Add Entry
            </button>
          </div>
        </div>

        {/* Live Balances Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div data-card-tone="received" className="rounded-2xl border p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-emerald-800">Cash in Hand</span>
              <Banknote size={16} className="text-emerald-700" />
            </div>
            <div className="mt-1 text-2xl font-black tabular-nums text-emerald-900">
              ₹{money(summary.cashBalance)}
            </div>
            <div className="text-[11px] text-emerald-900/75 mt-1">
              Opening ₹{money(summary.openingCash)} · Cash Receipts ₹{money(summary.customerCashIntoOfficeInPeriod)}
            </div>
          </div>

          <div data-card-tone="sales" className="rounded-2xl border p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-sky-900">Bank Balance</span>
              <Building size={16} className="text-sky-700" />
            </div>
            <div className="mt-1 text-2xl font-black tabular-nums text-sky-900">
              ₹{money(summary.bankBalance)}
            </div>
            <div className="text-[11px] text-sky-900/75 mt-1">
              Opening ₹{money(summary.openingBank)} · Bank Receipts ₹{money(summary.customerBankInPeriod)}
            </div>
          </div>

          <div data-card-tone="neutral" className="rounded-2xl border p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-600">Deposited ({bounds.label})</span>
              <ArrowUpRight size={16} className="text-slate-600" />
            </div>
            <div className="mt-1 text-2xl font-black tabular-nums text-slate-900">
              ₹{money(summary.cashDepositedToBankInPeriod)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Withdrawn: ₹{money(summary.cashWithdrawnFromBankInPeriod)}
            </div>
          </div>

          <div data-card-tone="profit" className="rounded-2xl border p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-purple-900">Owner Investment</span>
              <Wallet size={16} className="text-purple-700" />
            </div>
            <div className="mt-1 text-2xl font-black tabular-nums text-purple-900">
              ₹{money(summary.ownerInvestment)}
            </div>
            <div className="text-[11px] text-purple-900/75 mt-1">
              Capital In ₹{money(summary.ownerCapitalInPeriod)} · Drawings ₹{money(summary.ownerDrawingsInPeriod)}
            </div>
          </div>
        </div>

        {summary.creditedToSuppliersTotal > 0.004 && (
          <div className="rounded-xl border border-teal-200 bg-teal-50/80 px-3.5 py-2.5 text-xs text-teal-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Supplier Credit Notes:</strong> ₹{money(summary.creditedToSuppliersTotal)} settled credit note(s) adjust linked GRNs in Supplier Ledger &amp; Supplier Payables (no cash/bank outflow).
            </span>
          </div>
        )}

        {/* Period + Sub-Tabs + Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Period">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7days', label: 'Last 7 Days' },
                { id: 'month', label: 'This Month' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={period === p.id}
                onClick={() => setPeriod(p.id)}
                className={`px-3.5 py-2 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                  period === p.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl">
            {(
              [
                { id: 'entries', label: `Cash Book Entries (${filteredEntries.length})` },
                { id: 'cash_ledger', label: `Cash Movements (${summary.cashMovementsInPeriod.length})` },
                { id: 'bank_ledger', label: `Bank Movements (${summary.bankMovementsInPeriod.length})` },
                { id: 'cash_box', label: `Cash Box (${boxSummary.entriesInPeriod.length})` },
              ] as const
            ).map((tb) => (
              <button
                key={tb.id}
                type="button"
                aria-pressed={viewTab === tb.id}
                onClick={() => setViewTab(tb.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  viewTab === tb.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search & Kind/Account filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search note, entry kind, or amount..."
              className="w-full min-h-[42px] pl-10 pr-8 rounded-xl border border-slate-200 bg-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 cursor-pointer"
              >
                <X size={15} />
              </button>
            )}
          </div>

          {viewTab === 'entries' && (
            <>
              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value as 'all' | CashAccount)}
                className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                aria-label="Filter by account"
              >
                <option value="all">All Accounts</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank</option>
              </select>
              <select
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as 'all' | CashBookKind)}
                className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                aria-label="Filter by entry kind"
              >
                <option value="all">All Entry Types</option>
                {ALL_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_META[k].label}
                  </option>
                ))}
              </select>
            </>
          )}
          {viewTab === 'cash_box' && (
            <>
              <select
                value={boxSourceFilter}
                onChange={(e) => setBoxSourceFilter(e.target.value as 'all' | CashBoxSourceType)}
                className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                aria-label="Filter cash box by source"
              >
                <option value="all">All Sources</option>
                <option value="salesman">Salesmen Only</option>
                <option value="other">Other / Office Only</option>
              </select>
              <button
                type="button"
                onClick={() => openBoxCreateModal()}
                className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Plus size={15} />
                Log Cash Box Receipt
              </button>
            </>
          )}
        </div>

        {/* Main list */}
        {viewTab === 'entries' ? (
          filteredEntries.length === 0 ? (
            <div data-card-tone="neutral" className="rounded-3xl border border-dashed p-12 text-center">
              <p className="text-sm font-bold text-slate-800">No Cash Book entries for {bounds.label}</p>
              <p className="text-xs text-slate-500 mt-1">
                Use &ldquo;Bank Deposit&rdquo; or &ldquo;Add Entry&rdquo; to record cash deposits, withdrawals, owner capital, or drawings.
              </p>
              <button
                type="button"
                onClick={() => openCreateModal('bank_deposit')}
                className="mt-4 px-4 py-2 rounded-full bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                + Record Cash Book Entry
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden shadow-xs">
              {filteredEntries.map((ce) => {
                const isRevRow = isCashBookReversal(ce);
                const isReversedOrig = !isRevRow && reversedIds.has(String(ce.id));
                const meta = KIND_META[ce.kind];
                return (
                  <div
                    key={ce.id}
                    className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm ${
                      isRevRow || isReversedOrig ? 'bg-slate-50 opacity-75' : 'bg-white'
                    } ${highlightedEntryId === String(ce.id) ? 'ring-2 ring-inset ring-sky-500 bg-sky-50/40' : ''}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2.5 py-0.5 rounded-full border text-xs font-bold ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                        <span className="text-xs font-bold uppercase text-slate-500">
                          {ce.kind === 'bank_deposit'
                            ? 'Cash → Bank'
                            : ce.kind === 'bank_withdrawal'
                              ? 'Bank → Cash'
                              : ce.account}
                        </span>
                        {isRevRow && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                            Reversal
                          </span>
                        )}
                        {isReversedOrig && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-xs font-bold">
                            Reversed
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        {ce.date}
                        {ce.note ? ` · ${ce.note}` : ''}
                        {ce.recordedBy ? ` · By ${ce.recordedBy}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-base font-black tabular-nums text-slate-900">
                        ₹{money(ce.amount)}
                      </span>
                      {!isRevRow && !isReversedOrig && (
                        <button
                          type="button"
                          onClick={() => setEntryToReverse(ce)}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw size={12} />
                          Reverse
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : viewTab === 'cash_box' ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>Temporary Cash Box Tracking:</strong> Linked only to <strong>Money Received Till Date</strong> for reference. Manual entries here do not alter Cash in Hand, Bank Balance, Trips, Bills, or Customer Ledger.
              </span>
            </div>

            {/* Cash Box 3-Card Reconciliation Summary */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Money Received Till Date</span>
                  <Banknote size={16} className="text-slate-600" />
                </div>
                <div className="mt-1 text-2xl font-black tabular-nums text-slate-900">
                  ₹{money(boxSummary.totalAppCashTillDate)}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Linked read-only from customer cash receipts ({bounds.label}: ₹{money(boxSummary.totalAppCashInPeriod)})
                </div>
              </div>

              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-emerald-800">Cash Box Logged (Till Date)</span>
                  <Inbox size={16} className="text-emerald-700" />
                </div>
                <div className="mt-1 text-2xl font-black tabular-nums text-emerald-900">
                  ₹{money(boxSummary.totalBoxReceivedTillDate)}
                </div>
                <div className="text-[11px] text-emerald-900/75 mt-1">
                  Manual entries in {bounds.label}: ₹{money(boxSummary.totalBoxReceivedInPeriod)}
                </div>
              </div>

              <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-amber-900">Pending Receipt (Till Date)</span>
                  <UserCheck size={16} className="text-amber-700" />
                </div>
                <div
                  className={`mt-1 text-2xl font-black tabular-nums ${
                    boxSummary.totalPendingTillDate > 0.004
                      ? 'text-amber-800'
                      : boxSummary.totalPendingTillDate < -0.004
                        ? 'text-sky-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {boxSummary.totalPendingTillDate < -0.004
                    ? `Excess ₹${money(Math.abs(boxSummary.totalPendingTillDate))}`
                    : `₹${money(Math.max(0, boxSummary.totalPendingTillDate))}`}
                </div>
                <div className="text-[11px] text-amber-900/75 mt-1">
                  Money Received Till Date − Cash Box Logged
                </div>
              </div>
            </div>

            {/* Pending by Salesman & Other */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-black text-slate-900">Pending Receipt by Salesman &amp; Other</h2>
                  <p className="text-xs text-slate-500">
                    Cumulative customer cash till date vs. manual Cash Box receipts
                  </p>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {boxSummary.people.map((p) => (
                  <div
                    key={p.key}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{p.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                            p.sourceType === 'salesman'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {p.sourceType === 'salesman' ? 'Salesman' : 'Other / Office'}
                        </span>
                        {p.phone && <span className="text-xs text-slate-400">{p.phone}</span>}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        App Cash Till Date: <strong>₹{money(p.appReceivedTillDate)}</strong> · In Cash Box: <strong>₹{money(p.boxReceivedTillDate)}</strong>
                        {p.lastBoxDate ? ` · Last logged ${p.lastBoxDate}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="text-[10px] font-bold uppercase text-slate-400">Pending</div>
                        <div
                          className={`text-sm font-black tabular-nums ${
                            p.pendingTillDate > 0.004
                              ? 'text-amber-700'
                              : p.pendingTillDate < -0.004
                                ? 'text-sky-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {p.pendingTillDate > 0.004
                            ? `₹${money(p.pendingTillDate)}`
                            : p.pendingTillDate < -0.004
                              ? `Excess ₹${money(Math.abs(p.pendingTillDate))}`
                              : 'Settled (₹0)'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openBoxCreateModal(p)}
                        className="px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold cursor-pointer"
                      >
                        + Log Cash
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Manual Cash Box Entries List */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    Manual Cash Box Received Ledger ({bounds.label})
                  </h2>
                  <p className="text-xs text-slate-500">
                    {filteredBoxEntries.length} {filteredBoxEntries.length === 1 ? 'entry' : 'entries'} · Period total: ₹
                    {money(filteredBoxEntries.reduce((s, e) => s + (Number(e.amount) || 0), 0))}
                  </p>
                </div>
              </div>
              {filteredBoxEntries.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 space-y-2">
                  <p>No Cash Box receipts logged in {bounds.label}.</p>
                  <button
                    type="button"
                    onClick={() => openBoxCreateModal()}
                    className="px-4 py-2 rounded-full bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                  >
                    + Log Cash Box Receipt
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredBoxEntries.map((ce) => (
                    <div
                      key={ce.id}
                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-full border text-xs font-bold ${
                              ce.sourceType === 'salesman'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {ce.sourceType === 'salesman' ? 'Salesman' : 'Other'}
                          </span>
                          <span className="font-bold text-slate-900">{ce.sourceName}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          {ce.date}
                          {ce.note ? ` · ${ce.note}` : ''}
                          {ce.recordedBy ? ` · By ${ce.recordedBy}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-base font-black tabular-nums text-emerald-700">
                          +₹{money(ce.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => openBoxEditModal(ce)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil size={12} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setBoxToDelete(ce)}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden shadow-xs">
            {(() => {
              const rows = filteredDrill(
                viewTab === 'cash_ledger'
                  ? summary.cashMovementsInPeriod
                  : summary.bankMovementsInPeriod,
              );
              if (rows.length === 0) {
                return (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No {viewTab === 'cash_ledger' ? 'cash' : 'bank'} movements in {bounds.label}.
                  </div>
                );
              }
              return rows.map((m) => (
                <div key={m.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900">{m.label}</div>
                    <div className="text-xs text-slate-500">
                      {m.date}
                      {m.sublabel ? ` · ${m.sublabel}` : ''}
                    </div>
                  </div>
                  <span
                    className={`font-black tabular-nums shrink-0 ${
                      m.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {m.amount >= 0 ? `+₹${money(m.amount)}` : `-₹${money(Math.abs(m.amount))}`}
                  </span>
                </div>
              ));
            })()}
          </div>
        )}
      </div>

      {/* Desktop Create Modal */}
      {showForm && (
        <BodyPortal>
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cb-modal-title"
          onClick={() => setShowForm(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl shadow-2xl border-2 bg-white overflow-hidden"
            style={{ borderColor: palette.line }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-5 py-4 flex items-center justify-between text-white"
              style={{ backgroundColor: palette.navy }}
            >
              <div className="flex items-center gap-2">
                <Landmark size={20} className="text-amber-300" />
                <h2 id="cb-modal-title" className="font-bold text-base sm:text-lg text-white">
                  Add Cash Book Entry
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="Close dialog"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveEntry} className="p-5 space-y-5">
              {renderFormFields()}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer shadow-xs"
                >
                  Save Entry
                </button>
              </div>
            </form>
          </div>
        </div>
        </BodyPortal>
      )}

      {/* Desktop Cash Box Entry Modal */}
      {showBoxForm && (
        <BodyPortal>
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbox-modal-title"
          onClick={() => {
            setShowBoxForm(false);
            setEditingBoxEntry(null);
          }}
        >
          <div
            className="w-full max-w-xl rounded-2xl shadow-2xl border-2 bg-white overflow-hidden"
            style={{ borderColor: palette.line }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-5 py-4 flex items-center justify-between text-white"
              style={{ backgroundColor: palette.navy }}
            >
              <div className="flex items-center gap-2">
                <Inbox size={20} className="text-amber-300" />
                <h2 id="cbox-modal-title" className="font-bold text-base sm:text-lg text-white">
                  {editingBoxEntry ? 'Edit Cash Box Receipt' : 'Log Cash Box Receipt'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowBoxForm(false);
                  setEditingBoxEntry(null);
                }}
                className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="Close dialog"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveBoxEntry} className="p-5 space-y-5">
              {renderBoxFormFields()}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setShowBoxForm(false);
                    setEditingBoxEntry(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer shadow-xs"
                >
                  {editingBoxEntry ? 'Update Entry' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </BodyPortal>
      )}

      {reverseModal}
      {deleteBoxModal}
    </div>
  );
};

export default CashBookView;
