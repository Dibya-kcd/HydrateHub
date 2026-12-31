import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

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
const { validateBillAgainstLedger } = await import("../server/billValidation");
const { formatBillForSupabase, formatTripForSupabase } = await import("../server/dbHelpers");
const { todayISO, toLocalISODate } = await import("../src/utils/dateLocal");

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
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
}

async function loginAdmin(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/admin-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  const json = (await res.json()) as any;
  assert.equal(res.status, 200);
  assert.ok(json.token);
  return json.token;
}

function resetCollections() {
  for (const k of Object.keys(store.inMemoryCollections)) {
    delete store.inMemoryCollections[k];
  }
}

const SAMPLE_PRODUCT = {
  id: 101,
  name: "Spring Water 1L",
  sku: "SW-1L",
  mrp: 200,
  price: 150,
  stock: 10,
  category: "Water",
  gstRate: 5,
};

const SAMPLE_WAREHOUSE = {
  id: "wh-main",
  name: "Main Godown",
  type: "warehouse" as const,
  isDefault: true,
};

const SAMPLE_BATCH = {
  id: "batch-1",
  productId: 101,
  warehouseId: "wh-main",
  batchNumber: "B-101",
  quantity: 10,
  receivedDate: "2026-11-01",
};

const SAMPLE_CUSTOMER = {
  id: "cust-1",
  name: "Balaji Mart",
  phone: "9876543210",
  creditLimit: 500,
  openingBalance: 0,
};

test("validateBillAgainstLedger rejects oversold godown stock and allows within-stock edits", () => {
  const baseState = {
    bills: [
      {
        id: 1,
        retailer: "Walk-in Shop",
        date: "2026-11-20",
        warehouseId: "wh-main",
        total: 600,
        amountPaid: 600,
        items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 4, price: 150 }],
      },
    ],
    products: [SAMPLE_PRODUCT as any],
    customers: [SAMPLE_CUSTOMER as any],
    payments: [],
    trips: [],
    warehouses: [SAMPLE_WAREHOUSE as any],
    inventoryBatches: [SAMPLE_BATCH as any],
    stockLedgerEntries: [],
    inventoryDispositions: [],
    audits: [],
  };

  // Remaining stock = 10 - 4 = 6. Ordering 7 must fail.
  const overStock = validateBillAgainstLedger(
    {
      id: 2,
      retailer: "Another Store",
      date: "2026-11-21",
      warehouseId: "wh-main",
      total: 1050,
      amountPaid: 1050,
      items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 7, price: 150 }],
    },
    baseState,
  );
  assert.equal(overStock.ok, false);
  if (!overStock.ok) {
    assert.equal(overStock.status, 409);
    assert.equal(overStock.code, "INSUFFICIENT_STOCK");
  }

  // Cancelled bill never triggers stock rejection.
  const cancelled = validateBillAgainstLedger(
    {
      id: 3,
      retailer: "Another Store",
      date: "2026-11-21",
      status: "cancelled",
      warehouseId: "wh-main",
      total: 15000,
      amountPaid: 0,
      items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 100, price: 150 }],
    },
    baseState,
  );
  assert.equal(cancelled.ok, true);

  // Editing existing bill #1 with docNo when remaining stock is 0 and warehouseId normalizes from "" -> "wh-main" must pass.
  const zeroRemState = {
    ...baseState,
    bills: [
      {
        ...baseState.bills[0],
        id: 1,
        docNo: "INV-101",
        warehouseId: "",
        items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 10, price: 150 }],
      },
    ],
  };
  const zeroEditOk = validateBillAgainstLedger(
    {
      ...zeroRemState.bills[0],
      warehouseId: "wh-main",
      amountPaid: 500,
    },
    { ...zeroRemState, existingBill: zeroRemState.bills[0] },
  );
  assert.equal(zeroEditOk.ok, true);

  // Editing existing bill #1 from qty 4 up to 9 uses total 9 <= 10 available -> OK.
  const editOk = validateBillAgainstLedger(
    {
      ...baseState.bills[0],
      total: 1350,
      amountPaid: 1350,
      items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 9, price: 150 }],
    },
    { ...baseState, existingBill: baseState.bills[0] },
  );
  assert.equal(editOk.ok, true);
});

