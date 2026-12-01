import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";

process.env.MRWATER_TEST = "1";
process.env.API_AUTH_REQUIRED = "true";
process.env.APP_SESSION_SECRET = "test-session-secret-key-at-least-32-chars-long";
process.env.PIN_PEPPER = "test-pin-pepper-value";
process.env.ADMIN_PASSWORD = "stage-owner-secret-password";

const store = await import("../server/supabaseStore");
const { createSecurityAndAuthSetup } = await import("../server/authMiddleware");
const { registerBillsAndDocNumbersRoutes } = await import(
  "../server/routes/billsAndDocNumbersRoutes"
);
const { registerSystemRoutes } = await import("../server/routes/systemRoutes");
const { clampBillAmountPaid, recomputeNewBillTotals } = await import(
  "../server/billValidation"
);
const { formatTripForSupabase } = await import("../server/dbHelpers");
const { billTotals, setRoundOffGrandTotal, getRoundOffGrandTotal } = await import(
  "../src/utils/billing"
);
const { calcBatchRemainingMap } = await import("../src/context/ledgerStockCalculations");
const { allocateReceipt, signedPaymentAmount } = await import(
  "../src/utils/paymentAllocation"
);
const { buildPaymentReversal } = await import("../src/utils/paymentReversal");
const { normalizeTrip } = await import("../src/utils/billing/receiptAndTrips");
const { computeTripMoney } = await import("../src/utils/tripCashExpectation");
const { checkDailyBillIntegrity } = await import("../src/utils/dailyIntegrityCheck");

import type { Bill, BillItem, InventoryBatch, PaymentRecord, Product, Trip } from "../src/types";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function buildBillApp() {
  const app = express();
  const setup = createSecurityAndAuthSetup();
  setup.applySecurityAndAuthMiddleware(app);
  registerSystemRoutes(app, setup.resolveAuth);
  registerBillsAndDocNumbersRoutes(app);
  return app;
}

