import test from 'node:test';
import assert from 'node:assert/strict';
import type { GRN, OrganizationProfile, SupplierCreditNote, SupplierPayment } from '../src/types';
import {
  buildSupplierPaymentReversal,
  buildSupplierPaymentRows,
  computeSupplierLedger,
  previewSupplierPaymentAllocation,
  round2,
  supplierPaymentReversalBlocker,
} from '../src/utils/supplierLedger';

const makeGrn = (overrides: Partial<GRN> & { id: string; grandTotal: number }): GRN => ({
  id: overrides.id,
  grnNumber: overrides.grnNumber || `GRN-2026-${overrides.id}`,
  supplierName: overrides.supplierName || 'Acme Beverages',
  invoiceNo: overrides.invoiceNo || `INV-${overrides.id}`,
  inwardDate: overrides.inwardDate || '2026-11-10',
  warehouseId: overrides.warehouseId || 'wh_1',
  stockPosted: overrides.stockPosted,
  items: overrides.items || [],
  totalBilledQty: 10,
  totalFreeQty: 0,
  totalReceivedQty: 10,
  totalTaxable: overrides.grandTotal,
  totalCgst: 0,
  totalSgst: 0,
  totalTax: 0,
  grandTotal: overrides.grandTotal,
  createdAt: overrides.createdAt || '2026-11-10T10:00:00.000Z',
  updatedAt: overrides.updatedAt || '2026-11-10T10:00:00.000Z',
});

test('Scenario 1: GRN partial, full, and overpaid when GRN is later edited down (excess -> advance)', () => {
  const grn1 = makeGrn({ id: 'g1', inwardDate: '2026-11-05', grandTotal: 10000 });
  const p1: SupplierPayment = {
    id: 'sp1',
    supplierName: 'Acme Beverages',
    grnId: 'g1',
    date: '2026-11-06',
    amount: 4000,
    mode: 'cash',
    createdAt: '2026-11-06T10:00:00.000Z',
  };

  // Partial
  let res = computeSupplierLedger({ grns: [grn1], supplierPayments: [p1] });
  let gRow = res.grnById.get('g1')!;
  assert.equal(gRow.status, 'Partial');
  assert.equal(gRow.paid, 4000);
  assert.equal(gRow.due, 6000);
  assert.equal(res.totalDue, 6000);

  // Full
  const p2: SupplierPayment = {
    id: 'sp2',
    supplierName: 'Acme Beverages',
    grnId: 'g1',
    date: '2026-11-07',
    amount: 6000,
    mode: 'upi',
    createdAt: '2026-11-07T10:00:00.000Z',
  };
  res = computeSupplierLedger({ grns: [grn1], supplierPayments: [p1, p2] });
  gRow = res.grnById.get('g1')!;
  assert.equal(gRow.status, 'Paid');
  assert.equal(gRow.paid, 10000);
  assert.equal(gRow.due, 0);
  assert.equal(res.totalDue, 0);
  assert.equal(res.totalAdvance, 0);

  // GRN later edited down to 8500 -> Overpaid, excess 1500 moves to supplier advance
  const editedGrn = { ...grn1, grandTotal: 8500 };
  res = computeSupplierLedger({ grns: [editedGrn], supplierPayments: [p1, p2] });
  gRow = res.grnById.get('g1')!;
  assert.equal(gRow.status, 'Overpaid');
  assert.equal(gRow.paid, 10000);
  assert.equal(gRow.due, 0);
  assert.equal(gRow.overpaid, 1500);
  assert.equal(res.totalDue, 0);
  assert.equal(res.totalAdvance, 1500);
  assert.equal(res.totalAdvancePool, 1500);
  assert.equal(res.suppliers[0].overpaidExcess, 1500);
});

