import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  Building2,
  ChevronRight,
  Info,
  Landmark,
  Package,
  Scale,
  Settings2,
  Users,
  X,
} from 'lucide-react';
import { useLedger } from '../../../context/LedgerContext';
import type { TabId } from '../../../types';
import { money } from '../../../utils/billing';
import { billBalance } from '../../../utils/salesReturns';
import { liveCashEntries, summarizeCashAndInvestment } from '../../../utils/cashBook';
import {
  computeSupplierLedger,
  grnEffectiveDate,
  liveSupplierPayments,
  round2,
} from '../../../utils/supplierLedger';
import { downloadPdf, downloadXlsx, fileStamp } from '../../../utils/reportDownload';
import { ReportDownloadButtons } from '../../common/ReportDownloadButtons';
import { ExplainBox, ReportExplainModal, ReportTitleBar, reportCard } from './ReportKit';
import { HeroCard, MiniStat, PhoneDownloadBar, RowCard, rs } from './mobile/PhoneKit';
import { MobileReportTopBar } from './mobile/MobileReportContext';
import { BodyPortal } from '../../ui';

export interface InvestmentAndCashReportProps {
  periodLabel: string;
  periodStart?: string;
  periodEnd?: string;
  onNavigateTab?: (tab: TabId) => void;
}

type DrillTopic =
  | 'purchased'
  | 'paid_suppliers'
  | 'due_suppliers'
  | 'bank_deposits'
  | 'opening_balances'
  | 'cash_balance'
  | 'bank_balance'
  | 'stock_value'
  | 'customer_receivables'
  | 'owner_investment';

const fmtRs = (n: number): string => {
  const v = round2(Number(n) || 0);
  return v < -0.004 ? `−₹${money(Math.abs(v))}` : `₹${money(v)}`;
};