test("validateBillAgainstLedger allows sales returns and unrelated edits when another product on the bill has 0 stock", () => {
  const campa = {
    id: 202,
    name: "CAMPA LEMON BOOST 150ML PET",
    sku: "CLB-150",
    mrp: 120,
    price: 100,
    stock: 0,
    category: "Beverage",
    gstRate: 12,
  };
  const bill367 = {
    id: 367,
    docNo: "INV-367",
    retailer: "Ananta Store, New Bus Stand,Kuchinda",
    date: "2026-12-20",
    warehouseId: "wh-main",
    tripId: 12,
    total: 700,
    amountPaid: 700,
    items: [
      { key: "101", productId: 101, productName: "Spring Water 1L", qty: 4, price: 150 },
      { key: "202", productId: 202, productName: "CAMPA LEMON BOOST 150ML PET", qty: 1, price: 100 },
    ],
    returns: [],
  };
  const state = {
    bills: [bill367],
    products: [SAMPLE_PRODUCT as any, campa as any],
    customers: [SAMPLE_CUSTOMER as any],
    payments: [],
    trips: [],
    warehouses: [
      SAMPLE_WAREHOUSE as any,
      { id: "wh-other", name: "Second Godown", type: "warehouse" as const, isDefault: false },
    ],
    inventoryBatches: [
      SAMPLE_BATCH as any, // product 101 has 10 total, 4 sold on #367 -> 6 available
      {
        id: "batch-202",
        productId: 202,
        warehouseId: "wh-main",
        batchNumber: "B-202",
        quantity: 1, // product 202 has 1 total, 1 sold on #367 -> 0 available elsewhere
        receivedDate: "2026-11-01",
      },
    ],
    stockLedgerEntries: [],
    inventoryDispositions: [],
    audits: [],
  };

  // Returning product 101 must succeed even if warehouseId/tripId differed from the legacy stored row
  // and product 202 (CAMPA LEMON BOOST) has 0 available stock in wh-other.
  const returnRes = validateBillAgainstLedger(
    {
      ...bill367,
      warehouseId: "wh-other",
      tripId: undefined,
      returns: [
        {
          id: "sr_1",
          creditNoteNo: "SR-2026-001",
          date: "2026-12-26",
          reason: "Damaged",
          totalCredit: 150,
          cgst: 0,
          sgst: 0,
          lines: [
            {
              productId: 101,
              productName: "Spring Water 1L",
              restockQty: 1,
              scrapQty: 0,
              credit: 150,
              cgst: 0,
              sgst: 0,
            },
          ],
        },
      ],
    },
    { ...state, existingBill: bill367 },
  );
  assert.equal(returnRes.ok, true);

  // Increasing product 101 (4 -> 5, within stock) on the same bill must NOT fail due to untouched product 202.
  const editOtherLineRes = validateBillAgainstLedger(
    {
      ...bill367,
      total: 850,
      amountPaid: 700,
      items: [
        { key: "101", productId: 101, productName: "Spring Water 1L", qty: 5, price: 150 },
        { key: "202", productId: 202, productName: "CAMPA LEMON BOOST 150ML PET", qty: 1, price: 100 },
      ],
    },
    { ...state, existingBill: bill367 },
  );
  assert.equal(editOtherLineRes.ok, true);

  // A brand-new bill asking for product 202 (0 available) must still be rejected.
  const newOverSell = validateBillAgainstLedger(
    {
      id: 368,
      retailer: "Other Shop",
      date: "2026-12-26",
      warehouseId: "wh-main",
      total: 100,
      amountPaid: 100,
      items: [
        { key: "202", productId: 202, productName: "CAMPA LEMON BOOST 150ML PET", qty: 1, price: 100 },
      ],
    },
    state,
  );
  assert.equal(newOverSell.ok, false);
  if (!newOverSell.ok) {
    assert.equal(newOverSell.code, "INSUFFICIENT_STOCK");
  }
});

