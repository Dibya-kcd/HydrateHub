import test from "node:test";
import assert from "node:assert/strict";
import {
  computeCustomerLedger,
  computeExistingCustomers,
} from "../src/context/ledgerCustomerCalculations";
import { splitSameNameShops } from "../src/context/ledgerHelpers";
import { buildGstLines } from "../src/utils/gstReports";
import { buildSalesReturn } from "../src/utils/salesReturns";
import type { Bill, Customer, PaymentRecord, Product } from "../src/types";

const mkCustomer = (id: string, name: string, phone: string, extra: Partial<Customer> = {}): Customer => ({
  id,
  name,
  phone,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});

const mkBill = (id: number, retailer: string, total: number, extra: Partial<Bill> = {}): Bill => ({
  id,
  retailer,
  phone: "",
  date: "2026-11-10",
  items: [],
  subtotal: total,
  cgst: 0,
  sgst: 0,
  discount: 0,
  total,
  amountPaid: 0,
  ...extra,
});

test("computeExistingCustomers separates distinct same-name shops and aligns balances with computeCustomerLedger", () => {
  const customers: Customer[] = [
    mkCustomer("cust_a", "Maa Tarini Store", "9876543210", { aliases: ["Tarini Mart"] }),
    mkCustomer("cust_b", "Maa Tarini Store", "9123456780"),
  ];
  const bills: Bill[] = [
    mkBill(101, "Tarini Mart", 500, { customerId: "cust_a", phone: "9876543210" }),
    mkBill(102, "Maa Tarini Store", 900, { customerId: "cust_b", phone: "9123456780" }),
  ];
  const payments: PaymentRecord[] = [
    {
      id: "pay_1",
      customerId: "cust_a",
      customerName: "Maa Tarini Store",
      customerPhone: "9876543210",
      paymentDate: "2026-11-11",
      amount: 200,
      mode: "cash",
      createdAt: "2026-11-11T00:00:00.000Z",
    },
  ];

  const existing = computeExistingCustomers({
    customers,
    bills,
    payments,
    hiddenCustNames: new Set(),
  });

  assert.equal(existing.length, 2);
  const shopA = existing.find((e) => e.id === "cust_a")!;
  const shopB = existing.find((e) => e.id === "cust_b")!;
  assert.equal(shopA.totalBilled, 500);
  assert.equal(shopA.totalPaid, 200);
  assert.equal(shopA.balanceDue, 300);
  assert.equal(shopB.totalBilled, 900);
  assert.equal(shopB.totalPaid, 0);
  assert.equal(shopB.balanceDue, 900);

  // splitSameNameShops preserves already-split entries with their real balances
  const afterSplit = splitSameNameShops(existing, customers);
  assert.equal(afterSplit.find((e) => e.id === "cust_a")?.balanceDue, 300);
  assert.equal(afterSplit.find((e) => e.id === "cust_b")?.balanceDue, 900);

  // Matches computeCustomerLedger exactly
  const ledA = computeCustomerLedger({
    customerNameOrId: "cust_a",
    customers,
    existingCustomers: existing,
    bills,
    payments,
  });
  const ledB = computeCustomerLedger({
    customerNameOrId: "cust_b",
    customers,
    existingCustomers: existing,
    bills,
    payments,
  });
  assert.equal(ledA.balanceDue, shopA.balanceDue);
  assert.equal(ledB.balanceDue, shopB.balanceDue);
});

test("buildGstLines resolves GSTIN and state code by customerId, alias, and phone disambiguation", () => {
  const products: Product[] = [
    {
      id: 1,
      name: "Cola 150ml",
      category: "cola",
      price: 240,
      mrp: 300,
      costPrice: 180,
      gstRate: 0.4,
      hsn: "22021010",
    } as Product,
  ];
  const customers: Customer[] = [
    mkCustomer("c_b2c", "Om Traders", "9000000001", { gstin: "" }),
    mkCustomer("c_b2b", "Om Traders", "9000000002", {
      gstin: "27ABCDE1234F1Z5",
      aliases: ["Om Wholesale"],
    }),
  ];
  const bills: Bill[] = [
    mkBill(201, "Om Wholesale", 240, {
      phone: "9000000002",
      invoiceType: "tax_invoice",
      isGstInvoice: true,
      cgst: 34.29,
      sgst: 34.29,
      subtotal: 171.42,
      items: [
        {
          productId: 1,
          productName: "Cola 150ml",
          qty: 1,
          rate: 240,
          amount: 240,
          discount: 0,
          gst: 40,
          hsn: "22021010",
        } as any,
      ],
    }),
  ];

  const lines = buildGstLines(bills, products, customers, "INV", { orgStateCode: "21" });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].customerGstin, "27ABCDE1234F1Z5");
  assert.equal(lines[0].isB2B, true);
  assert.equal(lines[0].interState, true);
  assert.equal(lines[0].placeOfSupply, "27");
});

test("buildSalesReturn calculates GST per returned product slab instead of blending across mixed-tax invoices", () => {
  // 1 crate at 5% inclusive (amount 105 -> tax 5.00), 1 crate at 40% inclusive (amount 140 -> tax 40.00), 1 non_gst (amount 100 -> tax 0)
  const mixedBill = mkBill(301, "Mixed Buyer", 345, {
    invoiceType: "tax_invoice",
    isGstInvoice: true,
    subtotal: 300,
    cgst: 22.5,
    sgst: 22.5,
    items: [
      {
        productId: 10,
        productName: "Juice 5%",
        qty: 1,
        rate: 105,
        amount: 105,
        discount: 0,
        gst: 5,
      } as any,
      {
        productId: 20,
        productName: "Soda 40%",
        qty: 1,
        rate: 140,
        amount: 140,
        discount: 0,
        gst: 40,
      } as any,
      {
        productId: 30,
        productName: "Water Non-GST",
        qty: 1,
        rate: 100,
        amount: 100,
        discount: 0,
        gst: 0,
        taxability: "non_gst",
      } as any,
    ],
  });

  // Return ONLY the 40% GST product -> should refund ~40 tax (20 cgst + 20 sgst), NOT 140 * (45/345) = 18.26
  const sodaRet = buildSalesReturn(
    mixedBill,
    [{ productId: 20, restockQty: 1, scrapQty: 0 }],
    {
      id: "ret_1",
      creditNoteNo: "CN-1",
      date: "2026-11-12",
      reason: "Test",
    },
  );
  assert.equal(sodaRet.ok, true);
  if (sodaRet.ok) {
    assert.equal(sodaRet.value.totalCredit, 140);
    assert.equal(sodaRet.value.cgst, 20);
    assert.equal(sodaRet.value.sgst, 20);
  }

  // Return ONLY the non-GST product -> should carry 0 CGST/SGST
  const nonGstRet = buildSalesReturn(
    mixedBill,
    [{ productId: 30, restockQty: 1, scrapQty: 0 }],
    {
      id: "ret_2",
      creditNoteNo: "CN-2",
      date: "2026-11-12",
      reason: "Test",
    },
  );
  assert.equal(nonGstRet.ok, true);
  if (nonGstRet.ok) {
    assert.equal(nonGstRet.value.totalCredit, 100);
    assert.equal(nonGstRet.value.cgst, 0);
    assert.equal(nonGstRet.value.sgst, 0);
  }
});