export const InvestmentAndCashReport: React.FC<InvestmentAndCashReportProps> = ({
  periodLabel,
  periodStart,
  periodEnd,
  onNavigateTab,
}) => {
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
    grns,
    products,
    remainingStock,
    existingCustomers,
    currentRole,
    setTab,
  } = useLedger();

  const [drill, setDrill] = useState<DrillTopic | null>(null);
  const [explainOpen, setExplainOpen] = useState(false);

  const navigateTab = onNavigateTab || setTab;

  const openOpeningSettings = () => {
    try {
      sessionStorage.setItem('hh_settings_section', 'opening');
    } catch {
      /* ignore sessionStorage restrictions */
    }
    navigateTab('settings');
  };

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
        periodStart,
        periodEnd,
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
      periodStart,
      periodEnd,
    ],
  );

  const supplierLedger = useMemo(
    () =>
      computeSupplierLedger({
        grns,
        supplierPayments,
        supplierCreditNotes,
        openingPosition: orgProfile,
        asOfDate: periodEnd,
        periodStart,
        periodEnd,
      }),
    [grns, supplierPayments, supplierCreditNotes, orgProfile, periodStart, periodEnd],
  );

  // Drill-down datasets
  const purchasedGrnsDrill = useMemo(() => {
    const out: {
      id: string;
      grnNumber: string;
      invoiceNo: string;
      date: string;
      supplierName: string;
      grandTotal: number;
      paid: number;
      credited: number;
      due: number;
      status: string;
      stockPosted: boolean;
      inPeriod: boolean;
    }[] = [];

    for (const sup of supplierLedger.suppliers) {
      for (const r of sup.grns) {
        if (r.isPreOpening) continue;
        const inP =
          (!periodStart || !r.grnDate || r.grnDate >= periodStart) &&
          (!periodEnd || !r.grnDate || r.grnDate <= periodEnd);
        out.push({
          id: r.grn.id,
          grnNumber: r.grn.grnNumber || r.grn.id,
          invoiceNo: r.grn.invoiceNo || '',
          date: r.grnDate,
          supplierName: sup.supplierName,
          grandTotal: r.grandTotal,
          paid: r.paid,
          credited: r.credited,
          due: r.due,
          status: r.status,
          stockPosted: r.grn.stockPosted !== false,
          inPeriod: inP,
        });
      }
    }
    return out.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [supplierLedger.suppliers, periodStart, periodEnd]);

  const liveSupplierPaysDrill = useMemo(() => {
    const openDate = String(orgProfile?.openingDate || '').slice(0, 10);
    return liveSupplierPayments(supplierPayments)
      .filter((p) => {
        const d = String(p.date || p.createdAt || '').slice(0, 10);
        if (openDate && d && d < openDate) return false;
        if (periodEnd && d && d > periodEnd) return false;
        return true;
      })
      .map((p) => {
        const d = String(p.date || p.createdAt || '').slice(0, 10);
        const inP = (!periodStart || !d || d >= periodStart) && (!periodEnd || !d || d <= periodEnd);
        return { ...p, payDate: d, inPeriod: inP };
      })
      .sort((a, b) => b.payDate.localeCompare(a.payDate));
  }, [supplierPayments, orgProfile?.openingDate, periodStart, periodEnd]);

  const bankTransfersDrill = useMemo(() => {
    const openDate = String(orgProfile?.openingDate || '').slice(0, 10);
    return liveCashEntries(cashEntries)
      .filter((e) => {
        if (e.kind !== 'bank_deposit' && e.kind !== 'bank_withdrawal') return false;
        const d = String(e.date || e.createdAt || '').slice(0, 10);
        if (openDate && d && d < openDate) return false;
        if (periodStart && d && d < periodStart) return false;
        if (periodEnd && d && d > periodEnd) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [cashEntries, orgProfile?.openingDate, periodStart, periodEnd]);

  const ownerCapitalDrill = useMemo(() => {
    const openDate = String(orgProfile?.openingDate || '').slice(0, 10);
    return liveCashEntries(cashEntries)
      .filter((e) => {
        if (e.kind !== 'owner_capital_in' && e.kind !== 'owner_drawing') return false;
        const d = String(e.date || e.createdAt || '').slice(0, 10);
        if (openDate && d && d < openDate) return false;
        if (periodEnd && d && d > periodEnd) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [cashEntries, orgProfile?.openingDate, periodEnd]);

  const stockItemsDrill = useMemo(() => {
    return (products || [])
      .map((p) => {
        const qty = Math.max(0, remainingStock(p.id));
        const unitCost = p.effectiveCost || p.cost || 0;
        const value = round2(qty * unitCost);
        return {
          id: p.id,
          name: p.name,
          qty,
          unitCost: round2(unitCost),
          value,
        };
      })
      .filter((r) => r.qty > 0 || r.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [products, remainingStock]);

  const receivablesDrill = useMemo(() => {
    if (existingCustomers && existingCustomers.length > 0) {
      return existingCustomers
        .filter((c) => (Number(c.balanceDue) || 0) > 0.004)
        .map((c) => ({
          id: String(c.id || c.name),
          name: c.name,
          phone: c.phone || '',
          beat: c.city || c.address || '',
          due: round2(Number(c.balanceDue) || 0),
        }))
        .sort((a, b) => b.due - a.due);
    }
    const map = new Map<string, { id: string; name: string; phone: string; beat: string; due: number }>();
    for (const b of bills || []) {
      if (b.status === 'cancelled' || (b as { cancelled?: boolean }).cancelled) continue;
      const bal = Math.max(0, billBalance(b));
      if (bal <= 0.004) continue;
      const key = (b.retailer || 'Customer').trim().toLowerCase();
      const prev = map.get(key) || {
        id: key,
        name: b.retailer || 'Customer',
        phone: b.phone || '',
        beat: b.vehicle || '',
        due: 0,
      };
      prev.due = round2(prev.due + bal);
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.due - a.due);
  }, [existingCustomers, bills]);

  const openingDueRows = useMemo(() => {
    return Object.entries(orgProfile?.supplierOpeningDues || {})
      .map(([name, amt]) => ({ name, amount: round2(Math.max(0, Number(amt) || 0)) }))
      .filter((r) => r.amount > 0)
      .sort((a, b) => b.amount - a.amount);
  }, [orgProfile?.supplierOpeningDues]);

  if (currentRole === 'salesman') {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center text-sm font-semibold text-amber-900">
        Owner / Admin access only. Investment &amp; Cash details are hidden for salesman logins.
      </div>
    );
  }

  const netVarianceFromInvestment = round2(summary.businessPosition - summary.ownerInvestment);
  const netAssets = round2(
    summary.cashBalance + summary.bankBalance + summary.stockValue + summary.customerReceivables,
  );
  const shopName = orgProfile?.name || 'Hydrate Hub';

  // Exports
  const summaryRows: (string | number)[][] = [
    ['Opening Date', summary.openingDate || 'All history', ''],
    ['Opening Cash in Hand', summary.openingCash, ''],
    ['Opening Bank Balance', summary.openingBank, ''],
    ['Opening Stock Value (reference)', summary.openingStockValue, ''],
    ['Opening Supplier Dues', summary.openingSupplierDues, ''],
    ['Opening Owner Capital', summary.openingCapital, ''],
    ['Total Purchased (since opening)', summary.purchasedTotal, `In period: ${summary.purchasedInPeriod}`],
    ['Paid to Suppliers (since opening)', summary.paidToSuppliersTotal, `In period: ${summary.paidToSuppliersInPeriod}`],
    ['Supplier Credit Notes Settled (since opening)', summary.creditedToSuppliersTotal, `In period: ${summary.creditedToSuppliersInPeriod}`],
    ['Still Due to Suppliers', summary.supplierPayables, `Advance pool: ${summary.supplierAdvances}`],
    ['Cash Deposited to Bank (period)', summary.cashDepositedToBankInPeriod, `Withdrawn: ${summary.cashWithdrawnFromBankInPeriod}`],
    ['Live Cash in Hand', summary.cashBalance, ''],
    ['Live Bank Balance', summary.bankBalance, ''],
    ['Current Stock Value (at cost)', summary.stockValue, ''],
    ['Customer Receivables', summary.customerReceivables, ''],
    ['Net Business Position', summary.businessPosition, 'Cash + Bank + Stock + Receivables - Payables'],
    ['Owner Invested Position', summary.ownerInvestment, 'Opening Capital + Capital In - Drawings'],
    ['Net Growth / Retained Position', netVarianceFromInvestment, 'Business Position - Owner Investment'],
  ];

  const exportExcel = () =>
    downloadXlsx(`investment-cash-${fileStamp()}.xlsx`, [
      {
        name: 'Position Summary',
        header: ['Metric', 'Amount (Rs)', 'Notes'],
        rows: summaryRows,
      },
      {
        name: 'Supplier Payables',
        header: ['Supplier', 'Opening Due (Rs)', 'Purchased (Rs)', 'Paid (Rs)', 'Credits CN (Rs)', 'Due Now (Rs)', 'Advance (Rs)'],
        rows: supplierLedger.suppliers.map((s) => [
          s.supplierName,
          s.openingDue,
          s.purchasedTotal,
          s.paidTotal,
          s.creditedTotal,
          s.due,
          s.advance,
        ]),
        total: [
          'Total',
          supplierLedger.totalOpeningDue,
          supplierLedger.totalPurchased,
          supplierLedger.totalPaid,
          supplierLedger.totalCredited,
          supplierLedger.totalDue,
          supplierLedger.totalAdvance,
        ],
      },
      {
        name: 'Cash Movements',
        header: ['Date', 'Particulars', 'Detail', 'Amount (Rs)'],
        rows: summary.allCashMovementsAsOf.map((m) => [m.date, m.label, m.sublabel || '', m.amount]),
      },
      {
        name: 'Bank Movements',
        header: ['Date', 'Particulars', 'Detail', 'Amount (Rs)'],
        rows: summary.allBankMovementsAsOf.map((m) => [m.date, m.label, m.sublabel || '', m.amount]),
      },
    ]);

  const exportPdf = () =>
    downloadPdf({
      filename: `investment-cash-${fileStamp()}.pdf`,
      title: 'Investment, Cash & Supplier Position',
      subtitle: [shopName, `Period: ${periodLabel}`],
      sections: [
        {
          title: 'Position & Balance Summary',
          header: ['Line Item', 'Amount (Rs.)', 'Notes'],
          rows: summaryRows.map(([k, v, n]) => [k, typeof v === 'number' ? money(v) : v, n]),
          rightAlign: [1],
        },
        {
          title: 'Supplier Payables Breakdown',
          header: ['Supplier', 'Opening', 'Purchased', 'Paid', 'Credits (CN)', 'Due Now'],
          rows: supplierLedger.suppliers.map((s) => [
            s.supplierName,
            money(s.openingDue),
            money(s.purchasedTotal),
            money(s.paidTotal),
            money(s.creditedTotal),
            money(s.due),
          ]),
          total: [
            'Total',
            money(supplierLedger.totalOpeningDue),
            money(supplierLedger.totalPurchased),
            money(supplierLedger.totalPaid),
            money(supplierLedger.totalCredited),
            money(supplierLedger.totalDue),
          ],
          rightAlign: [1, 2, 3, 4, 5],
        },
      ],
    });

  const shareProps = {
    reportTitle: 'Investment & Cash Position',
    summaryMetrics: [
      { label: 'Net Business Position', value: fmtRs(summary.businessPosition) },
      { label: 'Owner Investment', value: fmtRs(summary.ownerInvestment) },
      { label: 'Cash in Hand', value: fmtRs(summary.cashBalance) },
      { label: 'Bank Balance', value: fmtRs(summary.bankBalance) },
      { label: 'Still Due to Suppliers', value: fmtRs(summary.supplierPayables) },
    ],
    sheets: [
      {
        name: 'Position Summary',
        header: ['Metric', 'Amount (Rs)', 'Notes'],
        rows: summaryRows,
      },
      {
        name: 'Supplier Payables',
        header: ['Supplier', 'Opening Due (Rs)', 'Purchased (Rs)', 'Paid (Rs)', 'Due Now (Rs)'],
        rows: supplierLedger.suppliers.map((s) => [
          s.supplierName,
          s.openingDue,
          s.purchasedTotal,
          s.paidTotal,
          s.due,
        ]),
      },
    ],
    pdfSections: [
      {
        title: 'Position Summary',
        header: ['Line Item', 'Amount (Rs.)', 'Notes'],
        rows: summaryRows.map(([k, v, n]) => [k, typeof v === 'number' ? money(v) : v, n]),
        rightAlign: [1],
      },
    ],
  };

  const whatsappSummaryText =
    `📊 *${shopName} · Investment & Cash (${periodLabel})*\n` +
    `• Cash in Hand: ${fmtRs(summary.cashBalance)}\n` +
    `• Bank Balance: ${fmtRs(summary.bankBalance)}\n` +
    `• Stock Value: ${fmtRs(summary.stockValue)}\n` +
    `• Customer Receivables: ${fmtRs(summary.customerReceivables)}\n` +
    `• Due to Suppliers: ${fmtRs(summary.supplierPayables)}\n` +
    `• Net Business Position: ${fmtRs(summary.businessPosition)}\n` +
    `• Owner Investment: ${fmtRs(summary.ownerInvestment)}`;

  const drillTitle = (topic: DrillTopic): string => {
    switch (topic) {
      case 'purchased':
        return 'GRN Purchases Breakdown';
      case 'paid_suppliers':
        return 'Payments to Suppliers';
      case 'due_suppliers':
        return 'Supplier Payables Breakdown';
      case 'bank_deposits':
        return 'Bank Deposits & Withdrawals';
      case 'opening_balances':
        return 'Opening Balances';
      case 'cash_balance':
        return 'Cash in Hand Ledger';
      case 'bank_balance':
        return 'Bank Balance Ledger';
      case 'stock_value':
        return 'Current Stock Valuation';
      case 'customer_receivables':
        return 'Customer Receivables';
      case 'owner_investment':
        return 'Owner Investment & Drawings';
    }
  };

  return (
    <>
      {/* ============================ PHONE (< md) ============================ */}
      <div className="md:hidden space-y-3" id="report-investment-cash-phone">
        <MobileReportTopBar
          title="Investment & Cash"
          sub={summary.openingDate ? `Since ${summary.openingDate} · ${periodLabel}` : periodLabel}
          showPeriod
          shareProps={shareProps}
        />

        <HeroCard
          tone={summary.businessPosition >= 0 ? 'navy' : 'red'}
          label="Net business position"
          value={rs(summary.businessPosition)}
          negative={summary.businessPosition < 0}
          action={
            <button
              type="button"
              onClick={() => setExplainOpen(true)}
              className="px-2.5 py-1 rounded-full bg-white/15 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Info size={12} /> Formula
            </button>
          }
        >
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => setDrill('owner_investment')}
              className="text-left rounded-2xl bg-white/12 px-3 py-2 cursor-pointer active:bg-white/20"
            >
              <div className="text-[11px] font-semibold text-white/75">Owner invested</div>
              <div className="text-base font-extrabold text-white tabular-nums mt-0.5">
                {rs(summary.ownerInvestment)}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setDrill('opening_balances')}
              className="text-left rounded-2xl bg-white/12 px-3 py-2 cursor-pointer active:bg-white/20"
            >
              <div className="text-[11px] font-semibold text-white/75">Surplus vs invested</div>
              <div
                className={`text-base font-extrabold tabular-nums mt-0.5 ${
                  netVarianceFromInvestment >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {netVarianceFromInvestment >= 0 ? '+' : ''}
                {rs(netVarianceFromInvestment)}
              </div>
            </button>
          </div>
        </HeroCard>

        {/* Cash & Bank clickable cards */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setDrill('cash_balance')}
            className="text-left cursor-pointer active:scale-[0.99] transition-transform"
          >
            <RowCard tone="received" className="p-3.5">
              <div className="flex items-center justify-between gap-1 text-xs font-bold text-emerald-800">
                <span className="inline-flex items-center gap-1">
                  <Banknote size={14} /> Cash in hand
                </span>
                <ChevronRight size={14} />
              </div>
              <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-1">
                {rs(summary.cashBalance)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">Tap for cash log</div>
            </RowCard>
          </button>

          <button
            type="button"
            onClick={() => setDrill('bank_balance')}
            className="text-left cursor-pointer active:scale-[0.99] transition-transform"
          >
            <RowCard tone="sales" className="p-3.5">
              <div className="flex items-center justify-between gap-1 text-xs font-bold text-blue-800">
                <span className="inline-flex items-center gap-1">
                  <Landmark size={14} /> Bank balance
                </span>
                <ChevronRight size={14} />
              </div>
              <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-1">
                {rs(summary.bankBalance)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">Tap for bank log</div>
            </RowCard>
          </button>
        </div>

        {/* Supplier Payables & Purchases */}
        <RowCard tone="warning" className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              Suppliers &amp; Bank Transfers
            </div>
            <span className="text-[11px] font-semibold text-slate-500">Tap any figure</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDrill('purchased')}
              className="text-left cursor-pointer active:opacity-80"
            >
              <MiniStat label="Total purchased" value={rs(summary.purchasedTotal)} />
            </button>
            <button
              type="button"
              onClick={() => setDrill('paid_suppliers')}
              className="text-left cursor-pointer active:opacity-80"
            >
              <MiniStat label="Paid to suppliers" value={rs(summary.paidToSuppliersTotal)} tone="green" />
            </button>
            <button
              type="button"
              onClick={() => setDrill('due_suppliers')}
              className="text-left cursor-pointer active:opacity-80"
            >
              <MiniStat label="Still due" value={rs(summary.supplierPayables)} tone="red" />
            </button>
            <button
              type="button"
              onClick={() => setDrill('bank_deposits')}
              className="text-left cursor-pointer active:opacity-80"
            >
              <MiniStat label="Deposited to bank" value={rs(summary.cashDepositedToBankInPeriod)} tone="amber" />
            </button>
          </div>
        </RowCard>

        {/* Balance Sheet Components */}
        <section className="rt-rep-card divide-y divide-[var(--divider)] overflow-hidden">
          {[
            {
              topic: 'opening_balances' as DrillTopic,
              label: 'Opening balances',
              sub: summary.openingDate ? `Cutover: ${summary.openingDate}` : 'No cutover date set',
              value: `Cash ${rs(summary.openingCash)} · Bank ${rs(summary.openingBank)}`,
              tone: 'text-slate-900',
            },
            {
              topic: 'stock_value' as DrillTopic,
              label: 'Stock value (at cost)',
              sub: `${stockItemsDrill.length} products in stock`,
              value: rs(summary.stockValue),
              tone: 'text-slate-900',
            },
            {
              topic: 'customer_receivables' as DrillTopic,
              label: 'Customer receivables',
              sub: `${receivablesDrill.length} parties with due`,
              value: rs(summary.customerReceivables),
              tone: 'text-emerald-700',
            },
            {
              topic: 'due_suppliers' as DrillTopic,
              label: 'Supplier payables',
              sub: `${supplierLedger.suppliers.filter((s) => s.due > 0).length} suppliers unpaid`,
              value: `−${rs(summary.supplierPayables)}`,
              tone: 'text-rose-700',
            },
            {
              topic: 'owner_investment' as DrillTopic,
              label: "Owner's invested position",
              sub: `Open ${rs(summary.openingCapital)} + In − Drawings`,
              value: rs(summary.ownerInvestment),
              tone: 'text-violet-700',
            },
          ].map((row) => (
            <button
              key={row.topic}
              type="button"
              onClick={() => setDrill(row.topic)}
              className="w-full min-h-[54px] px-3.5 py-3 flex items-center justify-between gap-3 text-left active:bg-slate-50 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-bold text-[var(--text)]">{row.label}</div>
                <div className="text-xs text-[var(--text-2)] truncate">{row.sub}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className={`text-[13.5px] font-extrabold tabular-nums ${row.tone}`}>
                  {row.value}
                </span>
                <ChevronRight size={15} className="text-slate-400" />
              </div>
            </button>
          ))}
        </section>

        {/* Quick Actions */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => navigateTab('supplierLedger')}
            className="min-h-[44px] px-2.5 py-2 rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-800 cursor-pointer active:bg-slate-50"
          >
            Supplier Ledger
          </button>
          <button
            type="button"
            onClick={() => navigateTab('cashBook')}
            className="min-h-[44px] px-2.5 py-2 rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-800 cursor-pointer active:bg-slate-50"
          >
            Cash Book
          </button>
          <button
            type="button"
            onClick={openOpeningSettings}
            className="min-h-[44px] px-2.5 py-2 rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-800 cursor-pointer active:bg-slate-50"
          >
            Opening Setup
          </button>
        </div>

        <PhoneDownloadBar onExcel={exportExcel} onPdf={exportPdf} />
      </div>

      {/* ======================= TABLET / DESKTOP ======================= */}
      <div className="hidden md:block space-y-4" id="report-investment-cash">
        <ReportTitleBar
          title="Investment, Cash & Supplier Position"
          sub={`${periodLabel}${summary.openingDate ? ` · Cutover date ${summary.openingDate}` : ' · All history'} · Click any card for itemized drill-down`}
          actions={
            <>
              <button
                type="button"
                onClick={() => navigateTab('supplierLedger')}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Building2 size={13} /> Supplier Ledger
              </button>
              <button
                type="button"
                onClick={() => navigateTab('cashBook')}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Landmark size={13} /> Cash Book
              </button>
              <button
                type="button"
                onClick={openOpeningSettings}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Settings2 size={13} /> Opening Balances
              </button>
              <ReportDownloadButtons
                onExcel={exportExcel}
                onPdf={exportPdf}
                reportTitle="Investment & Cash Position"
                whatsappText={whatsappSummaryText}
              />
            </>
          }
        />

        {/* Row 1: Purchase & Cash Flow KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setDrill('purchased')}
            className={`${reportCard} p-3.5 text-left hover:border-slate-300 hover:shadow-xs transition-all cursor-pointer group`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Total Purchased</span>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-slate-600" />
            </div>
            <div className="text-xl font-extrabold tabular-nums text-slate-900 mt-1">
              {fmtRs(summary.purchasedTotal)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Period ({periodLabel}): {fmtRs(summary.purchasedInPeriod)}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDrill('paid_suppliers')}
            className={`${reportCard} p-3.5 text-left hover:border-emerald-300 hover:shadow-xs transition-all cursor-pointer group`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Paid to Suppliers</span>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-emerald-700" />
            </div>
            <div className="text-xl font-extrabold tabular-nums text-emerald-700 mt-1">
              {fmtRs(summary.paidToSuppliersTotal)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Period: Cash {fmtRs(summary.paidToSuppliersCashInPeriod)} · Bank{' '}
              {fmtRs(summary.paidToSuppliersBankInPeriod)}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDrill('due_suppliers')}
            className={`${reportCard} p-3.5 text-left hover:border-rose-300 hover:shadow-xs transition-all cursor-pointer group`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Still Due to Suppliers</span>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-rose-700" />
            </div>
            <div className="text-xl font-extrabold tabular-nums text-rose-700 mt-1">
              {fmtRs(summary.supplierPayables)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {summary.supplierAdvances > 0
                ? `Supplier advance pool: ${fmtRs(summary.supplierAdvances)}`
                : `Includes opening due ${fmtRs(summary.openingSupplierDues)}`}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDrill('bank_deposits')}
            className={`${reportCard} p-3.5 text-left hover:border-sky-300 hover:shadow-xs transition-all cursor-pointer group`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Cash Deposited to Bank</span>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-sky-700" />
            </div>
            <div className="text-xl font-extrabold tabular-nums text-sky-700 mt-1">
              {fmtRs(summary.cashDepositedToBankInPeriod)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Withdrawn ({periodLabel}): {fmtRs(summary.cashWithdrawnFromBankInPeriod)}
            </div>
          </button>
        </div>

        {/* Row 2: Live Liquidity & Net Position KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setDrill('cash_balance')}
            className={`${reportCard} p-3.5 text-left hover:border-emerald-300 hover:shadow-xs transition-all cursor-pointer group`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Cash in Hand</span>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-emerald-700" />
            </div>
            <div
              className={`text-xl font-extrabold tabular-nums mt-1 ${
                summary.cashBalance >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {fmtRs(summary.cashBalance)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Opening {fmtRs(summary.openingCash)} · Cash receipts &amp; bank withdrawals
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDrill('bank_balance')}
            className={`${reportCard} p-3.5 text-left hover:border-blue-300 hover:shadow-xs transition-all cursor-pointer group`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Bank Balance</span>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-blue-700" />
            </div>
            <div
              className={`text-xl font-extrabold tabular-nums mt-1 ${
                summary.bankBalance >= 0 ? 'text-sky-700' : 'text-rose-700'
              }`}
            >
              {fmtRs(summary.bankBalance)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Opening {fmtRs(summary.openingBank)} · UPI / Bank / Deposits
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDrill('owner_investment')}
            className={`${reportCard} p-3.5 text-left hover:border-violet-300 hover:shadow-xs transition-all cursor-pointer group`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Owner&apos;s Invested Position</span>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-violet-700" />
            </div>
            <div className="text-xl font-extrabold tabular-nums text-violet-700 mt-1">
              {fmtRs(summary.ownerInvestment)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Opening cap {fmtRs(summary.openingCapital)} + Net capital
            </div>
          </button>

          <button
            type="button"
            onClick={() => setExplainOpen(true)}
            className={`${reportCard} p-3.5 text-left border-slate-900/15 bg-gradient-to-br from-slate-900 to-slate-800 text-white hover:shadow-md transition-all cursor-pointer`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-white/70">
              <span>Net Business Position</span>
              <Scale size={14} className="text-emerald-300" />
            </div>
            <div className="text-xl font-extrabold tabular-nums text-white mt-1">
              {fmtRs(summary.businessPosition)}
            </div>
            <div className="text-xs text-white/80 mt-0.5">
              vs Investment:{' '}
              <span className={netVarianceFromInvestment >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>
                {netVarianceFromInvestment >= 0 ? '+' : ''}
                {fmtRs(netVarianceFromInvestment)}
              </span>
            </div>
          </button>
        </div>

        {/* Period Flow Breakdown Line */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600">
          <span>
            Period flows ({periodLabel}): Cash Receipts {fmtRs(summary.customerCashIntoOfficeInPeriod)} · Bank Receipts{' '}
            {fmtRs(summary.customerBankInPeriod)} · Cash Expenses {fmtRs(summary.expensesCashInPeriod)} · Bank Expenses{' '}
            {fmtRs(summary.expensesBankInPeriod)}
          </span>
          <button
            type="button"
            onClick={() => setExplainOpen(true)}
            className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline cursor-pointer"
          >
            <Info size={13} aria-hidden="true" /> How is this calculated?
          </button>
        </div>

        {/* Two-column detailed reconciliation: Assets & Liabilities vs Opening & Owner Equity */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Assets & Payables Position */}
          <section className={`${reportCard} overflow-hidden`}>
            <div className="px-4 py-3 bg-[#faf8f5] border-b border-black/5 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Net Business Position Breakdown</h3>
                <p className="text-xs text-slate-500">Assets in hand minus supplier dues</p>
              </div>
              <span className="text-sm font-extrabold tabular-nums text-slate-900">
                {fmtRs(summary.businessPosition)}
              </span>
            </div>

            <div className="divide-y divide-black/5">
              {[
                {
                  topic: 'cash_balance' as DrillTopic,
                  icon: Banknote,
                  tone: 'text-emerald-700 bg-emerald-50',
                  label: 'Cash in Hand',
                  sub: 'Opening cash + customer cash receipts & bank withdrawals - cash payouts',
                  amount: summary.cashBalance,
                  amountClass: summary.cashBalance >= 0 ? 'text-emerald-700' : 'text-rose-700',
                },
                {
                  topic: 'bank_balance' as DrillTopic,
                  icon: Landmark,
                  tone: 'text-sky-700 bg-sky-50',
                  label: 'Bank Balance',
                  sub: 'Opening bank + deposits + UPI/bank/cheque receipts - bank payouts',
                  amount: summary.bankBalance,
                  amountClass: summary.bankBalance >= 0 ? 'text-sky-700' : 'text-rose-700',
                },
                {
                  topic: 'stock_value' as DrillTopic,
                  icon: Package,
                  tone: 'text-amber-700 bg-amber-50',
                  label: 'Current Stock Value (at cost)',
                  sub: `${stockItemsDrill.length} stocked SKUs valued at effective cost`,
                  amount: summary.stockValue,
                  amountClass: 'text-slate-900',
                },
                {
                  topic: 'customer_receivables' as DrillTopic,
                  icon: Users,
                  tone: 'text-blue-700 bg-blue-50',
                  label: 'Customer Receivables',
                  sub: `${receivablesDrill.length} customers with open ledger balance`,
                  amount: summary.customerReceivables,
                  amountClass: 'text-slate-900',
                },
                {
                  topic: 'due_suppliers' as DrillTopic,
                  icon: Building2,
                  tone: 'text-rose-700 bg-rose-50',
                  label: 'Less: Supplier Payables',
                  sub: `Total assets ${fmtRs(netAssets)} minus due to suppliers`,
                  amount: -summary.supplierPayables,
                  amountClass: 'text-rose-700',
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.topic}
                    type="button"
                    onClick={() => setDrill(item.topic)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className={`size-9 rounded-xl flex items-center justify-center shrink-0 ${item.tone}`}>
                        <Icon size={16} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-bold text-slate-900 truncate">{item.label}</div>
                        <div className="text-xs text-slate-500 truncate">{item.sub}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-sm font-extrabold tabular-nums ${item.amountClass}`}>
                        {fmtRs(item.amount)}
                      </span>
                      <ChevronRight size={15} className="text-slate-400" />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Opening Balances & Owner Equity */}
          <section className={`${reportCard} overflow-hidden`}>
            <div className="px-4 py-3 bg-[#faf8f5] border-b border-black/5 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Opening Position &amp; Owner Investment</h3>
                <p className="text-xs text-slate-500">
                  {summary.openingDate ? `Books cutover date: ${summary.openingDate}` : 'Configure cutover date in Settings'}
                </p>
              </div>
              <button
                type="button"
                onClick={openOpeningSettings}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Edit
              </button>
            </div>

            <div className="divide-y divide-black/5">
              <button
                type="button"
                onClick={() => setDrill('opening_balances')}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
              >
                <div>
                  <div className="text-[13.5px] font-bold text-slate-900">Opening Balances</div>
                  <div className="text-xs text-slate-500">
                    Cash {fmtRs(summary.openingCash)} · Bank {fmtRs(summary.openingBank)} · Stock{' '}
                    {fmtRs(summary.openingStockValue)} · Supplier Dues {fmtRs(summary.openingSupplierDues)}
                  </div>
                </div>
                <ChevronRight size={15} className="text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setDrill('owner_investment')}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
              >
                <div>
                  <div className="text-[13.5px] font-bold text-slate-900">Opening Capital Invested</div>
                  <div className="text-xs text-slate-500">Owner&apos;s starting capital on cutover date</div>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-slate-900">
                  {fmtRs(summary.openingCapital)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDrill('owner_investment')}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
              >
                <div>
                  <div className="text-[13.5px] font-bold text-slate-900">
                    Capital Introduced ({periodLabel})
                  </div>
                  <div className="text-xs text-slate-500">Cash Book owner_capital_in entries</div>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-emerald-700">
                  +{fmtRs(summary.ownerCapitalInPeriod)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDrill('owner_investment')}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
              >
                <div>
                  <div className="text-[13.5px] font-bold text-slate-900">
                    Owner Drawings ({periodLabel})
                  </div>
                  <div className="text-xs text-slate-500">Cash Book owner_drawing withdrawals</div>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-rose-700">
                  −{fmtRs(summary.ownerDrawingsInPeriod)}
                </span>
              </button>

              <div className="px-4 py-3 bg-violet-50/60 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13.5px] font-extrabold text-violet-950">Owner&apos;s Invested Position</div>
                  <div className="text-xs text-violet-800/80">
                    Retained Surplus / Gain vs Investment:{' '}
                    <span className="font-bold">
                      {netVarianceFromInvestment >= 0 ? '+' : ''}
                      {fmtRs(netVarianceFromInvestment)}
                    </span>
                  </div>
                </div>
                <span className="text-base font-extrabold tabular-nums text-violet-800">
                  {fmtRs(summary.ownerInvestment)}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* ============================ DRILL-DOWN MODAL ============================ */}
      {drill && (
        <BodyPortal>
        <div
          data-esc-close
          className="fixed inset-0 z-[75] bg-slate-950/60 backdrop-blur-xs flex items-end md:items-center justify-center p-0 md:p-4 pt-[env(safe-area-inset-top)]"
          onClick={() => setDrill(null)}
          role="dialog"
          aria-modal="true"
          aria-label={drillTitle(drill)}
        >
          <div
            className="w-full md:max-w-2xl bg-white rounded-t-3xl md:rounded-2xl shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)] md:pb-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 truncate">{drillTitle(drill)}</h3>
                <p className="text-xs text-slate-500 truncate">{periodLabel}</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setDrill(null)}
                className="size-9 rounded-xl bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
              {drill === 'purchased' && (
                <>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      Since opening: <strong>{fmtRs(summary.purchasedTotal)}</strong> · Period:{' '}
                      <strong>{fmtRs(summary.purchasedInPeriod)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDrill(null);
                        navigateTab('supplierLedger');
                      }}
                      className="font-bold text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      Open Supplier Ledger <ArrowRight size={12} />
                    </button>
                  </div>
                  {purchasedGrnsDrill.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">No GRNs recorded on or after opening date.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {purchasedGrnsDrill.map((g) => (
                        <div key={g.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {g.supplierName} · {g.grnNumber}
                              {!g.stockPosted && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                                  No-stock bill
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500 truncate">
                              {g.date}
                              {g.invoiceNo ? ` · Inv ${g.invoiceNo}` : ''}
                              {g.inPeriod ? ' · In period' : ''}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-extrabold text-slate-900 tabular-nums">{fmtRs(g.grandTotal)}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              Paid {fmtRs(g.paid)}
                              {g.credited > 0.004 ? ` · CN −${fmtRs(g.credited)}` : ''} · {g.status}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drill === 'paid_suppliers' && (
                <>
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
                    <span>
                      Total paid: <strong>{fmtRs(summary.paidToSuppliersTotal)}</strong> · Period:{' '}
                      <strong>{fmtRs(summary.paidToSuppliersInPeriod)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDrill(null);
                        navigateTab('supplierLedger');
                      }}
                      className="font-bold text-emerald-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      Open Supplier Ledger <ArrowRight size={12} />
                    </button>
                  </div>
                  {liveSupplierPaysDrill.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">No supplier payments recorded yet.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {liveSupplierPaysDrill.map((p) => (
                        <div key={p.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{p.supplierName}</div>
                            <div className="text-slate-500 truncate">
                              {p.payDate} · {p.mode.toUpperCase()}
                              {p.grnId ? ' · GRN linked' : ' · Advance'}
                              {p.reference ? ` · Ref ${p.reference}` : ''}
                            </div>
                          </div>
                          <div className="font-extrabold text-emerald-700 tabular-nums shrink-0">
                            {fmtRs(p.amount)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drill === 'due_suppliers' && (
                <>
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-950">
                    <span>
                      Total due: <strong>{fmtRs(summary.supplierPayables)}</strong> · Opening due:{' '}
                      <strong>{fmtRs(summary.openingSupplierDues)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDrill(null);
                        navigateTab('supplierLedger');
                      }}
                      className="font-bold text-rose-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      Pay Suppliers <ArrowRight size={12} />
                    </button>
                  </div>
                  {supplierLedger.suppliers.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">No supplier balances found.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {supplierLedger.suppliers.map((s) => (
                        <div key={s.supplierKey} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{s.supplierName}</div>
                            <div className="text-slate-500 truncate">
                              Open {fmtRs(s.openingDue)} + Bought {fmtRs(s.purchasedTotal)} − Paid {fmtRs(s.paidTotal)}
                              {s.creditedTotal > 0.004 ? ` − CN ${fmtRs(s.creditedTotal)}` : ''}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            {s.due > 0.004 ? (
                              <span className="font-extrabold text-rose-700 tabular-nums">{fmtRs(s.due)}</span>
                            ) : s.advance > 0.004 ? (
                              <span className="font-extrabold text-purple-700 tabular-nums">
                                Adv {fmtRs(s.advance)}
                              </span>
                            ) : (
                              <span className="font-bold text-emerald-700">Settled</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drill === 'bank_deposits' && (
                <>
                  <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-950">
                    <span>
                      Deposited: <strong>{fmtRs(summary.cashDepositedToBankInPeriod)}</strong> · Withdrawn:{' '}
                      <strong>{fmtRs(summary.cashWithdrawnFromBankInPeriod)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDrill(null);
                        navigateTab('cashBook');
                      }}
                      className="font-bold text-sky-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      Open Cash Book <ArrowRight size={12} />
                    </button>
                  </div>
                  {bankTransfersDrill.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">
                      No bank deposits or withdrawals in {periodLabel}.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {bankTransfersDrill.map((e) => (
                        <div key={e.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900">
                              {e.kind === 'bank_deposit' ? 'Cash Deposited to Bank' : 'Cash Withdrawn from Bank'}
                            </div>
                            <div className="text-slate-500 truncate">
                              {e.date}
                              {e.note ? ` · ${e.note}` : ''}
                            </div>
                          </div>
                          <div
                            className={`font-extrabold tabular-nums shrink-0 ${
                              e.kind === 'bank_deposit' ? 'text-sky-700' : 'text-indigo-700'
                            }`}
                          >
                            {fmtRs(e.amount)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drill === 'opening_balances' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-slate-500 font-semibold">Opening Date</div>
                      <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                        {summary.openingDate || 'Not set'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-slate-500 font-semibold">Opening Capital</div>
                      <div className="text-sm font-extrabold text-slate-900 mt-0.5 tabular-nums">
                        {fmtRs(summary.openingCapital)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="text-emerald-800 font-semibold">Opening Cash</div>
                      <div className="text-sm font-extrabold text-emerald-950 mt-0.5 tabular-nums">
                        {fmtRs(summary.openingCash)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                      <div className="text-sky-800 font-semibold">Opening Bank</div>
                      <div className="text-sm font-extrabold text-sky-950 mt-0.5 tabular-nums">
                        {fmtRs(summary.openingBank)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                      <div className="text-amber-800 font-semibold">Opening Stock Value</div>
                      <div className="text-sm font-extrabold text-amber-950 mt-0.5 tabular-nums">
                        {fmtRs(summary.openingStockValue)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                      <div className="text-rose-800 font-semibold">Opening Supplier Dues</div>
                      <div className="text-sm font-extrabold text-rose-950 mt-0.5 tabular-nums">
                        {fmtRs(summary.openingSupplierDues)}
                      </div>
                    </div>
                  </div>
                  {openingDueRows.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {openingDueRows.map((r) => (
                        <div key={r.name} className="px-3.5 py-2 flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-800">{r.name}</span>
                          <span className="font-extrabold text-rose-700 tabular-nums">{fmtRs(r.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDrill(null);
                      openOpeningSettings();
                    }}
                    className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                  >
                    Edit Opening Balances in Settings
                  </button>
                </div>
              )}

              {(drill === 'cash_balance' || drill === 'bank_balance') && (
                <>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      Opening:{' '}
                      <strong>
                        {fmtRs(drill === 'cash_balance' ? summary.openingCash : summary.openingBank)}
                      </strong>{' '}
                      → Current:{' '}
                      <strong>
                        {fmtRs(drill === 'cash_balance' ? summary.cashBalance : summary.bankBalance)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDrill(null);
                        navigateTab('cashBook');
                      }}
                      className="font-bold text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      Open Cash Book <ArrowRight size={12} />
                    </button>
                  </div>
                  {(drill === 'cash_balance' ? summary.allCashMovementsAsOf : summary.allBankMovementsAsOf)
                    .length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">
                      No movements recorded yet. Balance equals opening balance.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {(drill === 'cash_balance'
                        ? summary.allCashMovementsAsOf
                        : summary.allBankMovementsAsOf
                      ).map((m) => (
                        <div key={m.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`size-6 rounded-lg flex items-center justify-center shrink-0 ${
                                m.amount >= 0
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {m.amount >= 0 ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />}
                            </span>
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 truncate">{m.label}</div>
                              <div className="text-slate-500 truncate">
                                {m.date}
                                {m.sublabel ? ` · ${m.sublabel}` : ''}
                              </div>
                            </div>
                          </div>
                          <div
                            className={`font-extrabold tabular-nums shrink-0 ${
                              m.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {m.amount >= 0 ? `+${fmtRs(m.amount)}` : fmtRs(m.amount)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drill === 'stock_value' && (
                <>
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-950">
                    Total closing stock at effective cost: <strong>{fmtRs(summary.stockValue)}</strong>
                  </div>
                  {stockItemsDrill.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">No positive stock in godowns.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {stockItemsDrill.map((item) => (
                        <div key={item.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{item.name}</div>
                            <div className="text-slate-500">
                              {item.qty} cs × {fmtRs(item.unitCost)}
                            </div>
                          </div>
                          <div className="font-extrabold text-slate-900 tabular-nums shrink-0">
                            {fmtRs(item.value)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drill === 'customer_receivables' && (
                <>
                  <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 text-xs text-blue-950">
                    Total customer receivables (live ledger): <strong>{fmtRs(summary.customerReceivables)}</strong>
                  </div>
                  {receivablesDrill.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">No pending customer dues.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {receivablesDrill.map((c) => (
                        <div key={c.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{c.name}</div>
                            <div className="text-slate-500 truncate">
                              {[c.phone, c.beat].filter(Boolean).join(' · ') || 'Customer ledger'}
                            </div>
                          </div>
                          <div className="font-extrabold text-blue-700 tabular-nums shrink-0">
                            {fmtRs(c.due)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drill === 'owner_investment' && (
                <>
                  <div className="rounded-xl bg-violet-50 border border-violet-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-violet-950">
                    <span>
                      Opening capital: <strong>{fmtRs(summary.openingCapital)}</strong> · Net invested:{' '}
                      <strong>{fmtRs(summary.ownerInvestment)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDrill(null);
                        navigateTab('cashBook');
                      }}
                      className="font-bold text-violet-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      Add Capital / Drawing <ArrowRight size={12} />
                    </button>
                  </div>
                  {ownerCapitalDrill.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500">
                      No owner capital injections or drawings recorded in Cash Book.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {ownerCapitalDrill.map((e) => (
                        <div key={e.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900">
                              {e.kind === 'owner_capital_in' ? 'Owner Capital Introduced' : 'Owner Drawing'} (
                              {e.account.toUpperCase()})
                            </div>
                            <div className="text-slate-500 truncate">
                              {e.date}
                              {e.note ? ` · ${e.note}` : ''}
                            </div>
                          </div>
                          <div
                            className={`font-extrabold tabular-nums shrink-0 ${
                              e.kind === 'owner_capital_in' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {e.kind === 'owner_capital_in' ? '+' : '−'}
                            {fmtRs(e.amount)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
        </BodyPortal>
      )}

      {/* ============================ EXPLAIN MODAL ============================ */}
      {explainOpen && (
        <ReportExplainModal
          title="How Investment & Cash are calculated"
          ariaLabel="How Investment and Cash are calculated"
          onClose={() => setExplainOpen(false)}
        >
          <ExplainBox tone="emerald" title={`Cash in Hand: ${fmtRs(summary.cashBalance)}`}>
            <p>
              Opening cash + customer cash receipts + bank withdrawals + owner capital (cash) − cash supplier payments
              − cash expenses − bank deposits − owner drawings (cash). Trip cash hand-ins are symbolic only and not
              linked to Cash Book.
            </p>
          </ExplainBox>
          <ExplainBox tone="slate" title={`Bank Balance: ${fmtRs(summary.bankBalance)}`}>
            <p>
              Opening bank + cash deposited to bank + UPI / bank / cheque customer receipts + owner capital (bank) −
              bank / UPI / cheque supplier payments − non-cash expenses − bank withdrawals − owner drawings (bank).
            </p>
          </ExplainBox>
          <ExplainBox tone="amber" title={`Supplier Due: ${fmtRs(summary.supplierPayables)}`}>
            <p>
              Supplier opening due + GRNs dated on/after opening date (including accounting-only no-stock GRNs) − live
              supplier payments (linked or advance) − settled supplier credit notes. Reversed entries are excluded automatically.
            </p>
          </ExplainBox>
          <ExplainBox tone="rose" title={`Net Business Position: ${fmtRs(summary.businessPosition)}`}>
            <p>
              Cash in Hand + Bank Balance + Stock Value at effective cost + Customer Receivables − Supplier Payables.
              Compare against Owner Investment (Opening Capital + Capital In − Drawings = {fmtRs(summary.ownerInvestment)}).
            </p>
          </ExplainBox>
        </ReportExplainModal>
      )}
    </>
  );
};

export default InvestmentAndCashReport;
