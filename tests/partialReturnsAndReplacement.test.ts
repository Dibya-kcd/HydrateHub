import assert from "node:assert/strict";
import test from "node:test";
import type { Bill, PaymentRecord } from "../src/types";
import {
  billBalance,
  billNetTotal,
  billRefundDue,
  buildSalesReturn,
  combineCratesAndUnits,
  formatReturnQty,
  returnableQtyByProduct,
  splitCratesAndUnits,
} from "../src/utils/salesReturns";
import { calcAdvanceAllocationPlan } from "../src/context/ledgerPaymentCalculations";
import { summarizeCollections } from "../src/utils/collectionSummary";
import { sumCustomerRecordedPaid } from "../src/utils/paymentAllocation";

const makeBill = (overrides: Partial<Bill> = {}): Bill => ({
  id: 101,
  retailer: "Shree Traders",
  phone: "9876543210",
  date: "2026-12-20",
  items: [
    {
      productId: 1,
      productName: "Water 500ml",
      qty: 1,
      rate: 300,
      amount: 300,
      gst: 18,
      batchAllocations: [{ batchId: "b1", batchNumber: "B-001", qty: 1 }],
    },
  ],
  subtotal: 254.24,
  cgst: 22.88,
  sgst: 22.88,
  discount: 0,
  total: 300,
  amountPaid: 300,
  paymentMode: "cash",
  warehouseId: "wh1",
  status: "active",
  ...overrides,
});

test("partial crate helpers convert, split, and format loose bottles cleanly", () => {
  assert.equal(combineCratesAndUnits(0, 12, 30), 0.4);
  assert.equal(combineCratesAndUnits(1, 12, 30), 1.4);
  assert.equal(combineCratesAndUnits(0, 7, 24), 0.2917);

  assert.deepEqual(splitCratesAndUnits(0.4, 30), { crates: 0, units: 12 });
  assert.deepEqual(splitCratesAndUnits(1.4, 30), { crates: 1, units: 12 });
  assert.deepEqual(splitCratesAndUnits(0.2917, 24), { crates: 0, units: 7 });

  assert.equal(formatReturnQty(2, 30), "2 cs");
  assert.equal(formatReturnQty(0.4, 30), "12 btl");
  assert.equal(formatReturnQty(1.4, 30), "1 cs + 12 btl");
  assert.equal(formatReturnQty(0, 30), "0 cs");
  assert.equal(formatReturnQty(0.4), "0.4 cs");
});

test("buildSalesReturn handles 12/30 loose return and subsequent 18/30 return to exact bill total", () => {
  const bill = makeBill();

  // First return: 12/30 bottles restocked
  const r1 = buildSalesReturn(
    bill,
    [{ productId: 1, restockQty: combineCratesAndUnits(0, 12, 30), scrapQty: 0, unitsPerCrate: 30 }],
    {
      id: "sr1",
      creditNoteNo: "SR-2026-001",
      date: "2026-12-21",
      reason: "Loose bottles returned",
      batchWarehouse: { b1: "wh1" },
      unitsPerCrateByProduct: { 1: 30 },
    },
  );
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.equal(r1.value.totalCredit, 120);
  assert.equal(r1.value.lines[0].restockQty, 0.4);
  assert.equal(r1.value.lines[0].unitsPerCrate, 30);
  assert.equal(r1.value.lines[0].restockUnits, 12);
  assert.deepEqual(r1.value.lines[0].batchRestocks, [
    { batchId: "b1", batchNumber: "B-001", warehouseId: "wh1", qty: 0.4 },
  ]);

  const billAfterR1: Bill = { ...bill, returns: [r1.value] };
  assert.equal(returnableQtyByProduct(billAfterR1)[1], 0.6);
  assert.equal(billNetTotal(billAfterR1), 180);
  assert.equal(billRefundDue(billAfterR1), 120);

  // Over-return check: 19/30 should fail when only 18/30 remains
  const over = buildSalesReturn(
    billAfterR1,
    [{ productId: 1, restockQty: 0, scrapQty: combineCratesAndUnits(0, 19, 30), unitsPerCrate: 30 }],
    { id: "sr2", creditNoteNo: "SR-2026-002", date: "2026-12-22", reason: "Too many", unitsPerCrateByProduct: { 1: 30 } },
  );
  assert.equal(over.ok, false);

  // Second return: remaining 18/30 scrapped
  const r2 = buildSalesReturn(
    billAfterR1,
    [{ productId: 1, restockQty: 0, scrapQty: combineCratesAndUnits(0, 18, 30), unitsPerCrate: 30, scrapAction: "company" }],
    { id: "sr2", creditNoteNo: "SR-2026-002", date: "2026-12-22", reason: "Damaged", unitsPerCrateByProduct: { 1: 30 } },
  );
  assert.equal(r2.ok, true);
  if (!r2.ok) return;
  assert.equal(r2.value.totalCredit, 180);
  assert.equal(r2.value.lines[0].scrapUnits, 18);
  assert.equal(r2.value.lines[0].scrapAction, "company");

  const billAfterR2: Bill = { ...bill, returns: [r1.value, r2.value] };
  assert.equal(returnableQtyByProduct(billAfterR2)[1], 0);
  assert.equal(billNetTotal(billAfterR2), 0);
  assert.equal(billRefundDue(billAfterR2), 300);
});

