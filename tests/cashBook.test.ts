import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Bill,
  CashBookEntry,
  ExistingCustomer,
  GRN,
  OrganizationProfile,
  PaymentRecord,
  Product,
  Salesman,
  SupplierPayment,
  Trip,
} from '../src/types';
import type { BusinessExpenseRecord } from '../src/utils/storage/types';
import {
  buildCashBookReversal,
  cashBookReversalBlocker,
  liveCashEntries,
  summarizeCashAndInvestment,
} from '../src/utils/cashBook';

const baseOrg: OrganizationProfile = {
  name: 'Hydrate Hub',
  tagline: '',
  ownerName: 'Owner',
  phone: '9999999999',
  email: '',
  address: '',
  city: '',
  gstin: '',
  fssai: '',
  bankName: '',
  accountNumber: '',
  ifsc: '',
  upiId: '',
  invoiceTerms: '',
  openingDate: '2026-11-01',
  openingCash: 10000,
  openingBank: 25000,
  openingStockValue: 50000,
  openingCapital: 85000,
  supplierOpeningDues: { 'Acme Beverages': 5000 },
};

test('Scenario 5: Cash-to-bank deposit & withdrawal keep (cash + bank) and business position invariant', () => {
  const before = summarizeCashAndInvestment({
    orgProfile: baseOrg,
  });
  assert.equal(before.cashBalance, 10000);
  assert.equal(before.bankBalance, 25000);
  assert.equal(before.cashAndBank, 35000);
  assert.equal(before.businessPosition, 35000 - 5000);

  const deposit: CashBookEntry = {
    id: 'cb_1',
    date: '2026-11-05',
    kind: 'bank_deposit',
    amount: 4000,
    account: 'cash',
    note: 'Evening bank deposit',
    createdAt: '2026-11-05T18:00:00.000Z',
  };

  const afterDeposit = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    cashEntries: [deposit],
  });
  assert.equal(afterDeposit.cashBalance, 6000);
  assert.equal(afterDeposit.bankBalance, 29000);
  assert.equal(afterDeposit.cashAndBank, 35000);
  assert.equal(afterDeposit.cashDepositedToBankInPeriod, 4000);
  assert.equal(afterDeposit.businessPosition, before.businessPosition);

  const withdrawal: CashBookEntry = {
    id: 'cb_2',
    date: '2026-11-06',
    kind: 'bank_withdrawal',
    amount: 1500,
    account: 'bank',
    note: 'Office petty cash',
    createdAt: '2026-11-06T09:00:00.000Z',
  };
  const afterWithdraw = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    cashEntries: [deposit, withdrawal],
  });
  assert.equal(afterWithdraw.cashBalance, 7500);
  assert.equal(afterWithdraw.bankBalance, 27500);
  assert.equal(afterWithdraw.cashAndBank, 35000);
  assert.equal(afterWithdraw.businessPosition, before.businessPosition);
});

test('Cash book reversals stay positive-amount and exclude both reversal and original', () => {
  const capIn: CashBookEntry = {
    id: 'cb_cap1',
    date: '2026-11-04',
    kind: 'owner_capital_in',
    amount: 20000,
    account: 'bank',
    createdAt: '2026-11-04T10:00:00.000Z',
  };
  const rev = buildCashBookReversal(capIn, {
    id: 'cb_cap1_rev',
    nowIso: '2026-11-04T11:00:00.000Z',
    today: '2026-11-04',
    by: 'Owner',
    reason: 'Duplicate entry',
  });
  assert.equal(rev.amount, 20000);
  assert.equal(rev.reversalOf, 'cb_cap1');
  assert.ok(cashBookReversalBlocker(capIn, [capIn, rev]));
  assert.equal(liveCashEntries([capIn, rev]).length, 0);

  const summary = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    cashEntries: [capIn, rev],
  });
  assert.equal(summary.bankBalance, 25000);
  assert.equal(summary.ownerInvestment, 85000);
});

