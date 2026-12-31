import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";

process.env.MRWATER_TEST = "1";
process.env.API_AUTH_REQUIRED = "false";

const store = await import("../server/supabaseStore");
const { registerCustomersSchemesPaymentsRoutes } = await import(
  "../server/routes/customersSchemesPaymentsRoutes"
);
const { sameCustomerList } = await import("../src/utils/customerDedupe");

function resetStore() {
  for (const k of Object.keys(store.inMemoryCollections)) {
    delete store.inMemoryCollections[k];
  }
}

async function withServer(run: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  registerCustomersSchemesPaymentsRoutes(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  try {
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("GET /api/customers returns empty array when store is empty", async () => {
  resetStore();
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/customers`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.deepEqual(json.data, []);
  });
});

test("PUT /api/customers persists beatId and route, ignores stale overwrites, and allows newer unassign", async () => {
  resetStore();
  await withServer(async (baseUrl) => {
    // Seed initial customer without beat
    let res = await fetch(`${baseUrl}/api/customers`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customers: [
          {
            id: "cust_1",
            name: "Ananta Store",
            phone: "8249280851",
            createdAt: "2026-10-18T00:00:00.000Z",
            updatedAt: "2026-11-01T00:00:00.000Z",
          },
        ],
      }),
    });
    assert.equal(res.status, 200);

    // Assign beat with newer updatedAt
    res = await fetch(`${baseUrl}/api/customers`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customers: [
          {
            id: "cust_1",
            name: "Ananta Store",
            phone: "8249280851",
            beatId: "beat_kuchinda",
            route: "Kuchinda Town",
            createdAt: "2026-10-18T00:00:00.000Z",
            updatedAt: "2026-11-10T10:00:00.000Z",
          },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const putJson = await res.json();
    assert.equal(putJson.success, true);
    assert.equal(putJson.cloudSynced, true);

    // Verify GET returns assigned beat
    res = await fetch(`${baseUrl}/api/customers`);
    let getJson = await res.json();
    assert.equal(getJson.data.length, 1);
    assert.equal(getJson.data[0].beatId, "beat_kuchinda");
    assert.equal(getJson.data[0].route, "Kuchinda Town");

    // Stale copy without beat must NOT overwrite newer beat assignment
    res = await fetch(`${baseUrl}/api/customers`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customers: [
          {
            id: "cust_1",
            name: "Ananta Store",
            phone: "8249280851",
            createdAt: "2026-10-18T00:00:00.000Z",
            updatedAt: "2026-11-05T00:00:00.000Z",
          },
        ],
      }),
    });
    assert.equal(res.status, 200);
    res = await fetch(`${baseUrl}/api/customers`);
    getJson = await res.json();
    assert.equal(getJson.data[0].beatId, "beat_kuchinda");
    assert.equal(getJson.data[0].route, "Kuchinda Town");

    // Newer edit unassigning beat clears both beatId and route
    res = await fetch(`${baseUrl}/api/customers`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customers: [
          {
            id: "cust_1",
            name: "Ananta Store",
            phone: "8249280851",
            createdAt: "2026-10-18T00:00:00.000Z",
            updatedAt: "2026-11-12T10:00:00.000Z",
          },
        ],
      }),
    });
    assert.equal(res.status, 200);
    res = await fetch(`${baseUrl}/api/customers`);
    getJson = await res.json();
    assert.equal(getJson.data[0].beatId, undefined);
    assert.equal(getJson.data[0].route, undefined);
  });
});

test("PUT /api/customers single object and POST /api/customers preserve beatId and owner", async () => {
  resetStore();
  await withServer(async (baseUrl) => {
    let res = await fetch(`${baseUrl}/api/customers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "cust_2",
        name: "Sai Store",
        phone: "9938001122",
        beatId: "beat_kusumi",
        route: "Kusumi",
        createdBySalesmanId: "sm-1",
      }),
    });
    assert.equal(res.status, 201);
    const postJson = await res.json();
    assert.equal(postJson.data.beatId, "beat_kusumi");
    assert.equal(postJson.data.createdBySalesmanId, "sm-1");

    // Single-object PUT updates beatId and route
    res = await fetch(`${baseUrl}/api/customers`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "cust_2",
        name: "Sai Store",
        phone: "9938001122",
        beatId: "beat_laida",
        route: "Laida",
        createdBySalesmanId: "sm-1",
      }),
    });
    assert.equal(res.status, 200);
    const getRes = await fetch(`${baseUrl}/api/customers`);
    const getJson = await getRes.json();
    assert.equal(getJson.data[0].beatId, "beat_laida");
    assert.equal(getJson.data[0].route, "Laida");
  });
});

test("sameCustomerList handles ordering, clones, beat assignment, and unassignment", () => {
  const a = [
    { id: "c1", name: "Shop A", phone: "9000000001", beatId: "b1", route: "R1", createdAt: "2026-01-01" },
    { id: "c2", name: "Shop B", phone: "9000000002", createdAt: "2026-01-01" },
  ];
  const sameReordered = [
    { id: "c2", name: "Shop B", phone: "9000000002", createdAt: "2026-01-01" },
    { id: "c1", name: "Shop A", phone: "9000000001", beatId: "b1", route: "R1", createdAt: "2026-01-01" },
  ];
  assert.equal(sameCustomerList(a, sameReordered), true);

  const beatChanged = [
    { id: "c1", name: "Shop A", phone: "9000000001", beatId: "b2", route: "R2", createdAt: "2026-01-01" },
    { id: "c2", name: "Shop B", phone: "9000000002", createdAt: "2026-01-01" },
  ];
  assert.equal(sameCustomerList(a, beatChanged), false);

  const beatRemoved = [
    { id: "c1", name: "Shop A", phone: "9000000001", createdAt: "2026-01-01" },
    { id: "c2", name: "Shop B", phone: "9000000002", createdAt: "2026-01-01" },
  ];
  assert.equal(sameCustomerList(a, beatRemoved), false);
});
