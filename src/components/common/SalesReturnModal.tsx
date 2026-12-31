import React, { useEffect, useMemo, useState } from 'react';
import { Undo2, Truck, Trash2, Clock, CheckCircle2, ArrowRight } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useLedger } from '../../context/LedgerContext';
import { SizeChip } from './SizeChip';
import { sizeStripe } from '../../utils/sizeColor';
import type { Bill, SalesReturn, ScrapAction } from '../../types';
import { money } from '../../utils/billing';
import {
  billBalance,
  billRefundDue,
  buildSalesReturn,
  combineCratesAndUnits,
  formatReturnQty,
  returnableQtyByProduct,
  soldQtyByProduct,
  returnedQtyByProduct,
  roundQty,
  splitCratesAndUnits,
} from '../../utils/salesReturns';
import { todayISO } from "../../utils/dateLocal";
import { resolveTripGodownDisplay } from '../../utils/tripLoads';

interface Props {
  bill: Bill | null;
  onClose: () => void;
  /** When set, the modal corrects this saved return instead of creating a new one. */
  editReturn?: SalesReturn | null;
}

const REASONS = ['Expired stock', 'Damaged / broken in transit', 'Leaking or expired stock', 'Wrong item delivered', 'Customer refused delivery', 'Excess stock returned'];

const toInt = (v: string): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const validUpc = (raw?: number): number => {
  const n = Math.floor(Number(raw) || 0);
  return n >= 2 ? n : 0;
};