test("buildSalesReturn rejects non-integer crates when unitsPerCrate is missing", () => {
  const bill = makeBill();
  const res = buildSalesReturn(
    bill,
    [{ productId: 1, restockQty: 0.4, scrapQty: 0 }],
    { id: "sr1", creditNoteNo: "SR-2026-001", date: "2026-12-21", reason: "Loose" },
  );
  assert.equal(res.ok, false);
});

test("3-step replacement flow settles replacement bill without double-counting Collection / Received", () => {
  // Original Bill #1: ₹1,000 paid in full
  const origBill = makeBill({
    id: 1,
    items: [{ productId: 1, productName: "Water 500ml", qty: 5, rate: 200, amount: 1000, gst: 0 }],
    subtotal: 1000,
    cgst: 0,
    sgst: 0,
    total: 1000,
    amountPaid: 1000,
    paymentMode: "cash",
  });
  const origPayment: PaymentRecord = {
    id: "pay_1",
    billId: 1,
    customerName: "Shree Traders",
    customerPhone: "9876543210",
    paymentDate: "2026-12-20",
    amount: 1000,
    mode: "cash",
    entryKind: "receipt",
    recordedBy: "Admin",
    createdAt: "2026-12-20T10:00:00Z",
  };

  // Step 1: Return 2 crates (₹400 credit)
  const retRes = buildSalesReturn(
    origBill,
    [{ productId: 1, restockQty: 0, scrapQty: 2, scrapAction: "company" }],
    { id: "sr1", creditNoteNo: "SR-2026-001", date: "2026-12-21", reason: "Expired" },
  );
  assert.equal(retRes.ok, true);
  if (!retRes.ok) return;
  const bill1AfterReturn: Bill = { ...origBill, returns: [retRes.value] };
  assert.equal(billNetTotal(bill1AfterReturn), 600);
  assert.equal(billRefundDue(bill1AfterReturn), 400);

  // Step 2: Replacement Bill #2 for ₹400 on Credit (₹0 paid)
  const replBill = makeBill({
    id: 2,
    date: "2026-12-21",
    items: [{ productId: 1, productName: "Water 500ml", qty: 2, rate: 200, amount: 400, gst: 0 }],
    subtotal: 400,
    cgst: 0,
    sgst: 0,
    total: 400,
    amountPaid: 0,
    paymentMode: "credit",
  });

  // Step 3: Apply return credit to replacement bill #2
  const plan = calcAdvanceAllocationPlan({
    ledCustomer: null,
    ledBills: [bill1AfterReturn, replBill],
    ledPayments: [origPayment],
    allBills: [bill1AfterReturn, replBill],
    allPayments: [origPayment],
    onlyBillId: 2,
    recordedBy: "Admin",
  });
  assert.equal(plan.applied, 400);

  const updatedBill1 = plan.billUpdates.get(1)!;
  const updatedBill2 = plan.billUpdates.get(2)!;
  assert.equal(billBalance(updatedBill1), 0);
  assert.equal(billRefundDue(updatedBill1), 0);
  assert.equal(billBalance(updatedBill2), 0);

  const allPayments = [...plan.newRows, origPayment];
  const collections = summarizeCollections({
    bills: [updatedBill1, updatedBill2],
    payments: allPayments,
    inPeriod: () => true,
  });
  assert.equal(collections.total, 1000);
  assert.equal(sumCustomerRecordedPaid(allPayments), 1000);
  assert.equal(billNetTotal(updatedBill1) + billNetTotal(updatedBill2), 1000);
});