test('Scenario 2: Payment reversal restores GRN & supplier due and never double-counts', () => {
  const grn = makeGrn({ id: 'g1', grandTotal: 5000 });
  const sp1: SupplierPayment = {
    id: 'sp1',
    supplierName: 'Acme Beverages',
    grnId: 'g1',
    date: '2026-11-10',
    amount: 3000,
    mode: 'bank',
    reference: 'UTR-101',
    createdAt: '2026-11-10T11:00:00.000Z',
  };
  const rev = buildSupplierPaymentReversal(sp1, {
    id: 'sp1_rev',
    nowIso: '2026-11-11T09:00:00.000Z',
    today: '2026-11-11',
    by: 'Owner',
    reason: 'Wrong UTR',
  });
  assert.equal(rev.amount, -3000);
  assert.equal(rev.reversalOf, 'sp1');

  // Cannot reverse twice or reverse the reversal row
  assert.ok(supplierPaymentReversalBlocker(sp1, [sp1, rev]));
  assert.ok(supplierPaymentReversalBlocker(rev, [sp1, rev]));

  const res = computeSupplierLedger({ grns: [grn], supplierPayments: [sp1, rev] });
  const gRow = res.grnById.get('g1')!;
  assert.equal(gRow.paid, 0);
  assert.equal(gRow.due, 5000);
  assert.equal(gRow.status, 'Unpaid');
  assert.equal(res.totalPaid, 0);
  assert.equal(res.totalDue, 5000);
});

test('Scenario 3: Opening due + GRNs dated before openingDate not double-counted; stockPosted=false still counts', () => {
  const org: Pick<OrganizationProfile, 'openingDate' | 'supplierOpeningDues'> = {
    openingDate: '2026-11-01',
    supplierOpeningDues: {
      'Acme Beverages': 12000,
    },
  };

  // Pre-opening GRN (should NOT add to purchased/due; already represented in openingDue 12000)
  const preGrn = makeGrn({ id: 'g_pre', inwardDate: '2026-10-20', grandTotal: 9000 });
  // Post-opening accounting-only GRN (stockPosted: false) MUST still count as purchase payable
  const postGrnNoStock = makeGrn({
    id: 'g_post_1',
    inwardDate: '2026-11-02',
    grandTotal: 4500,
    stockPosted: false,
  });
  // Payment made before openingDate (does NOT reduce openingDue twice)
  const prePay: SupplierPayment = {
    id: 'sp_pre',
    supplierName: 'Acme Beverages',
    grnId: 'g_pre',
    date: '2026-10-25',
    amount: 2000,
    mode: 'cash',
    createdAt: '2026-10-25T10:00:00.000Z',
  };
  // Payment made after openingDate
  const postPay: SupplierPayment = {
    id: 'sp_post',
    supplierName: 'Acme Beverages',
    grnId: 'g_post_1',
    date: '2026-11-05',
    amount: 3000,
    mode: 'upi',
    createdAt: '2026-11-05T10:00:00.000Z',
  };

  const res = computeSupplierLedger({
    grns: [preGrn, postGrnNoStock],
    supplierPayments: [prePay, postPay],
    openingPosition: org,
  });

  assert.equal(res.grnById.get('g_pre')!.isPreOpening, true);
  assert.equal(res.grnById.get('g_post_1')!.isPreOpening, false);
  assert.equal(res.totalOpeningDue, 12000);
  assert.equal(res.totalPurchased, 4500);
  assert.equal(res.totalPaid, 3000);
  // 12000 + 4500 - 3000 = 13500
  assert.equal(res.totalDue, 13500);
});

