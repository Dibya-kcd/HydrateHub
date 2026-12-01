import type { Bill, PaymentRecord, Salesman, Trip } from '../types';
import { billBelongsToTrip } from './billing';
import { billBalance } from './salesReturns';
import { makeSalesmanMatcher } from './salesmanMatch';
import { isReversalRow, reversedPaymentIds } from './paymentReversal';

export interface TripMoney {
  gross: number;
  credit: number;
  nonCash: number;
  oldDue: number;
  adjust: number;
  expectedCash: number;
}

const day = (s?: string | null) => String(s || '').slice(0, 10);
const payDay = (p: Pick<PaymentRecord, 'paymentDate' | 'createdAt'>) => day(p.paymentDate || p.createdAt);
const norm = (s?: string | null) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Cash a salesman is expected to hand in when a trip is settled:
 *   expectedCash = cash receipts on this trip's bills + cash he collected that day on other (old) invoices.
 *
 * Rules (each one closes a gap that used to over- or under-state the figure):
 *  - A cancelled (reversed) receipt and its reversal row are both ignored, so it never counts as cash.
 *  - A bill's own cash is read from its receipt rows; `amountPaid` is used only for a legacy bill that has no
 *    payment row at all (never mixed with later office collections or advance adjustments).
 *  - Cash taken on another trip's bills the same day is NOT an "old due" of this trip when that other trip
 *    belongs to the same salesman: it is counted once, on its own trip.
 *  - The salesman on a payment is matched with the same matcher used elsewhere (id, phone, name), and a trip
 *    that only has a typed name is resolved to the salesman record when exactly one has that name.
 *  - Old dues are counted on the first trip of the day only, so they can never be asked for twice.
 */
export function computeTripMoney(args: {
  trip: Trip;
  trips: Trip[];
  bills: Bill[];
  payments: PaymentRecord[];
  salesmen?: Salesman[];
}): TripMoney {
  const { trip, trips, bills, payments, salesmen = [] } = args;
  const tripDay = day(trip.date);
  const closedDay = trip.status === 'closed' ? day(trip.closedDate) : '';
  const cutoffDay = closedDay && (!tripDay || closedDay >= tripDay) ? closedDay : tripDay;

  const mine = bills.filter((b) => b.status !== 'cancelled' && billBelongsToTrip(trip, b));
  const ids = new Set(mine.map((b) => b.id));
  let gross = 0;
  let collected = 0;
  let credit = 0;
  for (const b of mine) {
    gross += Number(b.total) || 0;
    collected += Number(b.amountPaid) || 0;
    credit += Math.max(0, billBalance(b));
  }

  const reversed = reversedPaymentIds(payments);
  const isLive = (p: PaymentRecord) => !isReversalRow(p) && !reversed.has(String(p.id));

  // Cash on the trip's bills: receipts dated on/before the close date (or dispatch date if open/unspecified),
  // excluding later office collections and advance adjustments.
  const receipts = payments.filter((p) => {
    if (p.billId == null || !ids.has(p.billId) || p.isAdvance || p.isRefund) return false;
    if (!isLive(p)) return false;
    if ((Number(p.amount) || 0) <= 0) return false;
    if (p.entryKind === 'advance_adjustment' || (p.referenceNote || '').startsWith('Advance / credit adjusted')) return false;
    const d = payDay(p);
    if (cutoffDay && d && d > cutoffDay) return false;
    return true;
  });
  const billsWithAnyRow = new Set<number>();
  for (const p of payments) if (p.billId != null && ids.has(p.billId)) billsWithAnyRow.add(Number(p.billId));
  const cashFromReceipts = receipts.filter((p) => p.mode === 'cash').reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const cashFromLegacyBills = mine
    .filter((b) => !billsWithAnyRow.has(Number(b.id)) && b.paymentMode === 'cash')
    .reduce((s, b) => s + (Number(b.amountPaid) || 0), 0);
  const cashOnBills = cashFromReceipts + cashFromLegacyBills;
  const nonCash = Math.max(0, collected - cashOnBills);

  // Who is this salesman? Resolve a name-only trip to the salesman record when exactly one has that name.
  const byName = trip.salesmanId ? [] : salesmen.filter((s) => norm(s.name) === norm(trip.salesman));
  const me = {
    id: trip.salesmanId || (byName.length === 1 ? byName[0].id : undefined),
    name: trip.salesman,
    phone: trip.salesmanPhone,
  };
  const matcher = makeSalesmanMatcher(me, salesmen);
  const tripIsMine = (t: Trip) => matcher({ salesmanId: t.salesmanId, salesman: t.salesman });
  const paymentIsMine = (p: PaymentRecord) => matcher({ salesmanId: p.salesmanId, salesman: p.recordedBy });

  const sameDay = trips
    .filter((t) => day(t.date) === tripDay && (Number(t.id) === Number(trip.id) || tripIsMine(t)))
    .sort((a, b) => Number(a.id) - Number(b.id));
  const isFirstOfDay = !sameDay.length || Number(sameDay[0].id) === Number(trip.id);

  // Bills of this salesman's trips that day: their cash belongs to those trips, not to "old dues".
  const sameDayBillIds = new Set<number>();
  for (const t of sameDay) for (const b of bills) if (b.status !== 'cancelled' && billBelongsToTrip(t, b)) sameDayBillIds.add(b.id);

  const oldDue = isFirstOfDay
    ? payments
        .filter(
          (p) =>
            p.mode === 'cash' &&
            isLive(p) &&
            payDay(p) === tripDay &&
            !(p.billId != null && sameDayBillIds.has(p.billId)) &&
            paymentIsMine(p),
        )
        .reduce((s, p) => s + (Number(p.amount) || 0), 0)
    : 0;

  const adjust = gross - credit - nonCash - cashOnBills; // returns / discounts etc. that are neither cash nor credit
  return { gross, credit, nonCash, oldDue, adjust, expectedCash: cashOnBills + oldDue };
}
