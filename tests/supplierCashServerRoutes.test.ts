import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";

process.env.MRWATER_TEST = "1";
process.env.API_AUTH_REQUIRED = "true";
process.env.APP_SESSION_SECRET = "test-session-secret-key-at-least-32-chars-long";
process.env.PIN_PEPPER = "test-pin-pepper-value";

const memStorage = new Map<string, string>();
if (typeof (globalThis as any).localStorage === "undefined") {
  (globalThis as any).localStorage = {
    getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memStorage.delete(k);
    },
    clear: () => memStorage.clear(),
  };
}

const serverAuth = await import("../server-auth");
const store = await import("../server/supabaseStore");
const { createSecurityAndAuthSetup } = await import("../server/authMiddleware");
const { registerSyncAndActivityRoutes } = await import("../server/routes/syncAndActivityRoutes");
const { registerSupplierPayablesAndCashRoutes } = await import(
  "../server/routes/supplierPayablesAndCashRoutes"
);

function createApp() {
  const app = express();
  const setup = createSecurityAndAuthSetup();
  setup.applySecurityAndAuthMiddleware(app);
  registerSyncAndActivityRoutes(app, setup.resolveAuth);
  registerSupplierPayablesAndCashRoutes(app, setup.resolveAuth);
  return app;
}

async function seedData() {
  for (const k of Object.keys(store.inMemoryCollections)) {
    delete store.inMemoryCollections[k];
  }
  const s1Hash = await serverAuth.hashPinSecure("1234", process.env.PIN_PEPPER!);
  await store.setCollectionData("salesmen", [
    {
      id: "sm-1",
      name: "Ravi Kumar",
      phone: "9876543210",
      pin_hash: s1Hash,
      pinHash: s1Hash,
      active: true,
      defaultVehicle: "KA01AB1234",
      createdAt: "2026-11-01T08:00:00.000Z",
      updatedAt: "2026-11-01T08:00:00.000Z",
    },
  ]);
  await store.setCollectionData("organization_profile", {
    name: "Hydrate Hub",
    phone: "9876543210",
    email: "owner@hydrate.in",
    address: "12 Depot Rd",
    gstin: "29ABCDE1234F1Z5",
    state: "Karnataka",
    stateCode: "29",
    openingDate: "2026-11-01",
    openingCash: 15000,
    openingBank: 85000,
    openingStockValue: 40000,
    openingCapital: 120000,
    supplierOpeningDues: { "Aqua Spring": 22000 },
  });
  await store.setCollectionData("supplier_payments", [
    {
      id: "sp-seed-1",
      supplierName: "Aqua Spring",
      date: "2026-11-10",
      amount: 5000,
      mode: "bank",
      recordedBy: "Owner",
      createdAt: "2026-11-10T09:00:00.000Z",
      updatedAt: "2026-11-10T09:00:00.000Z",
    },
  ]);
  await store.setCollectionData("cash_entries", [
    {
      id: "ce-seed-1",
      date: "2026-11-10",
      kind: "bank_deposit",
      amount: 7000,
      account: "cash",
      note: "Deposit to HDFC",
      recordedBy: "Owner",
      createdAt: "2026-11-10T10:00:00.000Z",
      updatedAt: "2026-11-10T10:00:00.000Z",
    },
  ]);
}

