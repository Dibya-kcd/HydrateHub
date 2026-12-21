import test from "node:test";
import assert from "node:assert/strict";
import {
  computeCustomerLedger,
  computeExistingCustomers,
} from "../src/context/ledgerCustomerCalculations";
import {
  mergeCustomerAdjustments,
  signedAdjustmentAmount,
  sumCustomerAdjustments,
} from "../src/utils/customerAdjustments";
import type { Bill, Customer, CustomerAdjustment, PaymentRecord } from "../src/types";

const baseCustomer = (overrides: Partial<Customer> = {}): Customer => ({
  id: "cust_1",
  name: "Shree Ganesh Traders",
  phone: "9876543210",
  openingBalance: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const baseBill = (overrides: Partial<Bill> = {}): Bill => ({
  id: 101,
  date: "2026-01-05",
  retailer: "Shree Ganesh Traders",
  phone: "9876543210",
  customerId: "cust_1",
  items: [],
  subtotal: 1000,
  gst: 0,
  total: 1000,
  amountPaid: 0,
  paymentMode: "credit",
  ...overrides,
} as Bill);

test("signedAdjustmentAmount treats debit as +due and credit as -due", () => {
  assert.equal(signedAdjustmentAmount({ direction: "debit", amount: 250 }), 250);
  assert.equal(signedAdjustmentAmount({ direction: "credit", amount: 150.5 }), -150.5);
  assert.equal(signedAdjustmentAmount({ direction: "credit", amount: -100 }), -100);
  assert.equal(
    sumCustomerAdjustments([
      { direction: "debit", amount: 250 },
      { direction: "credit", amount: 100 },
    ]),
    150,
  );
});

test("computeCustomerLedger and computeExistingCustomers stay identical when no adjustments exist", () => {
  const customers = [baseCustomer()];
  const bills = [baseBill({ total: 1000 })];
  const payments: PaymentRecord[] = [
    {
      id: "pay_1",
      billId: 101,
      customerId: "cust_1",
      customerName: "Shree Ganesh Traders",
      customerPhone: "9876543210",
      paymentDate: "2026-01-06",
      amount: 400,
      mode: "cash",
      createdAt: "2026-01-06T10:00:00.000Z",
    },
  ];
  const existing = computeExistingCustomers({
    customers,
    bills,
    payments,
    hiddenCustNames: new Set(),
  });
  const ledger = computeCustomerLedger({
    customerNameOrId: "cust_1",
    customers,
    existingCustomers: existing,
    bills,
    payments,
  });

  assert.equal(existing[0].balanceDue, 600);
  assert.equal(existing[0].advance, 0);
  assert.equal(existing[0].totalAdjustments, undefined);
  assert.equal(ledger.rawBalance, 600);
  assert.equal(ledger.balanceDue, 600);
  assert.equal(ledger.totalAdjustments, 0);
  assert.equal(ledger.totalPaid, 400);
});

test("debit transportation charge increases due and credit discount reduces due or creates advance", () => {
  const customers = [baseCustomer()];
  const bills = [baseBill({ total: 500 })];
  const payments: PaymentRecord[] = [
    {
      id: "pay_1",
      billId: 101,
      customerId: "cust_1",
      customerName: "Shree Ganesh Traders",
      customerPhone: "9876543210",
      paymentDate: "2026-01-06",
      amount: 400,
      mode: "upi",
      createdAt: "2026-01-06T10:00:00.000Z",
    },
  ];
  const adjustments: CustomerAdjustment[] = [
    {
      id: "adj_1",
      customerId: "cust_1",
      customerName: "Shree Ganesh Traders",
      customerPhone: "9876543210",
      date: "2026-01-07",
      direction: "debit",
      category: "transportation",
      amount: 200,
      note: "Tempo fare",
      createdAt: "2026-01-07T09:00:00.000Z",
    },
    {
      id: "adj_2",
      customerId: "cust_1",
      customerName: "Shree Ganesh Traders",
      customerPhone: "9876543210",
      date: "2026-01-08",
      direction: "credit",
      category: "discount",
      amount: 450,
      note: "Agreed rebate",
      createdAt: "2026-01-08T09:00:00.000Z",
    },
  ];

  const existing = computeExistingCustomers({
    customers,
    bills,
    payments,
    customerAdjustments: adjustments,
    hiddenCustNames: new Set(),
  });
  const ledger = computeCustomerLedger({
    customerNameOrId: "cust_1",
    customers,
    existingCustomers: existing,
    bills,
    payments,
    customerAdjustments: adjustments,
  });

  // 500 billed - 400 paid + 200 transport - 450 discount = -150 (₹150 Advance)
  assert.equal(ledger.totalBilled, 500);
  assert.equal(ledger.totalPaid, 400);
  assert.equal(ledger.totalAdjustments, -250);
  assert.equal(ledger.rawBalance, -150);
  assert.equal(ledger.balanceDue, 0);
  assert.equal(existing[0].totalAdjustments, -250);
  assert.equal(existing[0].balanceDue, 0);
  assert.equal(existing[0].advance, 150);
});

test("same-name customers with distinct phones keep adjustments strictly isolated", () => {
  const customers = [
    baseCustomer({ id: "cust_a", name: "Sai Store", phone: "9000000001" }),
    baseCustomer({ id: "cust_b", name: "Sai Store", phone: "9000000002" }),
  ];
  const adjustments: CustomerAdjustment[] = [
    {
      id: "adj_a",
      customerId: "cust_a",
      customerName: "Sai Store",
      customerPhone: "9000000001",
      date: "2026-01-09",
      direction: "debit",
      category: "transportation",
      amount: 120,
      createdAt: "2026-01-09T10:00:00.000Z",
    },
  ];
  const existing = computeExistingCustomers({
    customers,
    bills: [],
    payments: [],
    customerAdjustments: adjustments,
    hiddenCustNames: new Set(),
  });
  const ledA = computeCustomerLedger({
    customerNameOrId: "cust_a",
    customers,
    existingCustomers: existing,
    bills: [],
    payments: [],
    customerAdjustments: adjustments,
  });
  const ledB = computeCustomerLedger({
    customerNameOrId: "cust_b",
    customers,
    existingCustomers: existing,
    bills: [],
    payments: [],
    customerAdjustments: adjustments,
  });

  assert.equal(ledA.balanceDue, 120);
  assert.equal(ledB.balanceDue, 0);
});

test("mergeCustomerAdjustments uses newest updatedAt and honors deleted tombstones", () => {
  const cloud: CustomerAdjustment[] = [
    {
      id: "adj_1",
      customerName: "Shop A",
      date: "2026-01-10",
      direction: "debit",
      category: "transportation",
      amount: 100,
      createdAt: "2026-01-10T10:00:00.000Z",
      updatedAt: "2026-01-10T10:00:00.000Z",
    },
    {
      id: "adj_del",
      customerName: "Shop A",
      date: "2026-01-10",
      direction: "credit",
      category: "discount",
      amount: 50,
      createdAt: "2026-01-10T10:00:00.000Z",
    },
  ];
  const local: CustomerAdjustment[] = [
    {
      id: "adj_1",
      customerName: "Shop A",
      date: "2026-01-10",
      direction: "debit",
      category: "transportation",
      amount: 150,
      createdAt: "2026-01-10T10:00:00.000Z",
      updatedAt: "2026-01-10T12:00:00.000Z",
    },
  ];
  const merged = mergeCustomerAdjustments(new Set(["adj_del"]), cloud, local);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].amount, 150);
});
