import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, RefreshCw, ShieldAlert } from 'lucide-react';
import { useLedger } from '../../../context/LedgerContext';
import { Bill } from '../../../types';
import { checkDailyBillIntegrity } from '../../../utils/dailyIntegrityCheck';
import { todayISO } from '../../../utils/dateLocal';
import { money } from '../../../utils/billing';
import { formatBillNumber } from '../../../utils/invoiceCommon';
import { MobileReportTopBar } from './mobile/MobileReportContext';
import { ReportStat, ReportStatGrid, ReportTitleBar, reportCard } from './ReportKit';

interface DailyIntegrityReportProps {
  onViewBill?: (bill: Bill) => void;
}

const fmtSigned = (n: number): string => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  if (Math.abs(v) < 0.005) return '₹0';
  return v < 0 ? `−₹${money(Math.abs(v))}` : `+₹${money(v)}`;
};

export const DailyIntegrityReport: React.FC<DailyIntegrityReportProps> = ({ onViewBill }) => {
  const { bills, payments, billingSettings } = useLedger();
  const [selectedDate, setSelectedDate] = useState<string>(() => todayISO());
  const [allDates, setAllDates] = useState<boolean>(false);
  const [recheckNonce, setRecheckNonce] = useState<number>(0);

  const billById = useMemo(() => {
    const map = new Map<number, Bill>();
    for (const b of bills || []) {
      map.set(Number(b.id), b);
    }
    return map;
  }, [bills]);

  const result = useMemo(
    () =>
      checkDailyBillIntegrity(
        bills || [],
        payments || [],
        allDates ? undefined : { date: selectedDate },
      ),
    // recheckNonce forces an explicit recalculation when user taps Recheck
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bills, payments, selectedDate, allDates, recheckNonce],
  );

  const totalIssues = result.paidVsRows.length + result.partsVsTotal.length;

  const displayDoc = (billId: number, fallbackDocNo: string) => {
    const found = billById.get(Number(billId));
    return found ? formatBillNumber(found, billingSettings) : fallbackDocNo;
  };

  return (
    <div className="space-y-4" id="daily-integrity-report">
      <div className="lg:hidden">
        <MobileReportTopBar title="Daily bill check" />
      </div>

      <ReportTitleBar
        title="Daily bill integrity check"
        sub={
          allDates
            ? 'Checking all active bills for payment-row or tax-total mismatches'
            : `Checking active bills dated ${selectedDate}`
        }
        actions={
          <button
            type="button"
            onClick={() => setRecheckNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw size={13} />
            Recheck
          </button>
        }
      />

      {/* Date filter + All dates toggle */}
      <div className={`${reportCard} p-3 flex flex-wrap items-center gap-3`}>
        <div className="flex items-center gap-2">
          <label htmlFor="integrity-check-date" className="text-xs font-bold text-slate-600">
            Bill date
          </label>
          <input
            id="integrity-check-date"
            type="date"
            value={selectedDate}
            disabled={allDates}
            onChange={(e) => setSelectedDate(e.target.value || todayISO())}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:opacity-50"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setAllDates(false);
              setSelectedDate(todayISO());
            }}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
              !allDates
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-300 hover:bg-slate-50'
            }`}
          >
            Single day
          </button>
          <button
            type="button"
            onClick={() => setAllDates(true)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
              allDates
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-300 hover:bg-slate-50'
            }`}
          >
            All dates
          </button>
        </div>
      </div>

      {/* 3 KPI Tiles */}
      <ReportStatGrid cols={3}>
        <ReportStat
          label="Bills checked"
          value={result.checkedCount}
          tone="ink"
          sub={allDates ? 'All active bills' : selectedDate}
        />
        <ReportStat
          label="Paid vs payment rows"
          value={result.paidVsRows.length}
          tone={result.paidVsRows.length > 0 ? 'red' : 'green'}
          sub={result.paidVsRows.length > 0 ? 'Receipt sum differs' : 'All match rows'}
        />
        <ReportStat
          label="Parts vs total"
          value={result.partsVsTotal.length}
          tone={result.partsVsTotal.length > 0 ? 'amber' : 'green'}
          sub={result.partsVsTotal.length > 0 ? 'Taxable + GST + round-off ≠ total' : 'All parts balance'}
        />
      </ReportStatGrid>

      {totalIssues === 0 ? (
        <div className={`${reportCard} p-6 flex items-center gap-3 bg-emerald-50/60 border-emerald-200`}>
          <CheckCircle2 size={22} className="text-emerald-700 shrink-0" />
          <div>
            <div className="text-sm font-bold text-emerald-950">No mismatches found</div>
            <div className="text-xs text-emerald-800 mt-0.5">
              All {result.checkedCount} active bill{result.checkedCount === 1 ? '' : 's'} checked have matching
              payment rows and balanced subtotal, tax, and round-off totals.
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Section 1: amountPaid vs payment rows */}
          <section className={`${reportCard} overflow-hidden`} aria-labelledby="integrity-paid-rows-heading">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-rose-50/60">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert size={16} className="text-rose-700 shrink-0" />
                <h3 id="integrity-paid-rows-heading" className="text-sm font-bold text-slate-900 truncate">
                  Paid amount differs from payment rows ({result.paidVsRows.length})
                </h3>
              </div>
            </div>

            {result.paidVsRows.length === 0 ? (
              <div className="p-4 text-xs font-semibold text-emerald-700">
                Every checked bill matches its linked payment receipts.
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5">Bill</th>
                        <th className="px-3 py-2.5">Date</th>
                        <th className="px-3 py-2.5">Retailer</th>
                        <th className="px-3 py-2.5 text-right">Bill Paid</th>
                        <th className="px-3 py-2.5 text-right">Payment Rows</th>
                        <th className="px-3 py-2.5 text-right">Diff</th>
                        <th className="px-3 py-2.5">Reason</th>
                        {onViewBill && <th className="px-3 py-2.5 text-right">Inspect</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {result.paidVsRows.map((issue) => {
                        const bill = billById.get(Number(issue.billId));
                        return (
                          <tr key={issue.billId} className="hover:bg-slate-50/80">
                            <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">
                              {displayDoc(issue.billId, issue.docNo)}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{issue.date}</td>
                            <td className="px-3 py-2.5 font-semibold text-slate-800">{issue.retailer || '—'}</td>
                            <td className="px-3 py-2.5 text-right font-bold tabular-nums">₹{money(issue.billPaid)}</td>
                            <td className="px-3 py-2.5 text-right font-bold tabular-nums">
                              ₹{money(issue.rowsSum)} ({issue.rowCount})
                            </td>
                            <td className="px-3 py-2.5 text-right font-extrabold text-rose-700 tabular-nums">
                              {fmtSigned(issue.diff)}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">
                              {issue.kind === 'missing_payment_rows'
                                ? 'No linked payment rows'
                                : 'Receipt sum mismatch'}
                            </td>
                            {onViewBill && (
                              <td className="px-3 py-2.5 text-right">
                                {bill && (
                                  <button
                                    type="button"
                                    onClick={() => onViewBill(bill)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold text-sky-700 hover:bg-sky-50 cursor-pointer"
                                  >
                                    <Eye size={13} /> View
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {result.paidVsRows.map((issue) => {
                    const bill = billById.get(Number(issue.billId));
                    return (
                      <div key={issue.billId} className="p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-slate-900">
                            {displayDoc(issue.billId, issue.docNo)} · {issue.date}
                          </span>
                          <span className="font-extrabold text-rose-700 tabular-nums">{fmtSigned(issue.diff)}</span>
                        </div>
                        <div className="font-semibold text-slate-700">{issue.retailer || '—'}</div>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>
                            Bill paid: <b>₹{money(issue.billPaid)}</b> · Rows ({issue.rowCount}):{' '}
                            <b>₹{money(issue.rowsSum)}</b>
                          </span>
                          {onViewBill && bill && (
                            <button
                              type="button"
                              onClick={() => onViewBill(bill)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 font-bold text-sky-700 cursor-pointer"
                            >
                              View
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {/* Section 2: subtotal + CGST + SGST + roundOff vs total */}
          <section className={`${reportCard} overflow-hidden`} aria-labelledby="integrity-parts-total-heading">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-amber-50/70">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={16} className="text-amber-700 shrink-0" />
                <h3 id="integrity-parts-total-heading" className="text-sm font-bold text-slate-900 truncate">
                  Subtotal + GST + round-off differs from total ({result.partsVsTotal.length})
                </h3>
              </div>
            </div>

            {result.partsVsTotal.length === 0 ? (
              <div className="p-4 text-xs font-semibold text-emerald-700">
                All checked bills add up cleanly to their grand total.
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5">Bill</th>
                        <th className="px-3 py-2.5">Date</th>
                        <th className="px-3 py-2.5">Retailer</th>
                        <th className="px-3 py-2.5 text-right">Taxable</th>
                        <th className="px-3 py-2.5 text-right">CGST+SGST</th>
                        <th className="px-3 py-2.5 text-right">Round off</th>
                        <th className="px-3 py-2.5 text-right">Parts sum</th>
                        <th className="px-3 py-2.5 text-right">Bill total</th>
                        <th className="px-3 py-2.5 text-right">Diff</th>
                        {onViewBill && <th className="px-3 py-2.5 text-right">Inspect</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {result.partsVsTotal.map((issue) => {
                        const bill = billById.get(Number(issue.billId));
                        return (
                          <tr key={issue.billId} className="hover:bg-slate-50/80">
                            <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">
                              {displayDoc(issue.billId, issue.docNo)}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{issue.date}</td>
                            <td className="px-3 py-2.5 font-semibold text-slate-800">{issue.retailer || '—'}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">₹{money(issue.subtotal)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              ₹{money(issue.cgst + issue.sgst)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{fmtSigned(issue.roundOff)}</td>
                            <td className="px-3 py-2.5 text-right font-bold tabular-nums">₹{money(issue.partsSum)}</td>
                            <td className="px-3 py-2.5 text-right font-bold tabular-nums">₹{money(issue.total)}</td>
                            <td className="px-3 py-2.5 text-right font-extrabold text-amber-800 tabular-nums">
                              {fmtSigned(issue.diff)}
                            </td>
                            {onViewBill && (
                              <td className="px-3 py-2.5 text-right">
                                {bill && (
                                  <button
                                    type="button"
                                    onClick={() => onViewBill(bill)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold text-sky-700 hover:bg-sky-50 cursor-pointer"
                                  >
                                    <Eye size={13} /> View
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {result.partsVsTotal.map((issue) => {
                    const bill = billById.get(Number(issue.billId));
                    return (
                      <div key={issue.billId} className="p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-slate-900">
                            {displayDoc(issue.billId, issue.docNo)} · {issue.date}
                          </span>
                          <span className="font-extrabold text-amber-800 tabular-nums">{fmtSigned(issue.diff)}</span>
                        </div>
                        <div className="font-semibold text-slate-700">{issue.retailer || '—'}</div>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>
                            Parts: <b>₹{money(issue.partsSum)}</b> · Total: <b>₹{money(issue.total)}</b>
                          </span>
                          {onViewBill && bill && (
                            <button
                              type="button"
                              onClick={() => onViewBill(bill)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 font-bold text-sky-700 cursor-pointer"
                            >
                              View
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

export default DailyIntegrityReport;
