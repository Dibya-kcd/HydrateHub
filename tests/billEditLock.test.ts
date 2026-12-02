import test from "node:test";
import assert from "node:assert/strict";
import {
  billEditLockReason,
  GST_MONTH_EDIT_LOCK_ENABLED,
  gstr1DueDate,
} from "../src/utils/billEditLock";

test("GSTR-1 is due on the 11th of the next month (December rolls into January)", () => {
  assert.equal(gstr1DueDate("2026-10-15"), "2026-11-11");
  assert.equal(gstr1DueDate("2026-12-31T10:00:00Z"), "2027-01-11");
  assert.equal(gstr1DueDate(""), null);
});

test("GST month edit lock is temporarily disabled by default for quarterly filing", () => {
  assert.equal(GST_MONTH_EDIT_LOCK_ENABLED, false);
  assert.equal(billEditLockReason({ date: "2026-10-20" }, "2026-12-01"), null);
  assert.equal(billEditLockReason({ date: "2026-01-02" }, "2026-12-01"), null);
});

test("when explicitly enforced (allowOverride=false), an invoice locks after the 11th of the next month", () => {
  const bill = { date: "2026-10-20" };
  assert.equal(billEditLockReason(bill, "2026-10-31", false), null);
  assert.equal(billEditLockReason(bill, "2026-11-11", false), null);
  assert.match(billEditLockReason(bill, "2026-11-12", false)!, /October 2026.*11-11-2026.*Cancel it/);
});

test("the developer override and a missing date never lock", () => {
  assert.equal(billEditLockReason({ date: "2026-01-02" }, "2026-11-23", true), null);
  assert.equal(billEditLockReason({}, "2026-11-23", false), null);
});
