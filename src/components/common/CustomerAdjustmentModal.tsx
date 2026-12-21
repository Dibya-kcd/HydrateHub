import React, { useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type {
  CustomerAdjustment,
  CustomerAdjustmentCategory,
  CustomerAdjustmentDirection,
} from "../../types";
import { todayISO } from "../../utils/dateLocal";
import { money } from "../../utils/billing";
import { signedAdjustmentAmount } from "../../utils/customerAdjustments";
import { BodyPortal } from "../ui/BodyPortal";

interface Props {
  customerName: string;
  /** Current raw account balance (+ = due, - = advance). */
  currentRawBalance: number;
  /** When set, edits an existing adjustment instead of creating a new one. */
  adjustmentToEdit?: CustomerAdjustment | null;
  onClose: () => void;
  onSave: (payload: {
    date: string;
    direction: CustomerAdjustmentDirection;
    category: CustomerAdjustmentCategory;
    amount: number;
    note?: string;
  }) => boolean;
}

const CATEGORIES: {
  id: CustomerAdjustmentCategory;
  label: string;
  defaultDirection: CustomerAdjustmentDirection;
}[] = [
  { id: "transportation", label: "Transportation", defaultDirection: "debit" },
  { id: "discount", label: "Discount", defaultDirection: "credit" },
  { id: "rounding", label: "Rounding", defaultDirection: "credit" },
  { id: "other", label: "Other", defaultDirection: "debit" },
];

export const CustomerAdjustmentModal: React.FC<Props> = ({
  customerName,
  currentRawBalance,
  adjustmentToEdit,
  onClose,
  onSave,
}) => {
  const [direction, setDirection] = useState<CustomerAdjustmentDirection>(
    adjustmentToEdit?.direction || "debit",
  );
  const [category, setCategory] = useState<CustomerAdjustmentCategory>(
    adjustmentToEdit?.category || "transportation",
  );
  const [amount, setAmount] = useState<string>(
    adjustmentToEdit ? String(adjustmentToEdit.amount) : "",
  );
  const [date, setDate] = useState<string>(adjustmentToEdit?.date || todayISO());
  const [note, setNote] = useState<string>(adjustmentToEdit?.note || "");
  const [error, setError] = useState<string | null>(null);

  const numericAmount = Math.round((Number(String(amount).replace(/,/g, "")) || 0) * 100) / 100;
  const oldImpact = adjustmentToEdit ? signedAdjustmentAmount(adjustmentToEdit) : 0;
  const baseRaw = Math.round((currentRawBalance - oldImpact) * 100) / 100;
  const newImpact =
    numericAmount > 0 ? signedAdjustmentAmount({ direction, amount: numericAmount }) : 0;
  const previewRaw = Math.round((baseRaw + newImpact) * 100) / 100;

  const formatBal = (val: number) =>
    val < -0.004
      ? `₹${money(Math.abs(val))} Advance`
      : val > 0.004
        ? `₹${money(val)} Due`
        : "₹0.00 Settled";

  const handleCategoryPick = (cat: (typeof CATEGORIES)[number]) => {
    setCategory(cat.id);
    if (!adjustmentToEdit) {
      setDirection(cat.defaultDirection);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(numericAmount > 0)) {
      setError("Enter an adjustment amount greater than zero.");
      return;
    }
    if (!date) {
      setError("Choose a valid date.");
      return;
    }
    const ok = onSave({
      date: date.slice(0, 10),
      direction,
      category,
      amount: numericAmount,
      note: note.trim() || undefined,
    });
    if (ok) onClose();
  };

  return (
    <BodyPortal>
      <div
        data-esc-close
        className="fixed inset-0 z-[110] flex items-start sm:items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-adjustment-title"
        onClick={onClose}
      >
        <div
          className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden my-auto"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 py-4 flex items-center justify-between bg-[var(--primary)] text-white">
            <div className="flex items-center gap-2 min-w-0">
              <SlidersHorizontal size={18} className="shrink-0" />
              <div className="min-w-0">
                <h2 id="customer-adjustment-title" className="font-bold text-base leading-tight">
                  {adjustmentToEdit ? "Edit Account Adjustment" : "Adjust Customer Balance"}
                </h2>
                <p className="text-xs text-white/75 truncate">{customerName}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              title="Close"
              aria-label="Close dialog"
            >
              <X size={18} />
            </button>
          </div>

          <form onSubmit={submit} className="p-5 space-y-4">
            {/* Direction toggle */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">Adjustment Type</div>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Adjustment direction">
                <button
                  type="button"
                  aria-pressed={direction === "debit"}
                  onClick={() => setDirection("debit")}
                  className={`min-h-[46px] px-3 py-2 rounded-xl text-xs font-bold border leading-tight text-center cursor-pointer transition-colors ${
                    direction === "debit"
                      ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-rose-50"
                  }`}
                >
                  + Add to Due
                  <span className={`block text-[10.5px] font-medium mt-0.5 ${direction === "debit" ? "text-rose-100" : "text-slate-500"}`}>
                    Charge / Transport
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={direction === "credit"}
                  onClick={() => setDirection("credit")}
                  className={`min-h-[46px] px-3 py-2 rounded-xl text-xs font-bold border leading-tight text-center cursor-pointer transition-colors ${
                    direction === "credit"
                      ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-emerald-50"
                  }`}
                >
                  − Discount / Credit
                  <span className={`block text-[10.5px] font-medium mt-0.5 ${direction === "credit" ? "text-emerald-100" : "text-slate-500"}`}>
                    Reduce Due / +Advance
                  </span>
                </button>
              </div>
            </div>

            {/* Category quick picks */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">Reason Category</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="group" aria-label="Reason category">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={category === cat.id}
                    onClick={() => handleCategoryPick(cat)}
                    className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                      category === cat.id
                        ? "bg-[var(--primary)] text-white border-[var(--primary)]"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Amount + Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-slate-700">
                Amount (₹) *
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 focus:border-[var(--primary)]"
                  required
                  autoFocus
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Date *
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 focus:border-[var(--primary)]"
                  required
                />
              </label>
            </div>

            {/* Note */}
            <label className="block text-xs font-semibold text-slate-700">
              Note / Remarks (optional)
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 focus:border-[var(--primary)]"
                placeholder={
                  category === "transportation"
                    ? "e.g. Auto / tempo delivery fare"
                    : category === "discount"
                      ? "e.g. Agreed bulk discount"
                      : "e.g. Reason for adjustment"
                }
              />
            </label>

            {/* Live balance preview */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2 text-slate-600">
                <span>Current balance</span>
                <span className="font-semibold tabular-nums">{formatBal(currentRawBalance)}</span>
              </div>
              {numericAmount > 0 && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80">
                  <span className="font-bold text-slate-800">After adjustment</span>
                  <span
                    className={`font-black tabular-nums ${
                      previewRaw > 0.004 ? "text-rose-700" : "text-emerald-700"
                    }`}
                  >
                    {formatBal(previewRaw)}
                  </span>
                </div>
              )}
              <p className="text-[11px] text-slate-500 pt-0.5">
                Account adjustment only — does not affect Cash Book or Daily Collections.
              </p>
            </div>

            {error && <p className="text-xs text-rose-700 font-semibold">{error}</p>}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-[var(--primary)] text-white text-sm font-semibold hover:opacity-95 cursor-pointer"
              >
                {adjustmentToEdit ? "Save Changes" : "Save Adjustment"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </BodyPortal>
  );
};