test("validateBillAgainstLedger enforces customer creditLimit considering existing unpaid balance", () => {
  const state = {
    bills: [
      {
        id: 10,
        customerId: "cust-1",
        retailer: "Balaji Mart",
        phone: "9876543210",
        date: "2026-11-20",
        warehouseId: "wh-main",
        total: 350,
        amountPaid: 0,
        items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 2, price: 175 }],
      },
    ],
    products: [{ ...SAMPLE_PRODUCT, stock: 50 } as any],
    customers: [SAMPLE_CUSTOMER as any], // creditLimit = 500
    payments: [],
    trips: [],
    warehouses: [SAMPLE_WAREHOUSE as any],
    inventoryBatches: [{ ...SAMPLE_BATCH, initialQty: 50, remainingQty: 50 } as any],
    stockLedgerEntries: [],
    inventoryDispositions: [],
    audits: [],
  };

  // Existing due = 350, limit = 500 -> adding 200 unpaid (350 + 200 = 550) exceeds limit.
  const overCredit = validateBillAgainstLedger(
    {
      id: 11,
      customerId: "cust-1",
      retailer: "Balaji Mart",
      phone: "9876543210",
      date: "2026-11-21",
      warehouseId: "wh-main",
      total: 200,
      amountPaid: 0,
      items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 1, price: 200 }],
    },
    state,
  );
  assert.equal(overCredit.ok, false);
  if (!overCredit.ok) {
    assert.equal(overCredit.status, 409);
    assert.equal(overCredit.code, "CREDIT_LIMIT_EXCEEDED");
  }

  // Collecting 100 upfront leaves 100 credit -> 350 + 100 = 450 <= 500 -> OK.
  const withinCredit = validateBillAgainstLedger(
    {
      id: 11,
      customerId: "cust-1",
      retailer: "Balaji Mart",
      phone: "9876543210",
      date: "2026-11-21",
      warehouseId: "wh-main",
      total: 200,
      amountPaid: 100,
      items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 1, price: 200 }],
    },
    state,
  );
  assert.equal(withinCredit.ok, true);
});