export const SalesReturnModal: React.FC<Props> = ({ bill: billProp, onClose, editReturn }) => {
  const {
    createSalesReturn,
    editSalesReturn,
    startBillForCustomer,
    notify,
    inventoryBatches,
    products,
    warehouses,
    trips,
  } = useLedger();
  // While correcting a return, work on the invoice as it was BEFORE that return, so its crates are
  // available again and the preview shows the true before/after.
  const bill: Bill | null = useMemo(
    () =>
      billProp && editReturn
        ? { ...billProp, returns: (billProp.returns || []).filter((r) => r.id !== editReturn.id) }
        : billProp,
    [billProp, editReturn],
  );
  const [editNote, setEditNote] = useState('');
  const [restock, setRestock] = useState<Record<number, string>>({});
  const [restockLoose, setRestockLoose] = useState<Record<number, string>>({});
  const [scrap, setScrap] = useState<Record<number, string>>({});
  const [scrapLoose, setScrapLoose] = useState<Record<number, string>>({});
  const [scrapAction, setScrapAction] = useState<Record<number, ScrapAction>>({});
  const [restockWarehouseId, setRestockWarehouseId] = useState<string>('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [savedSummary, setSavedSummary] = useState<{
    creditNoteNo: string;
    totalCredit: number;
    newBalance: number;
    refundDue: number;
    scrapNote: string;
  } | null>(null);

  useEffect(() => {
    if (!billProp) {
      setSavedSummary(null);
      return;
    }
    setSavedSummary(null);
    const validWhIds = new Set(warehouses.map((w) => w.id));
    const linkedTrip =
      (billProp.tripId != null
        ? trips.find((t) => Number(t.id) === Number(billProp.tripId))
        : undefined) ||
      trips.find(
        (t) => Array.isArray(t.billIds) && t.billIds.some((id) => Number(id) === Number(billProp.id)),
      );
    const resolvedBillWh =
      (billProp.warehouseId && validWhIds.has(billProp.warehouseId) ? billProp.warehouseId : '') ||
      resolveTripGodownDisplay({
        trip: linkedTrip,
        bill: billProp,
        warehouses,
        inventoryBatches,
      }).primaryWarehouseId ||
      warehouses[0]?.id ||
      '';
    if (!editReturn) {
      setRestockWarehouseId(resolvedBillWh);
      setRestock({});
      setRestockLoose({});
      setScrap({});
      setScrapLoose({});
      setScrapAction({});
      setReason('');
      setError('');
      return;
    }
    const r: Record<number, string> = {};
    const rl: Record<number, string> = {};
    const sc: Record<number, string> = {};
    const scl: Record<number, string> = {};
    const act: Record<number, ScrapAction> = {};
    for (const l of editReturn.lines) {
      const prodUpc = validUpc(products.find((p) => p.id === l.productId)?.unitsPerCrate);
      const upc = validUpc(l.unitsPerCrate) || prodUpc;
      if (l.restockQty > 0) {
        const sp = splitCratesAndUnits(l.restockQty, upc || undefined);
        if (sp.crates > 0) r[l.productId] = String(sp.crates);
        if (sp.units > 0) rl[l.productId] = String(sp.units);
      }
      if (l.scrapQty > 0) {
        const sp = splitCratesAndUnits(l.scrapQty, upc || undefined);
        if (sp.crates > 0) sc[l.productId] = String(sp.crates);
        if (sp.units > 0) scl[l.productId] = String(sp.units);
        act[l.productId] = l.scrapAction || 'undecided';
      }
    }
    setRestock(r);
    setRestockLoose(rl);
    setScrap(sc);
    setScrapLoose(scl);
    setScrapAction(act);
    setRestockWarehouseId(editReturn.lines.find((l) => l.warehouseId)?.warehouseId || resolvedBillWh);
    setReason(editReturn.reason || '');
    setEditNote('');
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editReturn?.id, billProp?.id]);

  const rows = useMemo(() => {
    if (!bill) return [];
    const sold = soldQtyByProduct(bill);
    const back = returnedQtyByProduct(bill);
    const left = returnableQtyByProduct(bill);
    const seen = new Set<number>();
    const out: {
      productId: number;
      name: string;
      sold: number;
      back: number;
      left: number;
      unitsPerCrate: number;
    }[] = [];
    for (const it of bill.items) {
      if (seen.has(it.productId)) continue;
      seen.add(it.productId);
      const prodUpc = validUpc(products.find((p) => p.id === it.productId)?.unitsPerCrate);
      const editLineUpc = validUpc(editReturn?.lines.find((l) => l.productId === it.productId)?.unitsPerCrate);
      out.push({
        productId: it.productId,
        name: it.productName,
        sold: sold[it.productId] || 0,
        back: back[it.productId] || 0,
        left: left[it.productId] || 0,
        unitsPerCrate: prodUpc || editLineUpc,
      });
    }
    return out;
  }, [bill, products, editReturn]);

  const unitsPerCrateByProduct = useMemo(
    () => Object.fromEntries(rows.map((r) => [r.productId, r.unitsPerCrate || undefined])),
    [rows],
  );

  const lines = useMemo(
    () =>
      rows.map((r) => {
        const upc = r.unitsPerCrate || undefined;
        const rCrates = toInt(restock[r.productId] || '');
        const rLoose = upc ? toInt(restockLoose[r.productId] || '') : 0;
        const sCrates = toInt(scrap[r.productId] || '');
        const sLoose = upc ? toInt(scrapLoose[r.productId] || '') : 0;
        const totalRestock = combineCratesAndUnits(rCrates, rLoose, upc);
        const totalScrap = combineCratesAndUnits(sCrates, sLoose, upc);
        return {
          productId: r.productId,
          restockQty: totalRestock,
          scrapQty: totalScrap,
          unitsPerCrate: upc,
          scrapAction: scrapAction[r.productId] || ('undecided' as ScrapAction),
          warehouseId: totalRestock > 0 ? restockWarehouseId || undefined : undefined,
        };
      }),
    [rows, restock, restockLoose, scrap, scrapLoose, scrapAction, restockWarehouseId],
  );

  const anyRestockEntered = lines.some((l) => l.restockQty > 0);

  // Batch / expiry of what was sold, so the owner can see how stale the returned crates are.
  const batchInfo = useMemo(() => {
    const out: Record<number, { batches: string; expiry?: string; daysPast?: number }> = {};
    if (!bill) return out;
    const today = todayISO();
    for (const it of bill.items) {
      const nums: string[] = [];
      let earliest: string | undefined;
      for (const a of it.batchAllocations || []) {
        const b = (inventoryBatches || []).find((x) => x.id === a.batchId);
        if (a.batchNumber && !nums.includes(a.batchNumber)) nums.push(a.batchNumber);
        if (b?.expiryDate && (!earliest || b.expiryDate < earliest)) earliest = b.expiryDate;
      }
      if (nums.length === 0 && !earliest) continue;
      const days = earliest ? Math.floor((Date.parse(today) - Date.parse(earliest)) / 86400000) : undefined;
      out[it.productId] = { batches: nums.join(', '), expiry: earliest, daysPast: days };
    }
    return out;
  }, [bill, inventoryBatches]);

  // Live preview using the exact same pricing code the return will be saved with.
  const preview = useMemo(() => {
    if (!bill) return null;
    const res = buildSalesReturn(bill, lines, {
      id: 'preview',
      creditNoteNo: 'preview',
      date: '',
      reason: '',
      unitsPerCrateByProduct,
    });
    if ('error' in res) return { error: res.error } as const;
    const after = { ...bill, returns: [...(bill.returns || []), res.value] };
    return {
      credit: res.value.totalCredit,
      balance: billBalance(after),
      refund: billRefundDue(after),
      before: billBalance(bill),
      lineCredits: Object.fromEntries(res.value.lines.map((l) => [l.productId, l.credit])),
    } as const;
  }, [bill, lines, unitsPerCrateByProduct]);

  if (!bill) return null;

  const anyEntered = lines.some((l) => l.restockQty > 0 || l.scrapQty > 0);
  const overLimit = rows.find((r) => {
    const ln = lines.find((x) => x.productId === r.productId);
    if (!ln) return false;
    return roundQty(ln.restockQty + ln.scrapQty) > r.left + 0.0001;
  });

  const submit = () => {
    setError('');
    if (editReturn) {
      const done = editSalesReturn(bill.id, editReturn.id, lines, reason, editNote);
      if ('error' in done) {
        setError(done.error);
        return;
      }
      onClose();
      return;
    }
    const res = createSalesReturn(bill.id, lines, reason);
    if ('error' in res) {
      setError(res.error);
      return;
    }
    const scrapLines = res.value.lines.filter((l) => l.scrapQty > 0);
    const toCo = roundQty(scrapLines.filter((l) => l.scrapAction === 'company').reduce((n, l) => n + l.scrapQty, 0));
    const out = roundQty(scrapLines.filter((l) => l.scrapAction === 'discard').reduce((n, l) => n + l.scrapQty, 0));
    const later = roundQty(
      scrapLines.filter((l) => l.scrapAction !== 'company' && l.scrapAction !== 'discard').reduce((n, l) => n + l.scrapQty, 0),
    );
    const scrapNote = scrapLines.length
      ? `Scrapped stock: ${[toCo ? `${toCo} cs to claim from company` : '', out ? `${out} cs thrown out` : '', later ? `${later} cs waiting for your decision (Live stock → Returns)` : ''].filter(Boolean).join(', ')}.`
      : '';
    const after = { ...bill, returns: [...(bill.returns || []), res.value] };
    notify(`Return ${res.value.creditNoteNo} saved: ₹${money(res.value.totalCredit)} credited to invoice #${bill.id}.${scrapNote ? ` ${scrapNote}` : ''}`);
    setSavedSummary({
      creditNoteNo: res.value.creditNoteNo,
      totalCredit: res.value.totalCredit,
      newBalance: billBalance(after),
      refundDue: billRefundDue(after),
      scrapNote,
    });
  };

  const handleClose = () => {
    setSavedSummary(null);
    setRestock({});
    setRestockLoose({});
    setScrap({});
    setScrapLoose({});
    setScrapAction({});
    setReason('');
    setError('');
    onClose();
  };

  const handleStartReplacement = () => {
    if (!savedSummary || !bill.retailer) return;
    const customerName = bill.retailer;
    const customerPhone = bill.phone;
    const billId = bill.id;
    const creditNoteNo = savedSummary.creditNoteNo;
    const amount = savedSummary.totalCredit;
    handleClose();
    startBillForCustomer(customerName, customerPhone, {
      replacementForBillId: billId,
      replacementCreditNoteNo: creditNoteNo,
      replacementAmount: amount,
    });
  };

  if (savedSummary) {
    return (
      <Modal
        isOpen={!!bill}
        onClose={handleClose}
        title={`Return ${savedSummary.creditNoteNo} saved`}
        subtitle={`${bill.retailer} · invoice #${bill.id}`}
        icon={<CheckCircle2 size={18} className="text-emerald-600" />}
        maxWidth="lg"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 text-sm font-bold rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Done
            </button>
            {bill.retailer && bill.retailer !== 'Apt / Walk-in sale' && (
              <button
                type="button"
                onClick={handleStartReplacement}
                className="px-4 py-2 text-sm font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <span>Create replacement bill (on Credit)</span>
                <ArrowRight size={15} />
              </button>
            )}
          </div>
        }
      >
        <div className="space-y-3 text-sm">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 space-y-1 text-emerald-950">
            <div className="flex justify-between">
              <span>Credit note amount</span>
              <strong>₹{money(savedSummary.totalCredit)}</strong>
            </div>
            <div className="flex justify-between">
              <span>Remaining due on invoice #{bill.id}</span>
              <strong>₹{money(savedSummary.newBalance)}</strong>
            </div>
            {savedSummary.refundDue > 0 && (
              <div className="flex justify-between text-amber-900 pt-0.5 border-t border-emerald-200/80">
                <span>Return credit available</span>
                <strong>₹{money(savedSummary.refundDue)}</strong>
              </div>
            )}
          </div>
          {savedSummary.scrapNote && (
            <p className="text-xs text-slate-600">{savedSummary.scrapNote}</p>
          )}
          <div className="rounded-xl border border-sky-200 bg-sky-50/80 p-3 space-y-1.5 text-xs text-sky-950">
            <div className="font-bold text-sky-900">Sending replacement goods? Use this 3-step flow:</div>
            <ol className="list-decimal list-inside space-y-1 text-sky-900/90">
              <li><strong>Done:</strong> Return saved ({savedSummary.creditNoteNo}) — stock &amp; credit updated.</li>
              <li><strong>Next:</strong> Tap <strong>Create replacement bill (on Credit)</strong> — keep payment on <strong>Credit (₹0 paid)</strong> so Collection / Received is not double-counted.</li>
              <li><strong>Settle:</strong> After saving the bill, tap <strong>Apply return credit</strong> (or in Customer Ledger tap <strong>Use on unpaid invoices</strong>).</li>
            </ol>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      isOpen={!!bill}
      onClose={handleClose}
      title={editReturn ? `Edit return ${editReturn.creditNoteNo} — invoice #${bill.id}` : `Customer return — invoice #${bill.id}`}
      subtitle={bill.retailer}
      icon={<Undo2 size={18} />}
      maxWidth="2xl"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={handleClose} className="px-3 py-1.5 text-sm font-bold rounded border hover:bg-slate-50 cursor-pointer">
            Close
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!anyEntered || !!overLimit || (!!preview && 'error' in preview) || (!!editReturn && editNote.trim().length < 3)}
            className="px-3 py-1.5 text-sm font-bold rounded bg-sky-600 text-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            {editReturn ? 'Save correction' : 'Save return'}
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          Enter full crates and, if a product has bottles per crate set, any loose bottles. Restocked stock goes back on the shelf; scrapped stock is tracked for claim or write-off.
        </p>

        <div className="space-y-2.5">
          {rows.map((r) => {
            const ln = lines.find((x) => x.productId === r.productId);
            const rQty = ln?.restockQty || 0;
            const scQty = ln?.scrapQty || 0;
            const act: ScrapAction = scrapAction[r.productId] || 'undecided';
            const info = batchInfo[r.productId];
            const expired = info?.daysPast !== undefined && info.daysPast >= 0;
            const upc = r.unitsPerCrate;
            const lineCredit = preview && !('error' in preview) ? preview.lineCredits[r.productId] || 0 : 0;
            return (
              <div
                key={r.productId}
                className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm space-y-2.5"
                style={sizeStripe(products.find((p) => p.id === r.productId)?.volume, r.name, products.find((p) => p.id === r.productId)?.pack)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 leading-snug">
                      {r.name}{' '}
                      <SizeChip
                        volume={products.find((p) => p.id === r.productId)?.volume}
                        pack={products.find((p) => p.id === r.productId)?.pack}
                        name={r.name}
                      />
                    </div>
                    <div className="text-xs text-slate-500">
                      Sold {formatReturnQty(r.sold, upc || undefined)} · Returned {formatReturnQty(r.back, upc || undefined)} · Left {formatReturnQty(r.left, upc || undefined)}
                      {upc >= 2 ? ` (${upc} btl/cs)` : ''}
                    </div>
                    {info && (
                      <div className={`mt-1 inline-flex items-center gap-1 text-xs font-semibold ${expired ? 'text-rose-700' : 'text-slate-500'}`}>
                        <Clock size={11} />
                        {info.batches ? `Batch ${info.batches}` : 'Batch'}
                        {info.expiry ? ` · Exp ${info.expiry}` : ''}
                        {expired ? ` · expired ${info.daysPast}d ago` : ''}
                      </div>
                    )}
                  </div>
                  {lineCredit > 0 && (
                    <span className="shrink-0 text-xs font-extrabold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-2 py-0.5 tabular-nums">
                      ₹{money(lineCredit)}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/30 p-2 space-y-1.5">
                    <div className="text-xs font-bold text-emerald-900 flex items-center justify-between gap-1">
                      <span>Restock · resell</span>
                      {rQty > 0 && (
                        <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                          {formatReturnQty(rQty, upc || undefined)}{upc >= 2 && rQty % 1 !== 0 ? ` (${rQty} cs)` : ''}
                        </span>
                      )}
                    </div>
                    <div className={`grid gap-1.5 ${upc >= 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      <label className="block">
                        <span className="block text-[11px] font-semibold text-slate-600">Crates</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={Math.floor(r.left + 0.0001)}
                          disabled={r.left === 0}
                          value={restock[r.productId] ?? ''}
                          onChange={(e) => setRestock((p) => ({ ...p, [r.productId]: e.target.value }))}
                          aria-label={`Crates of ${r.name} to restock`}
                          placeholder="0"
                          className="mt-0.5 w-full border rounded-lg bg-white px-2.5 py-1.5 text-right text-sm disabled:bg-slate-100"
                        />
                      </label>
                      {upc >= 2 && (
                        <label className="block">
                          <span className="block text-[11px] font-semibold text-slate-600">Loose btl (/{upc})</span>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            disabled={r.left === 0}
                            value={restockLoose[r.productId] ?? ''}
                            onChange={(e) => setRestockLoose((p) => ({ ...p, [r.productId]: e.target.value }))}
                            aria-label={`Loose bottles of ${r.name} to restock`}
                            placeholder="0"
                            className="mt-0.5 w-full border rounded-lg bg-white px-2.5 py-1.5 text-right text-sm disabled:bg-slate-100"
                          />
                        </label>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-200/70 bg-amber-50/30 p-2 space-y-1.5">
                    <div className="text-xs font-bold text-amber-900 flex items-center justify-between gap-1">
                      <span>Scrap · expired/bad</span>
                      {scQty > 0 && (
                        <span className="text-[11px] font-semibold text-amber-700 tabular-nums">
                          {formatReturnQty(scQty, upc || undefined)}{upc >= 2 && scQty % 1 !== 0 ? ` (${scQty} cs)` : ''}
                        </span>
                      )}
                    </div>
                    <div className={`grid gap-1.5 ${upc >= 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      <label className="block">
                        <span className="block text-[11px] font-semibold text-slate-600">Crates</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={Math.floor(r.left + 0.0001)}
                          disabled={r.left === 0}
                          value={scrap[r.productId] ?? ''}
                          onChange={(e) => setScrap((p) => ({ ...p, [r.productId]: e.target.value }))}
                          aria-label={`Crates of ${r.name} to scrap`}
                          placeholder="0"
                          className="mt-0.5 w-full border rounded-lg bg-white px-2.5 py-1.5 text-right text-sm disabled:bg-slate-100"
                        />
                      </label>
                      {upc >= 2 && (
                        <label className="block">
                          <span className="block text-[11px] font-semibold text-slate-600">Loose btl (/{upc})</span>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            disabled={r.left === 0}
                            value={scrapLoose[r.productId] ?? ''}
                            onChange={(e) => setScrapLoose((p) => ({ ...p, [r.productId]: e.target.value }))}
                            aria-label={`Loose bottles of ${r.name} to scrap`}
                            placeholder="0"
                            className="mt-0.5 w-full border rounded-lg bg-white px-2.5 py-1.5 text-right text-sm disabled:bg-slate-100"
                          />
                        </label>
                      )}
                    </div>
                  </div>
                </div>

                {!upc && r.left > 0 && (
                  <p className="text-[11px] text-slate-500">
                    Tip: set bottles per crate on this product in Products to return loose bottles.
                  </p>
                )}

                {scQty > 0 && (
                  <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5 space-y-1.5">
                    <div className="text-xs font-bold text-amber-900">
                      What happens to {formatReturnQty(scQty, upc || undefined)} scrapped?
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5" role="radiogroup" aria-label="Scrap destination">
                      {([
                        { id: 'company', label: 'Send to company', hint: 'Claim a credit note', icon: Truck },
                        { id: 'discard', label: 'Throw out', hint: 'Write off the loss', icon: Trash2 },
                        { id: 'undecided', label: 'Decide later', hint: 'Keep in godown', icon: Clock },
                      ] as const).map((o) => {
                        const on = act === o.id;
                        const Icon = o.icon;
                        return (
                          <button
                            key={o.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => setScrapAction((p) => ({ ...p, [r.productId]: o.id }))}
                            className={`flex items-center gap-2 text-left px-2.5 py-2 rounded-xl border cursor-pointer transition-colors ${
                              on ? 'bg-emerald-600 border-emerald-700 text-white' : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <Icon size={15} className="shrink-0" />
                            <span className="min-w-0">
                              <span className="block text-xs font-bold leading-tight">{o.label}</span>
                              <span className={`block text-xs leading-tight ${on ? 'text-emerald-100' : 'text-slate-500'}`}>{o.hint}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {warehouses.length > 1 && anyRestockEntered && (
          <label className="block">
            <span className="text-xs font-bold text-slate-600">Restock good stock into godown</span>
            <select
              value={restockWarehouseId}
              onChange={(e) => setRestockWarehouseId(e.target.value)}
              className="mt-1 w-full border rounded-xl px-2.5 py-2 text-sm bg-white"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}{w.code ? ` (${w.code})` : ''}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="block">
          <span className="text-xs font-bold text-slate-600">Reason</span>
          <input
            list="sales-return-reasons"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Damaged in transit"
            className="mt-1 w-full border rounded px-2 py-1.5"
          />
          <datalist id="sales-return-reasons">
            {REASONS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>

        {editReturn && (
          <label className="block">
            <span className="text-xs font-bold text-slate-600">Why is this return being corrected? *</span>
            <input
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="e.g. Wrong quantity entered, should be 12 bottles"
              className="mt-1 w-full border rounded px-2 py-1.5"
            />
            <span className="block text-xs text-slate-500 mt-1">
              Same credit note number is kept. Stock, credit and ledger follow the new quantities.
            </span>
          </label>
        )}

        {overLimit && (
          <p className="text-rose-700 font-semibold">
            Only {formatReturnQty(overLimit.left, overLimit.unitsPerCrate || undefined)} of {overLimit.name} can still be returned.
          </p>
        )}
        {error && <p className="text-rose-700 font-semibold">{error}</p>}

        {anyEntered && preview && !('error' in preview) && (
          <div className="rounded border bg-slate-50 p-2.5 space-y-0.5">
            <div className="flex justify-between">
              <span>Credit for this return</span>
              <strong>₹{money(preview.credit)}</strong>
            </div>
            <div className="flex justify-between">
              <span>Due on invoice</span>
              <span>
                ₹{money(preview.before)} → <strong>₹{money(preview.balance)}</strong>
              </span>
            </div>
            {preview.refund > 0 && (
              <div className="flex justify-between text-amber-800">
                <span>Return credit available (use on replacement bill)</span>
                <strong>₹{money(preview.refund)}</strong>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default SalesReturnModal;