test("Supplier payments & cash book Express routes + salesman isolation", async () => {
  await seedData();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const secret = process.env.APP_SESSION_SECRET!;
  const adminToken = serverAuth.signToken({ r: "admin", n: "Owner" }, secret);
  const salesmanToken = serverAuth.signToken({ r: "salesman", sid: "sm-1", n: "Ravi Kumar" }, secret);
  const adminHeaders = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
  const salesmanHeaders = { Authorization: `Bearer ${salesmanToken}`, "Content-Type": "application/json" };

  try {
    // 1. Unauthenticated blocked
    assert.equal((await fetch(`${baseUrl}/api/supplier-payments`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/cash-book`)).status, 401);

    // 2. Salesman blocked on admin routes & stripped on /api/sync/pull
    assert.equal((await fetch(`${baseUrl}/api/supplier-payments`, { headers: salesmanHeaders })).status, 403);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/supplier-payments`, {
          method: "POST",
          headers: salesmanHeaders,
          body: JSON.stringify({ supplierName: "X", amount: 100, mode: "cash" }),
        })
      ).status,
      403,
    );
    assert.equal((await fetch(`${baseUrl}/api/cash-book`, { headers: salesmanHeaders })).status, 403);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/cash-book`, {
          method: "POST",
          headers: salesmanHeaders,
          body: JSON.stringify({ kind: "bank_deposit", amount: 100 }),
        })
      ).status,
      403,
    );

    const smPull = await (await fetch(`${baseUrl}/api/sync/pull`, { headers: salesmanHeaders })).json();
    assert.equal(smPull.success, true);
    assert.equal(smPull.data.supplierPayments, undefined);
    assert.equal(smPull.data.cashEntries, undefined);
    assert.equal(smPull.data.orgProfile?.name, "Hydrate Hub");
    assert.equal(smPull.data.orgProfile?.openingCash, undefined);
    assert.equal(smPull.data.orgProfile?.openingBank, undefined);
    assert.equal(smPull.data.orgProfile?.openingStockValue, undefined);
    assert.equal(smPull.data.orgProfile?.openingCapital, undefined);
    assert.equal(smPull.data.orgProfile?.supplierOpeningDues, undefined);
    assert.equal(smPull.data.orgProfile?.openingDate, undefined);

    // Salesman probe should not change when owner adds supplier payment or cash entry
    const smProbeBefore = (await (await fetch(`${baseUrl}/api/sync/probe`, { headers: salesmanHeaders })).json()).data;

    // 3. Owner supplier payments CRUD + validation + non-destructive reversal
    const badSp1 = await fetch(`${baseUrl}/api/supplier-payments`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ supplierName: "", amount: 100, mode: "cash" }),
    });
    assert.equal(badSp1.status, 400);

    const badSp2 = await fetch(`${baseUrl}/api/supplier-payments`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ supplierName: "Aqua Spring", amount: -100, mode: "cash" }),
    });
    assert.equal(badSp2.status, 400);

    const badSp3 = await fetch(`${baseUrl}/api/supplier-payments`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ supplierName: "Aqua Spring", amount: 100, mode: "bitcoin" }),
    });
    assert.equal(badSp3.status, 400);

    const createSp = await fetch(`${baseUrl}/api/supplier-payments`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        id: "sp-new-1",
        supplierName: "Aqua Spring",
        grnId: "grn-10",
        date: "2026-11-15",
        amount: 2500.556,
        mode: "upi",
        reference: "UTR-991",
      }),
    });
    assert.equal(createSp.status, 201);
    const createdSpJson = await createSp.json();
    assert.equal(createdSpJson.data.amount, 2500.56);

    // PUT merge keeps sp-seed-1 and sp-new-1 while merging incoming
    const putSp = await fetch(`${baseUrl}/api/supplier-payments`, {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({
        supplierPayments: [
          {
            id: "sp-put-1",
            supplierName: "Blue Drop",
            date: "2026-11-16",
            amount: 1200,
            mode: "cash",
            isAdvance: true,
          },
        ],
      }),
    });
    assert.equal(putSp.status, 200);
    const putSpJson = await putSp.json();
    assert.equal(putSpJson.count, 3);

    // Reversal creates negative row with reversalOf and second reversal returns 409
    const revSp = await fetch(`${baseUrl}/api/supplier-payments/sp-new-1/reverse`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Wrong UTR" }),
    });
    assert.equal(revSp.status, 201);
    const revSpJson = await revSp.json();
    assert.equal(revSpJson.data.amount, -2500.56);
    assert.equal(revSpJson.data.reversalOf, "sp-new-1");

    const revSpAgain = await fetch(`${baseUrl}/api/supplier-payments/sp-new-1/reverse`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Duplicate" }),
    });
    assert.equal(revSpAgain.status, 409);

    // 4. Owner cash book CRUD + forced accounts + positive reversal + double-reversal block
    const createDeposit = await fetch(`${baseUrl}/api/cash-book`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        id: "ce-dep-2",
        date: "2026-11-15",
        kind: "bank_deposit",
        amount: 4000,
        account: "bank", // server forces "cash" for bank_deposit
        note: "Cash deposited",
      }),
    });
    assert.equal(createDeposit.status, 201);
    assert.equal((await createDeposit.json()).data.account, "cash");

    const createWithdraw = await fetch(`${baseUrl}/api/cash-book`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        id: "ce-wd-1",
        date: "2026-11-16",
        kind: "bank_withdrawal",
        amount: 1500,
        account: "cash", // server forces "bank" for bank_withdrawal
        note: "ATM withdrawal",
      }),
    });
    assert.equal(createWithdraw.status, 201);
    assert.equal((await createWithdraw.json()).data.account, "bank");

    const revCe = await fetch(`${baseUrl}/api/cash-book/ce-wd-1/reverse`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Entry mistake" }),
    });
    assert.equal(revCe.status, 201);
    const revCeJson = await revCe.json();
    assert.equal(revCeJson.data.amount, 1500);
    assert.equal(revCeJson.data.reversalOf, "ce-wd-1");

    const revCeAgain = await fetch(`${baseUrl}/api/cash-book/ce-wd-1/reverse`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Again" }),
    });
    assert.equal(revCeAgain.status, 409);

    // Salesman probe remained completely unchanged after admin added financial entries
    const smProbeAfter = (await (await fetch(`${baseUrl}/api/sync/probe`, { headers: salesmanHeaders })).json()).data;
    assert.equal(smProbeAfter, smProbeBefore);

    // Owner pull includes merged supplierPayments, cashEntries, and opening fields
    const ownerPull = await (await fetch(`${baseUrl}/api/sync/pull`, { headers: adminHeaders })).json();
    assert.equal(ownerPull.success, true);
    assert.equal(ownerPull.data.supplierPayments.length, 4);
    assert.equal(ownerPull.data.cashEntries.length, 4);
    assert.equal(ownerPull.data.orgProfile?.openingCash, 15000);
    assert.equal(ownerPull.data.orgProfile?.supplierOpeningDues?.["Aqua Spring"], 22000);

    // 5. Salesman blocked on supplier payment delete endpoints
    assert.equal(
      (await fetch(`${baseUrl}/api/supplier-payments/sp-seed-1`, { method: "DELETE", headers: salesmanHeaders })).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/supplier-payments/delete`, {
          method: "POST",
          headers: salesmanHeaders,
          body: JSON.stringify({ supplierName: "Aqua Spring" }),
        })
      ).status,
      403,
    );

    // 6. Delete single supplier payment removes both original & linked reversal and blocks PUT resurrection
    const delSingle = await fetch(`${baseUrl}/api/supplier-payments/sp-new-1`, {
      method: "DELETE",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Start from scratch" }),
    });
    assert.equal(delSingle.status, 200);
    const delSingleJson = await delSingle.json();
    assert.equal(delSingleJson.success, true);
    assert.equal(delSingleJson.deletedIds.includes("sp-new-1"), true);
    assert.equal(delSingleJson.remainingCount, 2); // sp-seed-1 and sp-put-1 remain

    // Attempting to PUT the deleted ID back is ignored by tombstones
    const resurrectPut = await fetch(`${baseUrl}/api/supplier-payments`, {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({
        supplierPayments: [
          {
            id: "sp-new-1",
            supplierName: "Aqua Spring",
            date: "2026-11-15",
            amount: 2500.56,
            mode: "upi",
          },
        ],
      }),
    });
    assert.equal(resurrectPut.status, 200);
    const resurrectJson = await resurrectPut.json();
    assert.equal(resurrectJson.count, 2);
    assert.equal(resurrectJson.data.some((p: any) => p.id === "sp-new-1"), false);

    // 7. Delete all payments for a supplier via POST /api/supplier-payments/delete
    const delBySupplier = await fetch(`${baseUrl}/api/supplier-payments/delete`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ supplierName: "Aqua Spring", reason: "Reset Aqua Spring" }),
    });
    assert.equal(delBySupplier.status, 200);
    const delBySupplierJson = await delBySupplier.json();
    assert.equal(delBySupplierJson.success, true);
    assert.deepEqual(delBySupplierJson.deletedIds, ["sp-seed-1"]);
    assert.equal(delBySupplierJson.remainingCount, 1); // only Blue Drop sp-put-1 remains
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
