import assert from "node:assert/strict";
import test from "node:test";
import * as serverAuth from "../server-auth";
import { mergeCollectionRecords } from "../src/lib/supabase/collectionSync";
import { buildPaymentReceiptRows } from "../src/utils/paymentReceiptText";

test("/api/admin/reload-disk requires authentication and rejects salesmen", () => {
  assert.equal(serverAuth.isPublicApiPath("/api/admin/reload-disk"), false);
  assert.equal(serverAuth.salesmanPolicy("POST", "/api/admin/reload-disk").allow, false);
});

test("mergeCollectionRecords deduplicates by id and keeps newer timestamps", () => {
  const cloud = [
    { id: "rec-1", createdAt: "2026-12-01T10:00:00Z", note: "cloud old" },
    { id: "rec-2", createdAt: "2026-12-05T10:00:00Z", note: "cloud only" },
  ];
  const local = [
    { id: "rec-1", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-06T12:00:00Z", note: "local newer" },
    { id: "rec-3", createdAt: "2026-12-07T08:00:00Z", note: "local offline" },
  ];

  const merged = mergeCollectionRecords(cloud, local);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, "rec-3");
  assert.equal(merged.find((r) => r.id === "rec-1")?.note, "local newer");
  assert.equal(merged.find((r) => r.id === "rec-2")?.note, "cloud only");
});

test("buildPaymentReceiptRows displays canonical billDocNo instead of internal numeric billId", () => {
  const rows = buildPaymentReceiptRows(
    {
      id: "pay_1",
      billId: 666,
      customerName: "Pruseth , Laida",
      amount: 960,
      mode: "cash",
      paymentDate: "2026-12-06",
      createdAt: "2026-12-06T10:00:00Z",
    },
    { name: "Test Depot", tagline: "", ownerName: "", phone: "", email: "", address: "", city: "", state: "", stateCode: "", gstin: "", fssai: "", bankName: "", accountNumber: "", ifsc: "", upiId: "", invoiceTerms: "" },
    { rawBalance: 3120, billDocNo: "INV-653" },
  );

  const againstRow = rows.find((r) => r.k === "kv" && r.left === "Against");
  assert.ok(againstRow && againstRow.k === "kv");
  assert.equal(againstRow.right, "INV-653");
});
