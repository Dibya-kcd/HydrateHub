import React, { useMemo, useState } from 'react';
import { ArrowDownToLine, Download, Edit2, IndianRupee, Trash2 } from 'lucide-react';
import { useLedger } from '../../../context/LedgerContext';
import { GRN, Product, Warehouse } from '../../../types';
import { money } from '../../../utils/billing';
import { todayISO } from '../../../utils/dateLocal';
import { downloadAllGrnsCsv, downloadSingleGrnCsv } from '../../../utils/grnCsvExport';
import { computeSupplierLedger, type GrnPaymentStatus } from '../../../utils/supplierLedger';
import { PackIcon } from '../../common/PackIcon';
import { PaySupplierModal } from '../../common/PaySupplierModal';
import { SizeChip } from '../../common/SizeChip';

interface InventoryConsignmentsTabProps {
  isPhone: boolean;
  grns: GRN[];
  products: Product[];
  warehouses: Warehouse[];
  lastNewGrnId: string | null;
  expandedGrnIds: Record<string, boolean>;
  setExpandedGrnIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setSelectedGrnToEdit: React.Dispatch<React.SetStateAction<GRN | null>>;
  setIsInwardModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsBulkModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setGrnToDelete: React.Dispatch<React.SetStateAction<GRN | null>>;
}