async function startServer() {
  const app = buildBillApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as any;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function loginAdmin(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/admin-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  const json = (await res.json()) as any;
  assert.equal(res.status, 200);
  return json.token;
}

function resetCollections() {
  for (const k of Object.keys(store.inMemoryCollections)) {
    delete store.inMemoryCollections[k];
  }
}

test("1 & 3. billTotals rounds tax/subtotal to paisa and roundOff reconciles parts to rounded grand total", () => {
  const prevRound = getRoundOffGrandTotal();
  try {
    setRoundOffGrandTotal(true);

    // Classic ₹573.50 fractional cart across 5% and 28%/40% items
    const items: BillItem[] = [
      {
        key: "1",
        productId: 1,
        productName: "Water 500ml",
        category: "Water",
        gst: 0.18,
        priceType: "Retail",
        qty: 3,
        rate: 191.1667,
        gross: 573.5,
        discount: 0,
        amount: 573.5,
      },
    ];

    const totals = billTotals(items, "inclusive", 0);
    assert.equal(totals.total, 574);
    assert.equal(totals.subtotal, r2(totals.subtotal));
    assert.equal(totals.cgst, r2(totals.cgst));
    assert.equal(totals.sgst, r2(totals.sgst));
    assert.equal(
      r2(totals.subtotal + totals.cgst + totals.sgst + (totals.roundOff || 0)),
      totals.total,
      "subtotal + cgst + sgst + roundOff must equal grand total to the paisa",
    );

    // Paid-in-full on Cash Sale must equal rounded total (574), not raw 573.50
    const paidInFull = totals.total;
    assert.equal(r2(totals.total - paidInFull), 0);

    // Mixed slabs with 1-paisa rounding remainder still reconcile via roundOff even when opt round=false
    const mixedItems: BillItem[] = [
      {
        key: "a",
        productId: 2,
        productName: "Soda",
        category: "CSD",
        gst: 0.4,
        priceType: "Retail",
        qty: 1,
        rate: 100.33,
        gross: 100.33,
        discount: 0,
        amount: 100.33,
      },
      {
        key: "b",
        productId: 3,
        productName: "Juice",
        category: "Juice",
        gst: 0.12,
        priceType: "Retail",
        qty: 1,
        rate: 200.34,
        gross: 200.34,
        discount: 0,
        amount: 200.34,
      },
    ];
    const unroundedOpt = billTotals(mixedItems, "inclusive", 10.01, { round: false });
    assert.equal(
      r2(unroundedOpt.subtotal + unroundedOpt.cgst + unroundedOpt.sgst + (unroundedOpt.roundOff || 0)),
      unroundedOpt.total,
    );
  } finally {
    setRoundOffGrandTotal(prevRound);
  }
});

test("2. server recomputes new bill totals, clamps amountPaid to [0, total], and requires expectedAmountPaid on /payment", async () => {
  resetCollections();
  const prod: Product = {
    id: 101,
    name: "Aquafina 1L",
    sku: "AQ-1L",
    category: "Water",
    gst: 0.18,
    retail: 191.17,
    wholesale: 170,
    cost: 120,
    mrp: 220,
    stock: 20,
  };
  await store.setCollectionData("products", [prod]);
  await store.setCollectionData("warehouses", [
    { id: "wh-1", name: "Main", type: "warehouse", isDefault: true },
  ]);
  await store.setCollectionData("inventory_batches", [
    { id: "b-1", productId: 101, warehouseId: "wh-1", batchNumber: "B1", quantity: 20, receivedDate: "2026-11-01" },
  ]);
  await store.setCollectionData("customers", []);
  await store.setCollectionData("orders", []);
  await store.setCollectionData("payments", []);
  await store.setCollectionData("trips", []);
  await store.setCollectionData("billing_settings", { roundOffGrandTotal: true });

  // Unit check of clamp & recompute
  assert.equal(clampBillAmountPaid(-50, 500), 0);
  assert.equal(clampBillAmountPaid(999, 500), 500);
  const recomputed = recomputeNewBillTotals(
    {
      id: 9001,
      total: 1, // spoofed
      subtotal: 1,
      cgst: 0,
      sgst: 0,
      amountPaid: 9999, // spoofed > total
      items: [{ key: "101", productId: 101, qty: 3, rate: 191.17, discount: 0, amount: 573.51, gst: 0.18 }],
    },
    [prod],
    { roundOffGrandTotal: true },
  );
  assert.equal(recomputed.total, 574);
  assert.equal(recomputed.amountPaid, 574);
  assert.equal(
    r2(recomputed.subtotal + recomputed.cgst + recomputed.sgst + (recomputed.roundOff || 0)),
    recomputed.total,
  );

  const { server, baseUrl } = await startServer();
  try {
    const token = await loginAdmin(baseUrl);
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

    // POST /api/bills with spoofed total=10 and negative amountPaid=-100 -> server recomputes 574 & clamps paid to 0
    const postRes = await fetch(`${baseUrl}/api/bills`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: 2001,
        retailer: "Test Mart",
        date: "2026-11-30",
        warehouseId: "wh-1",
        total: 10,
        subtotal: 10,
        amountPaid: -100,
        items: [{ key: "101", productId: 101, productName: "Aquafina 1L", qty: 3, rate: 191.17, amount: 573.51, gst: 0.18 }],
      }),
    });
    assert.equal(postRes.status, 201);
    const savedOrders = (await store.getCollectionData("orders")) as any[];
    const b2001 = savedOrders.find((b) => Number(b.id) === 2001);
    assert.equal(b2001.total, 574);
    assert.equal(b2001.amountPaid, 0);

    // POST /api/bills/:id/payment without expectedAmountPaid -> 400 EXPECTED_AMOUNT_REQUIRED
    const missingExp = await fetch(`${baseUrl}/api/bills/2001/payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({ amountPaid: 200 }),
    });
    assert.equal(missingExp.status, 400);
    const missingExpJson = (await missingExp.json()) as any;
    assert.equal(missingExpJson.code, "EXPECTED_AMOUNT_REQUIRED");

    // POST /api/bills/:id/payment with wrong expectedAmountPaid -> 409 STALE
    const staleRes = await fetch(`${baseUrl}/api/bills/2001/payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({ amountPaid: 200, expectedAmountPaid: 50 }),
    });
    assert.equal(staleRes.status, 409);

    // POST /api/bills/:id/payment with over-total amountPaid -> clamped to 574
    const overPay = await fetch(`${baseUrl}/api/bills/2001/payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({ amountPaid: 9999, expectedAmountPaid: 0 }),
    });
    assert.equal(overPay.status, 200);
    const overJson = (await overPay.json()) as any;
    assert.equal(overJson.amountPaid, 574);

    // POST /api/bills/:id/payment with negative amountPaid -> clamped to 0
    const negPay = await fetch(`${baseUrl}/api/bills/2001/payment`, {
      method: "POST",
      headers,
      body: JSON.stringify({ amountPaid: -250, expectedAmountPaid: 574 }),
    });
    assert.equal(negPay.status, 200);
    const negJson = (await negPay.json()) as any;
    assert.equal(negJson.amountPaid, 0);

    // PUT /api/bills new bill recomputes totals and clamps amountPaid to total
    const putRes = await fetch(`${baseUrl}/api/bills`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        bills: [
          {
            id: 2002,
            retailer: "Second Shop",
            date: "2026-11-30",
            warehouseId: "wh-1",
            total: 99,
            amountPaid: 5000,
            items: [{ key: "101", productId: 101, productName: "Aquafina 1L", qty: 3, rate: 191.17, amount: 573.51, gst: 0.18 }],
          },
        ],
      }),
    });
    assert.equal(putRes.status, 200);
    const updatedOrders = (await store.getCollectionData("orders")) as any[];
    const b2002 = updatedOrders.find((b) => Number(b.id) === 2002);
    assert.equal(b2002.total, 574);
    assert.equal(b2002.amountPaid, 574);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("4. calcBatchRemainingMap skips already-sold batches so transfers pick unsold stock & expiry/cost", () => {
  const batches: InventoryBatch[] = [
    {
      id: "batch-old",
      productId: 1,
      warehouseId: "wh-a",
      batchNumber: "OLD-01",
      quantity: 10,
      receivedDate: "2026-10-01",
      expiryDate: "2026-12-01",
      costPrice: 100,
    },
    {
      id: "batch-new",
      productId: 1,
      warehouseId: "wh-a",
      batchNumber: "NEW-02",
      quantity: 15,
      receivedDate: "2026-11-10",
      expiryDate: "2027-06-01",
      costPrice: 115,
    },
  ];
  const bills = [
    {
      id: 1,
      retailer: "Shop A",
      date: "2026-11-15",
      warehouseId: "wh-a",
      total: 1500,
      amountPaid: 1500,
      items: [
        {
          key: "1",
          productId: 1,
          productName: "Water",
          category: "Water",
          gst: 0.18,
          priceType: "Retail",
          qty: 10,
          rate: 150,
          gross: 1500,
          discount: 0,
          amount: 1500,
          batchAllocations: [{ batchId: "batch-old", batchNumber: "OLD-01", qty: 10 }],
        },
      ],
    } as unknown as Bill,
  ];

  const remMap = calcBatchRemainingMap({
    inventoryBatches: batches,
    bills,
    productIds: [1],
  });
  assert.equal(remMap["batch-old"], 0);
  assert.equal(remMap["batch-new"], 15);
});

test("5. payment reversal lowers bill paid amount cleanly", () => {
  const orig: PaymentRecord = {
    id: "p1",
    billId: 42,
    customerName: "Apex Mart",
    paymentDate: "2026-11-28",
    amount: 500,
    mode: "cash",
    entryKind: "receipt",
    createdAt: "2026-11-28T10:00:00.000Z",
  };
  const rev = buildPaymentReversal(orig, {
    id: "p1_rev",
    today: "2026-11-30",
    nowIso: "2026-11-30T10:00:00.000Z",
    by: "Admin",
    reason: "Bounced",
  });
  const netPaid = r2(signedPaymentAmount(orig) + signedPaymentAmount(rev));
  assert.equal(netPaid, 0);

  // Also verified in integrity checker: bill still at amountPaid=500 with reversed rows is flagged
  const staleBill = {
    id: 42,
    retailer: "Apex Mart",
    date: "2026-11-28",
    subtotal: 500,
    cgst: 0,
    sgst: 0,
    total: 500,
    amountPaid: 500,
    items: [],
  } as unknown as Bill;
  const checkBefore = checkDailyBillIntegrity([staleBill], [orig, rev]);
  assert.equal(checkBefore.paidVsRows.length, 1);
  assert.equal(checkBefore.paidVsRows[0].rowsSum, 0);

  const fixedBill = { ...staleBill, amountPaid: netPaid } as Bill;
  const checkAfter = checkDailyBillIntegrity([fixedBill], [orig, rev]);
  assert.equal(checkAfter.paidVsRows.length, 0);
});

test("6. allocateReceipt reports skippedTarget when chosen invoice is missing or already paid", () => {
  const openOld: Bill = {
    id: 10,
    docNo: "INV-10",
    retailer: "Shop",
    date: "2026-11-01",
    subtotal: 300,
    cgst: 0,
    sgst: 0,
    total: 300,
    amountPaid: 0,
    items: [],
  };
  const paidChosen: Bill = {
    id: 11,
    docNo: "INV-11",
    retailer: "Shop",
    date: "2026-11-05",
    subtotal: 200,
    cgst: 0,
    sgst: 0,
    total: 200,
    amountPaid: 200,
    items: [],
  };

  const resPaid = allocateReceipt(150, [openOld, paidChosen], 11);
  assert.deepEqual(resPaid.skippedTarget, { billId: 11, reason: "already_paid" });
  assert.equal(resPaid.allocations.length, 1);
  assert.equal(resPaid.allocations[0].billId, 10);
  assert.equal(resPaid.allocations[0].amount, 150);

  const resMissing = allocateReceipt(100, [openOld, paidChosen], 999);
  assert.deepEqual(resMissing.skippedTarget, { billId: 999, reason: "missing" });
  assert.equal(resMissing.allocations[0].billId, 10);

  const resValid = allocateReceipt(100, [openOld, paidChosen], 10);
  assert.equal(resValid.skippedTarget, undefined);
});

test("7. Trip.closedDate persists/clears cleanly and closes multi-day cash gap in computeTripMoney", () => {
  const rawClosed = normalizeTrip({
    id: 7,
    vehicle: "OD02AB1234",
    date: "2026-11-28",
    closed_date: "2026-11-29",
    status: "closed",
    loaded: {},
    returned: {},
    billIds: [],
  });
  assert.equal(rawClosed.closedDate, "2026-11-29");
  assert.equal(formatTripForSupabase(rawClosed).closed_date, "2026-11-29");

  const rawReopened = normalizeTrip({ ...rawClosed, status: "out" });
  assert.equal(rawReopened.closedDate, undefined);
  assert.equal(formatTripForSupabase(rawReopened).closed_date, null);

  // Multi-day trip opened 2026-11-28, closed 2026-11-29: collects payments up to 2026-11-29, excludes 2026-11-30
  const t: Trip = {
    id: 7,
    vehicle: "V1",
    date: "2026-11-28",
    closedDate: "2026-11-29",
    status: "closed",
    salesmanId: "s1",
    salesman: "Ramesh",
    loaded: {},
    returned: {},
    billIds: [1],
  };
  const tripBill = {
    id: 1,
    tripId: 7,
    retailer: "Shop A",
    date: "2026-11-28",
    total: 1000,
    amountPaid: 1000,
    items: [],
  } as unknown as Bill;
  const payments: PaymentRecord[] = [
    {
      id: "p-day1",
      billId: 1,
      customerName: "Shop A",
      paymentDate: "2026-11-28",
      amount: 300,
      mode: "cash",
      salesmanId: "s1",
      recordedBy: "Ramesh",
      createdAt: "2026-11-28T12:00:00Z",
    },
    {
      id: "p-day2",
      billId: 1,
      customerName: "Shop A",
      paymentDate: "2026-11-29",
      amount: 400,
      mode: "cash",
      salesmanId: "s1",
      recordedBy: "Ramesh",
      createdAt: "2026-11-29T12:00:00Z",
    },
    {
      id: "p-day3-after-close",
      billId: 1,
      customerName: "Shop A",
      paymentDate: "2026-11-30",
      amount: 300,
      mode: "cash",
      salesmanId: "s1",
      recordedBy: "Ramesh",
      createdAt: "2026-11-30T12:00:00Z",
    },
  ];
  const m = computeTripMoney({ trip: t, trips: [t], bills: [tripBill], payments });
  assert.equal(m.expectedCash, 700);
});

test("8. checkDailyBillIntegrity flags payment mismatches, missing rows, and parts-vs-total discrepancies while skipping cancelled bills", () => {
  const bills: Bill[] = [
    // Clean bill
    {
      id: 1,
      docNo: "INV-1",
      retailer: "Clean Shop",
      date: "2026-11-30",
      subtotal: 495.24,
      cgst: 39.13,
      sgst: 39.13,
      roundOff: 0.5,
      total: 574,
      amountPaid: 574,
      items: [],
    },
    // Payment row sum mismatch
    {
      id: 2,
      docNo: "INV-2",
      retailer: "Mismatch Paid",
      date: "2026-11-30",
      subtotal: 500,
      cgst: 0,
      sgst: 0,
      total: 500,
      amountPaid: 500,
      items: [],
    },
    // Parts sum != total
    {
      id: 3,
      docNo: "INV-3",
      retailer: "Bad Rounding",
      date: "2026-11-30",
      subtotal: 495.24,
      cgst: 38.9,
      sgst: 38.9,
      roundOff: 0,
      total: 574,
      amountPaid: 0,
      items: [],
    },
    // Missing payment rows
    {
      id: 4,
      docNo: "INV-4",
      retailer: "Ghost Paid",
      date: "2026-11-30",
      subtotal: 200,
      cgst: 0,
      sgst: 0,
      total: 200,
      amountPaid: 200,
      items: [],
    },
    // Cancelled bill (ignored)
    {
      id: 5,
      docNo: "INV-5",
      retailer: "Cancelled",
      date: "2026-11-30",
      status: "cancelled",
      subtotal: 100,
      cgst: 0,
      sgst: 0,
      total: 999,
      amountPaid: 500,
      items: [],
    },
  ];
  const payments: PaymentRecord[] = [
    { id: "p1", billId: 1, customerName: "Clean Shop", paymentDate: "2026-11-30", amount: 574, mode: "cash", createdAt: "2026-11-30T10:00:00Z" },
    { id: "p2", billId: 2, customerName: "Mismatch Paid", paymentDate: "2026-11-30", amount: 250, mode: "cash", createdAt: "2026-11-30T10:00:00Z" },
  ];

  const report = checkDailyBillIntegrity(bills, payments, { date: "2026-11-30" });
  assert.equal(report.checkedCount, 4);
  assert.equal(report.paidVsRows.length, 2);
  const byId = new Map(report.paidVsRows.map((x) => [x.billId, x.kind]));
  assert.equal(byId.get(2), "row_sum_mismatch");
  assert.equal(byId.get(4), "missing_payment_rows");
  assert.equal(report.partsVsTotal.length, 1);
  assert.equal(report.partsVsTotal[0].billId, 3);
});