test('Scenario 6: Open trip salesman cash stays out of office cash until trip closes with cashHandedIn + recoveries', () => {
  const salesmen: Salesman[] = [
    { id: 'sm_1', name: 'Ravi', phone: '9876543210', active: true },
  ];
  const openTrip: Trip = {
    id: 101,
    vehicle: 'OD-01-1234',
    salesman: 'Ravi',
    salesmanId: 'sm_1',
    date: '2026-11-10',
    loaded: { 1: 20 },
    returned: {},
    billIds: [501],
    status: 'out',
  };
  const tripBill: Bill = {
    id: 501,
    retailer: 'Shanti Store',
    phone: '9000000001',
    date: '2026-11-10',
    items: [],
    subtotal: 2000,
    cgst: 0,
    sgst: 0,
    total: 2000,
    discount: 0,
    amountPaid: 2000,
    tripId: 101,
    salesman: 'Ravi',
    salesmanId: 'sm_1',
    paymentMode: 'cash',
  };
  const salesmanCashPay: PaymentRecord = {
    id: 'pay_501',
    billId: 501,
    customerName: 'Shanti Store',
    paymentDate: '2026-11-10',
    amount: 2000,
    mode: 'cash',
    recordedBy: 'Ravi',
    salesmanId: 'sm_1',
    createdAt: '2026-11-10T11:00:00.000Z',
  };
  // Owner-recorded office receipt on a warehouse bill (must enter office cash immediately)
  const officeCashPay: PaymentRecord = {
    id: 'pay_office',
    billId: 502,
    customerName: 'Walk-in Mart',
    paymentDate: '2026-11-10',
    amount: 1500,
    mode: 'cash',
    recordedBy: 'Admin',
    createdAt: '2026-11-10T12:00:00.000Z',
  };
  // Customer UPI receipt goes to bank immediately even when collected on a trip
  const tripUpiPay: PaymentRecord = {
    id: 'pay_503',
    billId: 501,
    customerName: 'Shanti Store',
    paymentDate: '2026-11-10',
    amount: 500,
    mode: 'upi',
    recordedBy: 'Ravi',
    salesmanId: 'sm_1',
    createdAt: '2026-11-10T12:30:00.000Z',
  };

  const whileOpen = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    bills: [tripBill],
    payments: [salesmanCashPay, officeCashPay, tripUpiPay],
    trips: [openTrip],
    salesmen,
  });
  // Office cash: 10000 + 1500 (office) = 11500. Ravi's 2000 stays on the van!
  assert.equal(whileOpen.cashBalance, 11500);
  // Bank gets UPI 500 immediately -> 25000 + 500 = 25500
  assert.equal(whileOpen.bankBalance, 25500);

  // Now trip closes: Ravi spent ₹200 fuel from van cash, handed in ₹1500, short ₹300,
  // and paid back ₹300 recovery next day. useCloseTrip posts a ₹200 [Trip close] expense.
  const closedTrip: Trip = {
    ...openTrip,
    status: 'closed',
    closedDate: '2026-11-10',
    cashHandedIn: 1500,
    cashShortBooked: 300,
    cashRecoveries: [{ id: 'rec_1', date: '2026-11-11', amount: 300, note: 'Settled' }],
  };
  const tripExpense: BusinessExpenseRecord = {
    id: 'exp_trip_101',
    date: '2026-11-10',
    category: 'transport',
    amount: 200,
    mode: 'cash',
    note: '[Trip close] Fuel / toll / loading',
    tripId: 101,
  };
  const officeExpense: BusinessExpenseRecord = {
    id: 'exp_rent',
    date: '2026-11-10',
    category: 'rent',
    amount: 1000,
    mode: 'cash',
    note: 'Godown rent',
  };

  const afterClose = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    bills: [tripBill],
    payments: [salesmanCashPay, officeCashPay, tripUpiPay],
    trips: [closedTrip],
    salesmen,
    expenses: [tripExpense, officeExpense],
  });
  // Cash: 10000 (open) + 1500 (office) + 1500 (trip hand-in) + 300 (recovery) - 1000 (office rent) = 12300.
  // Notice tripExpense (200) is NOT double-deducted because cashHandedIn (1500) is already net of it!
  assert.equal(afterClose.cashBalance, 12300);
});