export const InventoryConsignmentsTab: React.FC<InventoryConsignmentsTabProps> = ({
  isPhone,
  grns,
  products,
  warehouses,
  lastNewGrnId,
  expandedGrnIds,
  setExpandedGrnIds,
  setSelectedGrnToEdit,
  setIsInwardModalOpen,
  setIsBulkModalOpen,
  setGrnToDelete,
}) => {
  const { supplierPayments, supplierCreditNotes, orgProfile, currentRole } = useLedger();
  const isAdmin = currentRole !== 'salesman';
  const [payModalTarget, setPayModalTarget] = useState<{
    supplierName: string;
    grnId?: string;
    amount?: number;
  } | null>(null);

  const supplierLedger = useMemo(
    () =>
      computeSupplierLedger({
        grns,
        supplierPayments,
        supplierCreditNotes,
        openingPosition: orgProfile,
      }),
    [grns, supplierPayments, supplierCreditNotes, orgProfile],
  );

  const statusBadgeClass = (status: GrnPaymentStatus) => {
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

  const formatInvDate = (d?: string) => {
    if (!d) return '—';
    const dt = new Date(d.length === 10 ? d + 'T12:00:00' : d);
    if (isNaN(dt.getTime())) return d;
    return dt.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const sortedGrns = [...(grns || [])].sort((a, b) => {
    const da = a.inwardDate || a.invoiceDate || '';
    const db = b.inwardDate || b.invoiceDate || '';
    if (da !== db) return db.localeCompare(da);
    return String(b.id).localeCompare(String(a.id));
  });

  if (isPhone) {
    return (
      <div className="flex flex-col gap-3 w-full hh-inv-pb">
        {sortedGrns.length === 0 ? (
          <div className="hh-inv-card py-10 text-center">
            <p className="text-sm font-bold text-slate-800">No purchases yet</p>
            <p className="text-xs text-slate-500 mt-1">Record an inward bill or import an invoice.</p>
          </div>
        ) : (
          <>
            <div className="text-[13px] font-bold text-slate-700 px-0.5">
              {sortedGrns.length} inward purchase record{sortedGrns.length === 1 ? '' : 's'}
            </div>
            <div className="space-y-2.5 hh-tgrid-2">
              {sortedGrns.map((g, idx) => {
                const isNew = g.id === lastNewGrnId;
                const expanded = !!expandedGrnIds[g.id];
                const total = Number(g.grandTotal) || 0;
                const invLabel = g.invoiceNo || '—';
                const grnLabel = g.grnNumber || `GRN-${g.id}`;
                const dateLabel = isNew && (g.inwardDate === todayISO() || g.invoiceDate === todayISO())
                  ? 'today'
                  : formatInvDate(g.inwardDate || g.invoiceDate);
                const whName = warehouses.find((w) => w.id === g.warehouseId)?.name || g.warehouseId || 'Main';
                const totalCs =
                  Number(g.totalReceivedQty) ||
                  (g.items || []).reduce(
                    (s, it) => s + (Number((it as any).totalReceivedQty) || Number((it as any).qty) || 0),
                    0
                  );
                const taxable = Number(g.totalTaxable) || 0;
                const payable = supplierLedger.grnById.get(String(g.id));

                return (
                  <div
                    key={g.id}
                    className={`hh-inv-card p-0 overflow-hidden ${isNew ? 'hh-inv-card--alert-blue' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGrnIds((prev) => ({
                          ...prev,
                          [g.id]: !prev[g.id],
                        }))
                      }
                      aria-expanded={expanded}
                      className="w-full px-3.5 py-3 text-left cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-extrabold text-slate-900 uppercase leading-snug break-words">
                            {(g.supplierName || 'Supplier').toUpperCase()}
                          </div>
                          <div className="text-xs font-medium text-slate-500 mt-0.5 leading-snug">
                            {grnLabel} · Inv {invLabel} · {dateLabel}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                            {payable && !payable.isPreOpening && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-bold ${statusBadgeClass(payable.status)}`}
                              >
                                {payable.status}
                                {payable.status === 'Partial' && payable.due > 0
                                  ? ` · Due ₹${money(payable.due)}`
                                  : payable.status === 'Overpaid'
                                    ? ` (+₹${money(payable.overpaid)} adv)`
                                    : ''}
                              </span>
                            )}
                            {payable?.isPreOpening && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full border border-slate-200 bg-slate-100 text-slate-600 text-[11px] font-bold">
                                Pre-opening
                              </span>
                            )}
                            {isNew && (
                              <span className="inline-block px-2.5 py-0.5 rounded-full bg-sky-50 text-[#2864d9] text-xs font-bold">
                                New
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[14px] font-extrabold text-slate-900 tabular-nums">
                            ₹{money(total)}
                          </div>
                          {payable && !payable.isPreOpening && payable.paid > 0 && (
                            <div className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                              Paid ₹{money(payable.paid)}
                            </div>
                          )}
                          {payable && !payable.isPreOpening && payable.credited > 0.004 && (
                            <div className="text-[11px] font-semibold text-teal-700 tabular-nums">
                              CN −₹{money(payable.credited)}
                            </div>
                          )}
                        </div>
                      </div>
                      {idx === 0 && !isNew && !expanded && (
                        <div className="grid grid-cols-3 gap-2 pt-2.5 mt-2.5 border-t border-slate-100">
                          <div>
                            <div className="text-xs text-slate-400 font-medium">Cases</div>
                            <div className="text-[13px] font-bold text-slate-900 tabular-nums">{totalCs}</div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-400 font-medium">Godown</div>
                            <div className="text-[13px] font-bold text-slate-900 truncate">{whName}</div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-400 font-medium">Due</div>
                            <div className="text-[13px] font-bold text-slate-900 tabular-nums">
                              ₹{money(payable?.isPreOpening ? 0 : payable?.due ?? total)}
                            </div>
                          </div>
                        </div>
                      )}
                    </button>

                    {expanded && (
                      <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-100 space-y-2.5">
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <div className="text-xs text-slate-400 font-medium">Cases</div>
                            <div className="text-[13px] font-bold text-slate-900 tabular-nums">{totalCs}</div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-400 font-medium">Paid</div>
                            <div className="text-[13px] font-bold text-emerald-700 tabular-nums">
                              ₹{money(payable?.paid ?? 0)}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-400 font-medium">
                              {payable?.overpaid ? 'Advance Excess' : 'Due'}
                            </div>
                            <div className="text-[13px] font-bold text-slate-900 tabular-nums">
                              {payable?.isPreOpening
                                ? 'Pre-opening'
                                : payable?.overpaid
                                  ? `₹${money(payable.overpaid)}`
                                  : `₹${money(payable?.due ?? total)}`}
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <div className="text-xs text-slate-400 font-medium">Godown</div>
                            <div className="text-[13px] font-bold text-slate-900 truncate">{whName}</div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-400 font-medium">Taxable</div>
                            <div className="text-[13px] font-bold text-slate-900 tabular-nums">₹{money(taxable)}</div>
                          </div>
                        </div>
                        {payable && !payable.isPreOpening && payable.credited > 0.004 && (
                          <div className="text-[11.5px] font-bold text-teal-700 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">
                            Credit Note Applied: −₹{money(payable.credited)}
                          </div>
                        )}

                        {(g.items || []).length > 0 && (
                          <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                            {(g.items || []).map((item, lineIdx) => (
                              <div key={item.id || lineIdx} className="px-3 py-2 flex items-center justify-between gap-2 text-[12.5px]">
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-800 truncate">{item.productName}</div>
                                  <div className="text-xs text-slate-500">
                                    {item.qty} cs{item.freeQty ? ` + ${item.freeQty} free` : ''}
                                    {item.unitPrice != null ? ` · ₹${money(item.unitPrice)}/cs` : ''}
                                  </div>
                                </div>
                                <div className="font-bold text-slate-900 tabular-nums shrink-0">
                                  ₹{money(Number(item.lineTotal) || 0)}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2 pt-1">
                          {isAdmin && (!payable || (!payable.isPreOpening && payable.due > 0.004)) && (
                            <button
                              type="button"
                              onClick={() =>
                                setPayModalTarget({
                                  supplierName: g.supplierName || '',
                                  grnId: g.id,
                                  amount: payable?.due ?? total,
                                })
                              }
                              className="col-span-2 min-h-[40px] rounded-full bg-emerald-600 text-white text-[12.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <IndianRupee size={13} /> Pay Supplier (₹{money(payable?.due ?? total)})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => downloadSingleGrnCsv(g, warehouses)}
                            className="min-h-[38px] rounded-full border border-slate-200 bg-white text-slate-700 text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Download size={13} /> CSV
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedGrnToEdit(g);
                              setIsInwardModalOpen(true);
                            }}
                            className="min-h-[38px] rounded-full border border-[#2864d9] bg-white text-[#2864d9] text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Edit2 size={13} /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setGrnToDelete(g)}
                            className="col-span-2 min-h-[38px] rounded-full border border-rose-200 bg-rose-50 text-rose-700 text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="hh-inv-cta-dock">
          <button
            type="button"
            onClick={() => setIsBulkModalOpen(true)}
            className="hh-inv-btn-outline flex-1"
          >
            Bulk import
          </button>
          <button
            type="button"
            id="btn-add-inward"
            onClick={() => {
              setSelectedGrnToEdit(null);
              setIsInwardModalOpen(true);
            }}
            className="hh-inv-btn-primary flex-1"
          >
            + New purchase
          </button>
        </div>

        <PaySupplierModal
          isOpen={Boolean(payModalTarget)}
          onClose={() => setPayModalTarget(null)}
          initialSupplierName={payModalTarget?.supplierName}
          initialGrnId={payModalTarget?.grnId}
          initialAmount={payModalTarget?.amount}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 max-w-none mx-auto w-full">
      {sortedGrns.length === 0 ? (
        <div data-card-tone="neutral" className="rounded-2xl border shadow-sm px-6 py-12 text-center">
          <p className="text-sm font-semibold text-slate-800">No purchases yet</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedGrnToEdit(null);
                setIsInwardModalOpen(true);
              }}
              className="px-4 py-2 rounded-full bg-[var(--primary)] text-white text-sm font-semibold cursor-pointer"
            >
              New purchase
            </button>
            <button
              type="button"
              onClick={() => setIsBulkModalOpen(true)}
              className="px-4 py-2 rounded-full bg-white border border-black/10 text-slate-700 text-sm font-semibold cursor-pointer"
            >
              Bulk import
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs font-bold text-slate-700">
              {sortedGrns.length} Inward Purchase Record{sortedGrns.length === 1 ? '' : 's'}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => downloadAllGrnsCsv(sortedGrns, warehouses)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs transition-colors"
                title="Download all inward GRNs with full line items and tax breakdown as CSV"
                aria-label="Download all GRNs as CSV"
              >
                <Download size={13} className="text-emerald-700" />
                <span>CSV<span className="hidden sm:inline"> · all GRNs</span></span>
              </button>
            </div>
          </div>
          <ul className="space-y-2.5">
            {sortedGrns.map((g) => {
              const expanded = !!expandedGrnIds[g.id];
              const total = Number(g.grandTotal) || 0;
              const invLabel = g.invoiceNo || '—';
              const grnLabel = g.grnNumber || `GRN-${g.id}`;
              const dateLabel = formatInvDate(g.inwardDate || g.invoiceDate);
              const payable = supplierLedger.grnById.get(String(g.id));
              return (
                <li
                  key={g.id}
                  data-card-tone="received"
                  className="rounded-2xl border shadow-sm overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-3 px-3 sm:px-4 py-3 sm:py-3.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGrnIds((prev) => ({
                          ...prev,
                          [g.id]: !prev[g.id],
                        }))
                      }
                      className="flex-1 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors min-w-0"
                      aria-expanded={expanded}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="hh-icon-badge hh-icon-badge--green shrink-0">
                          <ArrowDownToLine size={18} />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] sm:text-sm font-bold text-slate-900 leading-snug break-words">
                              {(g.supplierName || 'Supplier').toUpperCase()}
                            </span>
                            {payable && !payable.isPreOpening && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-bold ${statusBadgeClass(payable.status)}`}
                              >
                                {payable.status}
                              </span>
                            )}
                            {payable?.isPreOpening && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full border border-slate-200 bg-slate-100 text-slate-600 text-[11px] font-bold">
                                Pre-opening
                              </span>
                            )}
                          </div>
                          <div className="text-xs sm:text-[12px] text-slate-600 mt-0.5 break-words">
                            {grnLabel} · Inv {invLabel} · {dateLabel}
                            {payable && !payable.isPreOpening && (
                              <span className="ml-2 font-semibold">
                                · Paid ₹{money(payable.paid)}
                                {payable.credited > 0.004 ? ` · CN −₹${money(payable.credited)}` : ''} · Due ₹{money(payable.due)}
                                {payable.overpaid > 0 ? ` (+₹${money(payable.overpaid)} adv)` : ''}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-sm font-extrabold text-emerald-900 tabular-nums shrink-0">
                        ₹{money(total)}
                      </div>
                    </button>

                    {isAdmin && (!payable || (!payable.isPreOpening && payable.due > 0.004)) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPayModalTarget({
                            supplierName: g.supplierName || '',
                            grnId: g.id,
                            amount: payable?.due ?? total,
                          });
                        }}
                        className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shadow-xs"
                      >
                        <IndianRupee size={13} />
                        Pay
                      </button>
                    )}
                  </div>

                  {expanded && (
                    <div className="px-3 sm:px-4 pb-4 pt-3 border-t border-black/5 bg-white/85 space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                        <div>
                          <div className="text-slate-500 font-medium">Godown</div>
                          <div className="font-semibold text-slate-800">
                            {warehouses.find((w) => w.id === g.warehouseId)?.name ||
                              g.warehouseId ||
                              '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500 font-medium">Cases</div>
                          <div className="font-semibold text-slate-800 tabular-nums">
                            {Number(g.totalReceivedQty) ||
                              (g.items || []).reduce(
                                (s, it) =>
                                  s +
                                  (Number((it as any).totalReceivedQty) ||
                                    Number((it as any).qty) ||
                                    0),
                                0,
                              )}{' '}
                            cs
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500 font-medium">Taxable</div>
                          <div className="font-semibold text-slate-800 tabular-nums">
                            ₹{money(Number(g.totalTaxable) || 0)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500 font-medium">GST</div>
                          <div className="font-semibold text-slate-800 tabular-nums">
                            ₹
                            {money(
                              Number(g.totalTax) ||
                                (Number(g.totalCgst) || 0) + (Number(g.totalSgst) || 0),
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500 font-medium">Paid</div>
                          <div className="font-bold text-emerald-700 tabular-nums">
                            ₹{money(payable?.paid ?? 0)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500 font-medium">
                            {payable?.overpaid ? 'Overpaid Adv.' : 'Due'}
                          </div>
                          <div className={`font-bold tabular-nums ${payable?.due ? 'text-rose-700' : 'text-slate-800'}`}>
                            {payable?.isPreOpening
                              ? 'Pre-opening'
                              : payable?.overpaid
                                ? `₹${money(payable.overpaid)}`
                                : `₹${money(payable?.due ?? total)}`}
                          </div>
                        </div>
                      </div>

                      {(g.items || []).length > 0 && (
                        <ul className="rounded-xl border border-black/5 bg-white divide-y divide-black/5 overflow-hidden">
                          {(g.items || []).map((item, idx) => {
                            const prod = products.find((p) => p.id === item.productId);
                            return (
                              <li
                                key={item.id || idx}
                                className="px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <PackIcon size="sm" pack={prod?.pack} name={item.productName} volume={prod?.volume} className="mt-0.5" />
                                  <div className="min-w-0">
                                    <span className="font-semibold text-slate-800">
                                      {item.productName}
                                    </span>{' '}
                                    <SizeChip
                                      volume={prod?.volume}
                                      pack={prod?.pack}
                                      name={item.productName}
                                    />
                                    {item.schemeText && (
                                      <span className="ml-1.5 text-xs text-purple-700">
                                        {item.schemeText}
                                      </span>
                                    )}
                                    <div className="text-xs text-slate-500">
                                      {item.qty} cs
                                      {item.freeQty ? ` + ${item.freeQty} free` : ''}
                                      {item.unitPrice != null
                                        ? ` · ₹${money(item.unitPrice)}/cs`
                                        : ''}
                                    </div>
                                  </div>
                                </div>
                                <span className="font-bold tabular-nums text-slate-900 shrink-0">
                                  ₹{money(Number(item.lineTotal) || 0)}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      <div className="grid grid-cols-3 sm:flex sm:flex-wrap gap-2 pt-1">
                        {isAdmin && (!payable || (!payable.isPreOpening && payable.due > 0.004)) && (
                          <button
                            type="button"
                            onClick={() =>
                              setPayModalTarget({
                                supplierName: g.supplierName || '',
                                grnId: g.id,
                                amount: payable?.due ?? total,
                              })
                            }
                            className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2 rounded-xl bg-emerald-600 text-xs sm:text-sm font-semibold text-white cursor-pointer hover:bg-emerald-700"
                          >
                            <IndianRupee size={14} />
                            Pay Supplier
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadSingleGrnCsv(g, warehouses)}
                          className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm font-semibold text-emerald-800 cursor-pointer hover:bg-emerald-100"
                          title="Download this GRN and its line items as CSV"
                        >
                          <Download size={14} />
                          CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedGrnToEdit(g);
                            setIsInwardModalOpen(true);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2 rounded-xl bg-white border border-black/10 text-xs sm:text-sm font-semibold text-[var(--primary)] cursor-pointer hover:bg-[var(--primary)]/5"
                        >
                          <Edit2 size={14} />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setGrnToDelete(g)}
                          className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2 rounded-xl bg-rose-50 border border-rose-100 text-xs sm:text-sm font-semibold text-rose-700 cursor-pointer hover:bg-rose-100"
                        >
                          <Trash2 size={14} />
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <PaySupplierModal
        isOpen={Boolean(payModalTarget)}
        onClose={() => setPayModalTarget(null)}
        initialSupplierName={payModalTarget?.supplierName}
        initialGrnId={payModalTarget?.grnId}
        initialAmount={payModalTarget?.amount}
      />
    </div>
  );
};