test('Scenario 4: Unlinked advance payment reduces supplier due & oldest-first allocation', () => {
  const g1 = makeGrn({ id: 'g1', inwardDate: '2026-11-01', grandTotal: 4000 });
  const g2 = makeGrn({ id: 'g2', inwardDate: '2026-11-05', grandTotal: 6000 });

  // Preview oldest-first allocation of ₹7,500 -> ₹4,000 to g1, ₹3,500 to g2, ₹0 advance
  const p1Preview = previewSupplierPaymentAllocation({
    supplierName: 'Acme Beverages',
    amount: 7500,
    grns: [g2, g1],
    supplierPayments: [],
  });
  assert.deepEqual(
    p1Preview.allocations.map((a) => ({ id: a.grnId, amt: a.amount })),
    [
      { id: 'g1', amt: 4000 },
      { id: 'g2', amt: 3500 },
    ],
  );
  assert.equal(p1Preview.advance, 0);

  let idSeq = 0;
  const rows = buildSupplierPaymentRows({
    supplierName: 'Acme Beverages',
    amount: 12000,
    date: '2026-11-08',
    mode: 'bank',
    grns: [g1, g2],
    supplierPayments: [],
    nowIso: '2026-11-08T10:00:00.000Z',
    newId: (tag) => `${tag}_${++idSeq}`,
  });

  assert.equal(rows.length, 3);
  assert.equal(rows[0].grnId, 'g1');
  assert.equal(rows[0].amount, 4000);
  assert.equal(rows[1].grnId, 'g2');
  assert.equal(rows[1].amount, 6000);
  assert.equal(rows[2].grnId, undefined);
  assert.equal(rows[2].isAdvance, true);
  assert.equal(rows[2].amount, 2000);

  // Target GRN chosen specifically (g2 first), remainder oldest-first (g1)
  const targetPreview = previewSupplierPaymentAllocation({
    supplierName: 'Acme Beverages',
    amount: 8000,
    grns: [g1, g2],
    supplierPayments: [],
    targetGrnId: 'g2',
  });
  assert.deepEqual(
    targetPreview.allocations.map((a) => ({ id: a.grnId, amt: a.amount })),
    [
      { id: 'g2', amt: 6000 },
      { id: 'g1', amt: 2000 },
    ],
  );

  // Unlinked advance directly reduces supplier due
  const advanceOnly: SupplierPayment = {
    id: 'sp_adv',
    supplierName: 'Acme Beverages',
    date: '2026-11-09',
    amount: 2500,
    mode: 'cash',
    isAdvance: true,
    createdAt: '2026-11-09T10:00:00.000Z',
  };
  const ledger = computeSupplierLedger({
    grns: [g1, g2],
    supplierPayments: [advanceOnly],
  });
  assert.equal(ledger.totalPurchased, 10000);
  assert.equal(ledger.totalPaid, 2500);
  assert.equal(ledger.totalDue, 7500);
  assert.equal(ledger.suppliers[0].unlinkedAdvance, 2500);
});

test('Scenario 7a: Paise rounding with round2 across multiple GRNs and partial payments', () => {
  const g1 = makeGrn({ id: 'g1', grandTotal: 100.33 });
  const g2 = makeGrn({ id: 'g2', grandTotal: 200.67 });
  const sp1: SupplierPayment = {
    id: 'sp1',
    supplierName: 'Acme Beverages',
    grnId: 'g1',
    date: '2026-11-10',
    amount: 33.11,
    mode: 'cash',
    createdAt: '2026-11-10T10:00:00.000Z',
  };
  const sp2: SupplierPayment = {
    id: 'sp2',
    supplierName: 'Acme Beverages',
    grnId: 'g1',
    date: '2026-11-10',
    amount: 67.22,
    mode: 'upi',
    createdAt: '2026-11-10T10:05:00.000Z',
  };
  const sp3: SupplierPayment = {
    id: 'sp3',
    supplierName: 'Acme Beverages',
    grnId: 'g2',
    date: '2026-11-10',
    amount: 100.12,
    mode: 'bank',
    createdAt: '2026-11-10T10:10:00.000Z',
  };

  const res = computeSupplierLedger({ grns: [g1, g2], supplierPayments: [sp1, sp2, sp3] });
  assert.equal(res.grnById.get('g1')!.status, 'Paid');
  assert.equal(res.grnById.get('g1')!.due, 0);
  assert.equal(res.grnById.get('g2')!.due, round2(200.67 - 100.12));
  assert.equal(res.totalDue, 100.55);
});