test('Scenario 7b: Full business position & period filtering with paise rounding', () => {
  const products: Product[] = [
    {
      id: 1,
      name: 'Water 1L',
      volume: 1000,
      pack: 'PET',
      category: 'water',
      expiry: '',
      opening: 100,
      cost: 120.5,
      effectiveCost: 120.5,
      retail: 160,
      wholesale: 145,
    },
  ];
  const existingCustomers: ExistingCustomer[] = [
    {
      id: 'c1',
      name: 'Shop A',
      phone: '9999999991',
      totalBills: 1,
      totalBilled: 8500.25,
      totalPaid: 0,
      balanceDue: 8500.25,
      lastBillDate: '2026-11-10',
    },
  ];
  const grn: GRN = {
    id: 'grn_1',
    grnNumber: 'GRN-2026-001',
    supplierName: 'Acme Beverages',
    invoiceNo: 'I-1',
    inwardDate: '2026-11-12',
    warehouseId: 'wh_1',
    items: [],
    totalBilledQty: 10,
    totalFreeQty: 0,
    totalReceivedQty: 10,
    totalTaxable: 3000.45,
    totalCgst: 0,
    totalSgst: 0,
    totalTax: 0,
    grandTotal: 3000.45,
    createdAt: '2026-11-12T10:00:00.000Z',
    updatedAt: '2026-11-12T10:00:00.000Z',
  };
  const sp: SupplierPayment = {
    id: 'sp_1',
    supplierName: 'Acme Beverages',
    grnId: 'grn_1',
    date: '2026-11-15',
    amount: 1000.15,
    mode: 'bank',
    createdAt: '2026-11-15T10:00:00.000Z',
  };
  const cbCap: CashBookEntry = {
    id: 'cb_cap',
    date: '2026-11-14',
    kind: 'owner_capital_in',
    amount: 5000,
    account: 'cash',
    createdAt: '2026-11-14T10:00:00.000Z',
  };
  const cbDraw: CashBookEntry = {
    id: 'cb_draw',
    date: '2026-11-16',
    kind: 'owner_drawing',
    amount: 1200.1,
    account: 'cash',
    createdAt: '2026-11-16T10:00:00.000Z',
  };

  // Period filter: Nov 13..15 -> balances are as of Nov 15 (excludes Nov 16 drawing),
  // flows exclude Nov 12 GRN from purchasedInPeriod!
  const midSummary = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    products,
    remainingStock: () => 50,
    existingCustomers,
    grns: [grn],
    supplierPayments: [sp],
    cashEntries: [cbCap, cbDraw],
    periodStart: '2026-11-13',
    periodEnd: '2026-11-15',
  });

  // Cash as of Nov 15 = 10000 + 5000 = 15000 (Nov 16 drawing excluded)
  assert.equal(midSummary.cashBalance, 15000);
  // Bank as of Nov 15 = 25000 - 1000.15 = 23999.85
  assert.equal(midSummary.bankBalance, 23999.85);
  // Stock value = 50 * 120.5 = 6025
  assert.equal(midSummary.stockValue, 6025);
  // Receivables = 8500.25
  assert.equal(midSummary.customerReceivables, 8500.25);
  // Supplier payables as of Nov 15 = 5000 (opening) + 3000.45 (Nov 12 GRN) - 1000.15 = 7000.3
  assert.equal(midSummary.supplierPayables, 7000.3);
  // Owner investment = 85000 + 5000 = 90000
  assert.equal(midSummary.ownerInvestment, 90000);
  // Purchased in period (Nov 13..15) = 0, Paid in period = 1000.15
  assert.equal(midSummary.purchasedInPeriod, 0);
  assert.equal(midSummary.paidToSuppliersInPeriod, 1000.15);
  // Business position = 15000 + 23999.85 + 6025 + 8500.25 - 7000.3 = 46524.8
  assert.equal(midSummary.businessPosition, 46524.8);
});
