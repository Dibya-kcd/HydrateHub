import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTripMoney } from '../src/utils/tripCashExpectation';
import type { Bill, PaymentRecord, Salesman, Trip } from '../src/types';

const D = '2026-11-30';
const trip = (id: number, over: Partial<Trip> = {}): Trip =>
  ({ id, vehicle: 'V', date: D, loaded: {}, returned: {}, billIds: [], status: 'out', salesmanId: 's1', salesman: 'Ramesh', ...over }) as Trip;
const bill = (id: number, tripId: number | undefined, total: number, amountPaid: number, over: Partial<Bill> = {}): Bill =>
  ({ id, tripId, total, amountPaid, items: [], retailer: 'R' + id, status: 'active', paymentMode: 'cash', ...over }) as unknown as Bill;
let n = 0;
const pay = (billId: number | undefined, amount: number, over: Partial<PaymentRecord> = {}): PaymentRecord =>
  ({ id: 'p' + ++n, billId, customerName: 'C', paymentDate: D, amount, mode: 'cash', salesmanId: 's1', recordedBy: 'Ramesh', createdAt: D + 'T10:00:00Z', ...over }) as PaymentRecord;

test('cash on the trip bills plus old invoices collected that day', () => {
  const t = trip(1);
  const m = computeTripMoney({
    trip: t, trips: [t],
    bills: [bill(10, 1, 1000, 600), bill(5, undefined, 800, 300)],
    payments: [pay(10, 600), pay(5, 300)],
  });
  assert.equal(m.expectedCash, 900);
  assert.equal(m.oldDue, 300);
});

test('two trips on one day: cash on trip B bills is not also an old due of trip A', () => {
  const a = trip(1), b = trip(2);
  const bills = [bill(10, 1, 500, 500), bill(20, 2, 700, 700)];
  const payments = [pay(10, 500), pay(20, 700)];
  const ma = computeTripMoney({ trip: a, trips: [a, b], bills, payments });
  const mb = computeTripMoney({ trip: b, trips: [a, b], bills, payments });
  assert.equal(ma.expectedCash, 500);
  assert.equal(mb.expectedCash, 700);
});

test('a reversed receipt no longer counts, in either place', () => {
  const t = trip(1);
  const original = pay(10, 400);
  const reversal = pay(10, -400, { reversalOf: original.id, paymentDate: '2026-12-01' });
  const oldOne = pay(5, 250);
  const oldRev = pay(5, -250, { reversalOf: oldOne.id, paymentDate: '2026-12-02' });
  const m = computeTripMoney({
    trip: t, trips: [t],
    bills: [bill(10, 1, 400, 0), bill(5, undefined, 250, 0)],
    payments: [original, reversal, oldOne, oldRev],
  });
  assert.equal(m.expectedCash, 0);
});

test('legacy fallback is per bill: a bill with no payment row still counts its cash', () => {
  const t = trip(1);
  const m = computeTripMoney({
    trip: t, trips: [t],
    bills: [bill(10, 1, 500, 500), bill(11, 1, 300, 300)], // bill 11 has no payment row
    payments: [pay(10, 500)],
  });
  assert.equal(m.expectedCash, 800);
});

test('a later office collection or advance adjustment on a trip bill is not trip cash', () => {
  const t = trip(1);
  const m = computeTripMoney({
    trip: t, trips: [t],
    bills: [bill(10, 1, 1000, 1000)],
    payments: [
      pay(10, 600),
      pay(10, 300, { paymentDate: '2026-12-03', salesmanId: undefined, recordedBy: 'Admin' }),
      pay(10, 100, { mode: 'other', entryKind: 'advance_adjustment', salesmanId: undefined, recordedBy: 'Admin' }),
    ],
  });
  assert.equal(m.expectedCash, 600);
});

test('name-only trip still finds the salesman\'s own collections (id on the payment)', () => {
  const t = trip(1, { salesmanId: undefined, salesman: 'Ramesh' });
  const salesmen = [{ id: 's1', name: 'Ramesh', phone: '9000000001', active: true } as Salesman];
  const m = computeTripMoney({
    trip: t, trips: [t], salesmen,
    bills: [bill(5, undefined, 800, 300)],
    payments: [pay(5, 300)],
  });
  assert.equal(m.oldDue, 300);
});

test('another salesman\'s or the office\'s collection is not his old due', () => {
  const t = trip(1);
  const salesmen = [
    { id: 's1', name: 'Ramesh', phone: '9000000001', active: true } as Salesman,
    { id: 's2', name: 'Suresh', phone: '9000000002', active: true } as Salesman,
  ];
  const m = computeTripMoney({
    trip: t, trips: [t], salesmen,
    bills: [bill(5, undefined, 800, 500)],
    payments: [pay(5, 300, { salesmanId: 's2', recordedBy: 'Suresh' }), pay(5, 200, { salesmanId: undefined, recordedBy: 'Admin' })],
  });
  assert.equal(m.oldDue, 0);
});

test('old dues are asked on the first trip of the day only', () => {
  const a = trip(1), b = trip(2);
  const payments = [pay(5, 300)];
  const bills = [bill(5, undefined, 800, 300)];
  assert.equal(computeTripMoney({ trip: a, trips: [a, b], bills, payments }).oldDue, 300);
  assert.equal(computeTripMoney({ trip: b, trips: [a, b], bills, payments }).oldDue, 0);
});