test("POST /api/bills and PUT /api/bills enforce stock and credit limit with 409 and no mutation", async () => {
  resetCollections();
  await store.setCollectionData("products", [SAMPLE_PRODUCT]);
  await store.setCollectionData("warehouses", [SAMPLE_WAREHOUSE]);
  await store.setCollectionData("inventory_batches", [SAMPLE_BATCH]);
  await store.setCollectionData("customers", [SAMPLE_CUSTOMER]);
  await store.setCollectionData("orders", []);
  await store.setCollectionData("payments", []);
  await store.setCollectionData("trips", []);

  const { server, baseUrl } = await startServer();
  try {
    const token = await loginAdmin(baseUrl);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };

    // 1. Oversold POST -> 409 INSUFFICIENT_STOCK with bill number
    const stockFail = await fetch(`${baseUrl}/api/bills`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: 1001,
        docNo: "INV-1001",
        retailer: "Balaji Mart",
        phone: "9876543210",
        date: "2026-11-22",
        warehouseId: "wh-main",
        total: 3000,
        amountPaid: 3000,
        items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 20, price: 150 }],
      }),
    });
    assert.equal(stockFail.status, 409);
    const stockJson = (await stockFail.json()) as any;
    assert.equal(stockJson.code, "INSUFFICIENT_STOCK");
    assert.equal(stockJson.billId, 1001);
    assert.equal(stockJson.docNo, "INV-1001");
    assert.ok(String(stockJson.error).includes("INV-1001"), `Expected INV-1001 in error: ${stockJson.error}`);
    assert.equal((await store.getCollectionData("orders")).length, 0);

    // 2. Over-credit POST -> 409 CREDIT_LIMIT_EXCEEDED
    const creditFail = await fetch(`${baseUrl}/api/bills`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: 1002,
        customerId: "cust-1",
        retailer: "Balaji Mart",
        phone: "9876543210",
        date: "2026-11-22",
        warehouseId: "wh-main",
        total: 750,
        amountPaid: 100,
        items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 5, price: 150 }],
      }),
    });
    assert.equal(creditFail.status, 409);
    const creditJson = (await creditFail.json()) as any;
    assert.equal(creditJson.code, "CREDIT_LIMIT_EXCEEDED");
    assert.equal((await store.getCollectionData("orders")).length, 0);

    // 3. Valid POST -> 200
    const okRes = await fetch(`${baseUrl}/api/bills`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: 1003,
        customerId: "cust-1",
        retailer: "Balaji Mart",
        phone: "9876543210",
        date: "2026-11-22",
        warehouseId: "wh-main",
        total: 450,
        amountPaid: 0,
        items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 3, price: 150 }],
      }),
    });
    assert.equal(okRes.status, 201);
    assert.equal((await store.getCollectionData("orders")).length, 1);

    // 4. PUT /api/bills including an extra bill pushing customer past creditLimit -> 409
    const putFail = await fetch(`${baseUrl}/api/bills`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        bills: [
          {
            id: 1003,
            customerId: "cust-1",
            retailer: "Balaji Mart",
            phone: "9876543210",
            date: "2026-11-22",
            warehouseId: "wh-main",
            total: 450,
            amountPaid: 0,
            items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 3, price: 150 }],
          },
          {
            id: 1004,
            customerId: "cust-1",
            retailer: "Balaji Mart",
            phone: "9876543210",
            date: "2026-11-22",
            warehouseId: "wh-main",
            total: 300,
            amountPaid: 0,
            items: [{ key: "101", productId: 101, productName: "Spring Water 1L", qty: 2, price: 150 }],
          },
        ],
      }),
    });
    assert.equal(putFail.status, 409);
    const putJson = (await putFail.json()) as any;
    assert.equal(putJson.code, "CREDIT_LIMIT_EXCEEDED");
    assert.equal(putJson.billId, 1004);
    assert.ok(String(putJson.error).includes("#1004"), `Expected #1004 in error: ${putJson.error}`);
    assert.equal((await store.getCollectionData("orders")).length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("PUT /api/bills hydrates already-issued historical Bill #367 into empty orders cache while rejecting new oversold bills", async () => {
  resetCollections();
  await store.setCollectionData("products", [
    { id: 3, name: "CAMPA LEMON BOOST 150ML PET", sku: "CLB-150", opening: 0, retail: 240, gstRate: 0.4 },
  ]);
  await store.setCollectionData("warehouses", [SAMPLE_WAREHOUSE]);
  await store.setCollectionData("inventory_batches", [
    { id: "batch-3", productId: 3, warehouseId: "wh-main", batchNumber: "LOT-3", quantity: 0 },
  ]);
  await store.setCollectionData("customers", []);
  await store.setCollectionData("orders", []);
  await store.setCollectionData("payments", [
    {
      id: "pay_bill_367_sync",
      billId: 367,
      customerName: "Ananta Store, New Bus Stand,Kuchinda",
      paymentDate: "2026-09-19",
      amount: 720,
      mode: "cash",
      entryKind: "receipt",
    },
  ]);
  await store.setCollectionData("trips", []);
  await store.setCollectionData("doc_counters", { bill: 716 });

  const { server, baseUrl } = await startServer();
  try {
    const token = await loginAdmin(baseUrl);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };

    // Hydrating historical Bill #367 (0 stock now, already has payment row & id <= 716) must succeed.
    const hydrateRes = await fetch(`${baseUrl}/api/bills`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        bills: [
          {
            id: 367,
            docNo: "INV-367",
            retailer: "Ananta Store, New Bus Stand,Kuchinda",
            date: "2026-09-19",
            warehouseId: "wh-main",
            total: 240,
            amountPaid: 0,
            items: [
              { key: "3", productId: 3, productName: "CAMPA LEMON BOOST 150ML PET", qty: 1, price: 240 },
            ],
          },
        ],
      }),
    });
    assert.equal(hydrateRes.status, 200);
    assert.equal((await store.getCollectionData("orders")).length, 1);

    // A brand-new bill #717 (> 716, no prior payment) asking for 1 crate of 0-stock product 3 must still fail.
    const newBillFail = await fetch(`${baseUrl}/api/bills`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: 717,
        docNo: "INV-717",
        retailer: "Walk-in Shop",
        date: todayISO(),
        warehouseId: "wh-main",
        total: 240,
        amountPaid: 240,
        items: [
          { key: "3", productId: 3, productName: "CAMPA LEMON BOOST 150ML PET", qty: 1, price: 240 },
        ],
      }),
    });
    assert.equal(newBillFail.status, 409);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("PUT /api/bills hydrates historical unpaid Free Sampling Bill #247 when doc_counters.bill is stale but payments/trips reach 717", async () => {
  resetCollections();
  await store.setCollectionData("products", [
    { id: 3, name: "CAMPA LEMON BOOST 150ML PET", sku: "CLB-150", opening: 0, retail: 240, gstRate: 0.4 },
    { id: 4, name: "CAMPA ORANGE BOOST 150ML PET", sku: "COB-150", opening: 0, retail: 240, gstRate: 0.4 },
    { id: 10, name: "SOSYO JOOS APPLE 150ML PET", sku: "SJA-150", opening: 1, retail: 240, gstRate: 0.4 },
  ]);
  await store.setCollectionData("warehouses", [SAMPLE_WAREHOUSE]);
  await store.setCollectionData("inventory_batches", [
    { id: "b3", productId: 3, warehouseId: "wh-main", batchNumber: "L3", quantity: 0 },
    { id: "b4", productId: 4, warehouseId: "wh-main", batchNumber: "L4", quantity: 0 },
    { id: "b10", productId: 10, warehouseId: "wh-main", batchNumber: "L10", quantity: 1 },
  ]);
  await store.setCollectionData("customers", []);
  await store.setCollectionData("orders", []);
  // Stale doc_counters.bill = 201, while server payments/trips already record issued bills up to 717
  await store.setCollectionData("doc_counters", { bill: 201 });
  await store.setCollectionData("payments", [
    { id: "p_246", billId: 246, customerName: "Shop A", paymentDate: "2026-09-26", amount: 960, mode: "cash" },
    { id: "p_bad", billId: null, customerName: "Unlinked", paymentDate: "2026-09-26", amount: 100, mode: "cash" },
  ]);
  await store.setCollectionData("trips", [
    { id: 99, status: "closed", billIds: [715, 716, 717] },
  ]);

  const { server, baseUrl } = await startServer();
  try {
    const token = await loginAdmin(baseUrl);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };

    const hydrateRes = await fetch(`${baseUrl}/api/bills`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        bills: [
          {
            id: 247,
            docNo: "NG-247",
            retailer: "Free Sampling",
            date: "2026-09-26",
            warehouseId: "wh-main",
            subtotal: 0,
            total: 0,
            discount: 4560,
            amountPaid: 0,
            items: [
              { key: "3", productId: 3, productName: "CAMPA LEMON BOOST 150ML PET", qty: 6, price: 240 },
              { key: "4", productId: 4, productName: "CAMPA ORANGE BOOST 150ML PET", qty: 6, price: 240 },
              { key: "10", productId: 10, productName: "SOSYO JOOS APPLE 150ML PET", qty: 4, price: 240 },
            ],
          },
        ],
      }),
    });
    assert.equal(hydrateRes.status, 200);
    const savedOrders = await store.getCollectionData("orders");
    assert.equal(savedOrders.length, 1);
    assert.equal(Number(savedOrders[0].id), 247);
    assert.equal(Number((await store.getCollectionData("doc_counters")).bill), 247);

    // Brand-new bill #718 (> 717, no payment/trip) must still fail with 409 on 0 stock.
    const newBillFail = await fetch(`${baseUrl}/api/bills`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: 718,
        docNo: "INV-718",
        retailer: "Walk-in Shop",
        date: todayISO(),
        warehouseId: "wh-main",
        total: 240,
        amountPaid: 240,
        items: [
          { key: "3", productId: 3, productName: "CAMPA LEMON BOOST 150ML PET", qty: 1, price: 240 },
        ],
      }),
    });
    assert.equal(newBillFail.status, 409);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("IST date helpers convert 00:00-05:29 IST UTC instants accurately and server has no UTC date fallbacks", () => {
  // 2026-11-22T18:35:00.000Z is 2026-11-23 00:05:00 IST (+05:30).
  const midnightIst = new Date("2026-11-22T18:35:00.000Z");
  assert.equal(toLocalISODate(midnightIst), "2026-11-23");
  assert.equal(toLocalISODate(new Date("2026-11-22T23:55:00.000Z")), "2026-11-23");

  const billRow = formatBillForSupabase({ id: 99, retailer: "Test", total: 100 });
  assert.equal(billRow.date, todayISO());

  const tripRow = formatTripForSupabase({ id: "t-99", vehicle: "OD02AB1234", salesman: "A" });
  assert.equal(tripRow.date, todayISO());

  // Static guard: no UTC date slice on new Date().toISOString() or bare .toISOString().slice(0, 10) in server/
  const serverDir = path.resolve(process.cwd(), "server");
  const walkTs = (dir: string): string[] => {
    const out: string[] = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkTs(p));
      else if (p.endsWith(".ts")) out.push(p);
    }
    return out;
  };
  for (const file of walkTs(serverDir)) {
    const txt = fs.readFileSync(file, "utf8");
    assert.equal(
      /new Date\(\)\.toISOString\(\)\.slice\(0,\s*10\)/.test(txt),
      false,
      `Found UTC date fallback in ${path.relative(process.cwd(), file)}`,
    );
  }
});