test('Scenario 8: Settled credit note linked via grnId reduces GRN due, supplier net balance, and payment allocation', () => {
  const g1 = makeGrn({
    id: 'grn_mumqm9e6dxya',
    grnNumber: 'GRN-2026-010',
    supplierName: 'RADHIKA ENTERPRISES',
    invoiceNo: '5',
    inwardDate: '2026-09-26',
    grandTotal: 141616.38,
  });
  const g2 = makeGrn({
    id: 'grn_2',
    grnNumber: 'GRN-2026-011',
    supplierName: 'RADHIKA ENTERPRISES',
    invoiceNo: '49/26-27',
    inwardDate: '2026-10-16',
    grandTotal: 10000,
  });

  const settledCn: SupplierCreditNote = {
    id: 'scn_mun5g5yf09n2',
    supplierName: 'RADHIKA ENTERPRISES',
    grnId: 'grn_mumqm9e6dxya',
    creditNoteNumber: '2/26-27',
    creditNoteDate: '2026-09-28',
    expectedAmount: 3996,
    actualAmount: 3996,
    status: 'settled',
    notes: 'Linked disposition disp_mun04zc0l8oc',
    createdAt: '2026-09-28T10:00:00.000Z',
    updatedAt: '2026-09-28T10:00:00.000Z',
  };

  // Unsettled, zero-amount legacy, and known duplicate scn_mun0c32l27o8 must be ignored
  const pendingCn: SupplierCreditNote = {
    id: 'scn_pending',
    supplierName: 'RADHIKA ENTERPRISES',
    grnId: 'grn_2',
    creditNoteNumber: '3/26-27',
    expectedAmount: 1000,
    actualAmount: 500,
    status: 'partially_credited',
    notes: '',
    createdAt: '2026-10-18T10:00:00.000Z',
    updatedAt: '2026-10-18T10:00:00.000Z',
  };
  const zeroLegacyCn: SupplierCreditNote = {
    id: 'scn_mugr_zero',
    supplierName: 'RADHIKA ENTERPRISES',
    grnId: 'grn_2',
    expectedAmount: 0,
    actualAmount: 0,
    status: 'Settled' as unknown as SupplierCreditNote['status'],
    notes: '',
    createdAt: '2026-10-18T10:00:00.000Z',
    updatedAt: '2026-10-18T10:00:00.000Z',
  };
  const duplicateLegacyCn: SupplierCreditNote = {
    ...settledCn,
    id: 'scn_mun0c32l27o8',
  };
  const duplicateDispCn: SupplierCreditNote = {
    ...settledCn,
    id: 'scn_dup_2',
  };

  const ledger = computeSupplierLedger({
    grns: [g1, g2],
    supplierPayments: [],
    supplierCreditNotes: [settledCn, pendingCn, zeroLegacyCn, duplicateLegacyCn, duplicateDispCn],
  });

  const g1Row = ledger.grnById.get('grn_mumqm9e6dxya')!;
  assert.equal(g1Row.credited, 3996);
  assert.equal(g1Row.due, 137620.38);
  assert.equal(g1Row.status, 'Partial');
  assert.equal(g1Row.linkedCreditNotes.length, 1);

  const g2Row = ledger.grnById.get('grn_2')!;
  assert.equal(g2Row.credited, 0);
  assert.equal(g2Row.due, 10000);
  assert.equal(g2Row.status, 'Unpaid');

  assert.equal(ledger.totalCredited, 3996);
  assert.equal(ledger.totalDue, round2(137620.38 + 10000));
  assert.equal(ledger.suppliers[0].creditedTotal, 3996);
  assert.equal(ledger.suppliers[0].settledCreditNotes.length, 1);

  // Payment allocation respects reduced GRN due (only allocates remaining 137620.38 to g1, spillover goes to g2)
  const preview = previewSupplierPaymentAllocation({
    supplierName: 'RADHIKA ENTERPRISES',
    amount: 140000,
    grns: [g1, g2],
    supplierPayments: [],
    supplierCreditNotes: [settledCn],
  });
  assert.deepEqual(
    preview.allocations.map((a) => ({ id: a.grnId, amt: a.amount })),
    [
      { id: 'grn_mumqm9e6dxya', amt: 137620.38 },
      { id: 'grn_2', amt: 2379.62 },
    ],
  );
  assert.equal(preview.advance, 0);

  let seq = 0;
  const rows = buildSupplierPaymentRows({
    supplierName: 'RADHIKA ENTERPRISES',
    amount: 140000,
    date: '2026-10-20',
    mode: 'bank',
    grns: [g1, g2],
    supplierPayments: [],
    supplierCreditNotes: [settledCn],
    nowIso: '2026-10-20T10:00:00.000Z',
    newId: (tag) => `${tag}_${++seq}`,
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].amount, 137620.38);
  assert.equal(rows[1].amount, 2379.62);
});

