import type { Bill, PaymentRecord } from '../types';
import { isRefundRow, signedPaymentAmount } from './paymentAllocation';

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface PaidVsRowsIssue {
  billId: number;
  docNo: string;
  date: string;
  retailer: string;
  total: number;
  billPaid: number;
  rowsSum: number;
  rowCount: number;
  diff: number;
  kind: 'row_sum_mismatch' | 'missing_payment_rows';
}

export interface PartsVsTotalIssue {
  billId: number;
  docNo: string;
  date: string;
  retailer: string;
  subtotal: number;
  cgst: number;
  sgst: number;
  roundOff: number;
  partsSum: number;
  total: number;
  diff: number;
}

export interface DailyIntegrityResult {
  checkedCount: number;
  paidVsRows: PaidVsRowsIssue[];
  partsVsTotal: PartsVsTotalIssue[];
}

/**
 * Daily integrity audit over active (non-cancelled) bills:
 * 1) `paidVsRows`: flags bills whose `amountPaid` differs from their linked payment rows
 *    (or shows a non-zero `amountPaid` with zero backing payment rows).
 * 2) `partsVsTotal`: flags bills whose `subtotal + cgst + sgst + (roundOff || 0)` does not equal `total`.
 */
export function checkDailyBillIntegrity(
  bills: Bill[],
  payments: PaymentRecord[],
  opts?: { date?: string; inPeriod?: (dateStr: string) => boolean },
): DailyIntegrityResult {
  const refundIds = new Set<string>();
  for (const p of payments || []) {
    if (p.id && isRefundRow(p)) refundIds.add(String(p.id));
  }

  const linkedSum = new Map<number, number>();
  const linkedCount = new Map<number, number>();
  for (const p of payments || []) {
    if (isRefundRow(p) || (p.reversalOf && refundIds.has(String(p.reversalOf)))) continue;
    if (p.billId != null && Number(p.billId) > 0) {
      const bId = Number(p.billId);
      linkedSum.set(bId, r2((linkedSum.get(bId) || 0) + signedPaymentAmount(p)));
      linkedCount.set(bId, (linkedCount.get(bId) || 0) + 1);
    }
  }

  const paidVsRows: PaidVsRowsIssue[] = [];
  const partsVsTotal: PartsVsTotalIssue[] = [];
  let checkedCount = 0;

  for (const b of bills || []) {
    if (!b || b.status === 'cancelled' || (b as any).cancelled || b.cancellation) continue;
    const d = String(b.date || '').slice(0, 10);
    if (opts?.date && d !== opts.date.slice(0, 10)) continue;
    if (opts?.inPeriod && !opts.inPeriod(d)) continue;

    checkedCount++;
    const docNo = String(b.docNo || `#${b.id}`);
    const total = r2(Number(b.total) || 0);
    const billPaid = r2(Number(b.amountPaid) || 0);
    const rowCount = linkedCount.get(Number(b.id)) || 0;
    const rowsRaw = linkedSum.get(Number(b.id)) || 0;

    if (rowCount > 0) {
      const clampedRows = r2(Math.min(total, Math.max(0, rowsRaw)));
      const diff = r2(billPaid - clampedRows);
      if (Math.abs(diff) > 0.005) {
        paidVsRows.push({
          billId: b.id,
          docNo,
          date: d,
          retailer: b.retailer || '',
          total,
          billPaid,
          rowsSum: clampedRows,
          rowCount,
          diff,
          kind: 'row_sum_mismatch',
        });
      }
    } else if (billPaid > 0.005) {
      paidVsRows.push({
        billId: b.id,
        docNo,
        date: d,
        retailer: b.retailer || '',
        total,
        billPaid,
        rowsSum: 0,
        rowCount: 0,
        diff: billPaid,
        kind: 'missing_payment_rows',
      });
    }

    const subtotal = r2(Number(b.subtotal) || 0);
    const cgst = r2(Number(b.cgst) || 0);
    const sgst = r2(Number(b.sgst) || 0);
    const roundOff = r2(Number(b.roundOff) || 0);
    const partsSum = r2(subtotal + cgst + sgst + roundOff);
    const partsDiff = r2(total - partsSum);
    if (Math.abs(partsDiff) > 0.005) {
      partsVsTotal.push({
        billId: b.id,
        docNo,
        date: d,
        retailer: b.retailer || '',
        subtotal,
        cgst,
        sgst,
        roundOff,
        partsSum,
        total,
        diff: partsDiff,
      });
    }
  }

  paidVsRows.sort((a, b) => (a.date === b.date ? b.billId - a.billId : b.date.localeCompare(a.date)));
  partsVsTotal.sort((a, b) => (a.date === b.date ? b.billId - a.billId : b.date.localeCompare(a.date)));

  return { checkedCount, paidVsRows, partsVsTotal };
}
