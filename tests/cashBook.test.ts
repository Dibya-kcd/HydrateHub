import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Bill,
  CashBookEntry,
  CashBoxEntry,
  ExistingCustomer,
  GRN,
  OrganizationProfile,
  PaymentRecord,
  Product,
  Salesman,
  SupplierCreditNote,
  SupplierPayment,
  Trip,
} from '../src/types';
import type { BusinessExpenseRecord } from '../src/utils/storage/types';
import {
  buildCashBookReversal,
  cashBookReversalBlocker,
  liveCashEntries,
  summarizeCashAndInvestment,
  summarizeCashBoxReconciliation,
} from '../src/utils/cashBook';
import { round2 } from '../src/utils/supplierLedger';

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

test('Scenario 6: Trip cash hand-ins & recoveries are symbolic only; real customer cash receipts and expenses flow directly', () => {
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
  // Cash: 10000 + 2000 (Shanti Store cash) + 1500 (Walk-in Mart cash) = 13500
  assert.equal(whileOpen.cashBalance, 13500);
  // Bank gets UPI 500 -> 25000 + 500 = 25500
  assert.equal(whileOpen.bankBalance, 25500);

  // Closing trip with symbolic cashHandedIn + cashShortBooked + cashRecoveries must NOT alter Cash Book balances
  // or emit trip_hand_in / trip_recovery movements; cash expenses (including [Trip close] fuel) deduct once.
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
  const afterCloseDifferentHandIn = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    bills: [tripBill],
    payments: [salesmanCashPay, officeCashPay, tripUpiPay],
    trips: [{ ...closedTrip, cashHandedIn: 99999, cashRecoveries: [{ id: 'rec_2', date: '2026-11-12', amount: 5000 }] }],
    salesmen,
    expenses: [tripExpense, officeExpense],
  });

  // Cash: 10000 (open) + 2000 + 1500 (customer cash) - 200 (trip fuel) - 1000 (rent) = 12300
  assert.equal(afterClose.cashBalance, 12300);
  assert.equal(afterCloseDifferentHandIn.cashBalance, 12300);
  assert.equal(
    afterClose.allCashMovementsAsOf.some((m) => m.category === 'trip_hand_in' || m.category === 'trip_recovery'),
    false,
  );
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

test('Scenario 8: Settled supplier credit note reduces supplierPayables & boosts businessPosition without touching cash/bank', () => {
  const grn: GRN = {
    id: 'grn_10',
    grnNumber: 'GRN-2026-010',
    supplierName: 'RADHIKA ENTERPRISES',
    invoiceNo: '5',
    inwardDate: '2026-11-12',
    warehouseId: 'wh_1',
    items: [],
    totalBilledQty: 10,
    totalFreeQty: 0,
    totalReceivedQty: 10,
    totalTaxable: 20000,
    totalCgst: 0,
    totalSgst: 0,
    totalTax: 0,
    grandTotal: 20000,
    createdAt: '2026-11-12T10:00:00.000Z',
    updatedAt: '2026-11-12T10:00:00.000Z',
  };
  const settledCn: SupplierCreditNote = {
    id: 'scn_1',
    supplierName: 'RADHIKA ENTERPRISES',
    grnId: 'grn_10',
    creditNoteNumber: '2/26-27',
    creditNoteDate: '2026-11-14',
    expectedAmount: 3996,
    actualAmount: 3996,
    status: 'settled',
    notes: '',
    createdAt: '2026-11-14T10:00:00.000Z',
    updatedAt: '2026-11-14T10:00:00.000Z',
  };

  const withoutCn = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    grns: [grn],
    supplierCreditNotes: [],
  });
  const withCn = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    grns: [grn],
    supplierCreditNotes: [settledCn],
  });

  // Cash and Bank must be completely unchanged by a Credit Note
  assert.equal(withCn.cashBalance, withoutCn.cashBalance);
  assert.equal(withCn.bankBalance, withoutCn.bankBalance);
  assert.equal(withCn.allCashMovementsAsOf.length, withoutCn.allCashMovementsAsOf.length);
  assert.equal(withCn.allBankMovementsAsOf.length, withoutCn.allBankMovementsAsOf.length);

  // Payables drop by 3996, Business Position rises by 3996
  assert.equal(withCn.creditedToSuppliersTotal, 3996);
  assert.equal(withCn.supplierPayables, round2(withoutCn.supplierPayables - 3996));
  assert.equal(withCn.businessPosition, round2(withoutCn.businessPosition + 3996));
});

test('Scenario 9: Temporary Cash Box ledger tracks salesman & other receipts vs Money Received Till Date without affecting Cash Book', () => {
  const salesmen: Salesman[] = [
    { id: 'sm_1', name: 'Ravi', phone: '9876543210', active: true },
    { id: 'sm_2', name: 'Suresh', phone: '9876543211', active: true },
  ];

  // Bills: Bill 101 by Ravi (partially paid via payment rows), Bill 102 legacy cash bill by Suresh, Bill 103 by Ravi (collected by Admin at office)
  const bills: Bill[] = [
    {
      id: 101,
      retailer: 'Shop One',
      phone: '9000000001',
      date: '2026-11-05',
      items: [],
      subtotal: 5000,
      cgst: 0,
      sgst: 0,
      total: 5000,
      discount: 0,
      amountPaid: 5000,
      salesman: 'Ravi',
      salesmanId: 'sm_1',
      paymentMode: 'cash',
    },
    {
      id: 102,
      retailer: 'Shop Two',
      phone: '9000000002',
      date: '2026-11-12',
      items: [],
      subtotal: 1200,
      cgst: 0,
      sgst: 0,
      total: 1200,
      discount: 0,
      amountPaid: 1200,
      salesman: 'Suresh',
      salesmanId: 'sm_2',
      paymentMode: 'cash',
    },
    {
      id: 103,
      retailer: 'Shop Three',
      phone: '9000000003',
      date: '2026-11-10',
      items: [],
      subtotal: 1500,
      cgst: 0,
      sgst: 0,
      total: 1500,
      discount: 0,
      amountPaid: 1500,
      salesman: 'Ravi',
      salesmanId: 'sm_1',
      paymentMode: 'credit',
    },
  ];

  const payments: PaymentRecord[] = [
    // Ravi cash receipt inside opening window
    {
      id: 'p_ravi_1',
      billId: 101,
      customerName: 'Shop One',
      paymentDate: '2026-11-05',
      amount: 5000,
      mode: 'cash',
      recordedBy: 'Ravi',
      salesmanId: 'sm_1',
      createdAt: '2026-11-05T10:00:00.000Z',
    },
    // Ravi cash receipt BEFORE openingDate (2026-10-25) -> excluded from Money Received Till Date
    {
      id: 'p_before_open',
      billId: 99,
      customerName: 'Old Shop',
      paymentDate: '2026-10-25',
      amount: 900,
      mode: 'cash',
      recordedBy: 'Ravi',
      salesmanId: 'sm_1',
      createdAt: '2026-10-25T10:00:00.000Z',
    },
    // UPI receipt by Ravi -> goes to Bank, excluded from Cash Box app cash received
    {
      id: 'p_ravi_upi',
      billId: 101,
      customerName: 'Shop One',
      paymentDate: '2026-11-11',
      amount: 800,
      mode: 'upi',
      recordedBy: 'Ravi',
      salesmanId: 'sm_1',
      createdAt: '2026-11-11T10:00:00.000Z',
    },
    // Office cash collected by Admin on Ravi's credit bill -> Other / Office Cash
    {
      id: 'p_office_admin',
      billId: 103,
      customerName: 'Shop Three',
      paymentDate: '2026-11-14',
      amount: 1500,
      mode: 'cash',
      recordedBy: 'Admin',
      createdAt: '2026-11-14T11:00:00.000Z',
    },
    // Cash refund issued by Ravi -> reduces Ravi cash received till date
    {
      id: 'p_ravi_refund',
      billId: 101,
      customerName: 'Shop One',
      paymentDate: '2026-11-15',
      amount: -400,
      mode: 'cash',
      recordedBy: 'Ravi',
      salesmanId: 'sm_1',
      createdAt: '2026-11-15T12:00:00.000Z',
    },
    // Reversed pair -> excluded
    {
      id: 'p_orig_rev',
      billId: 101,
      customerName: 'Shop One',
      paymentDate: '2026-11-08',
      amount: 300,
      mode: 'cash',
      recordedBy: 'Ravi',
      salesmanId: 'sm_1',
      createdAt: '2026-11-08T10:00:00.000Z',
    },
    {
      id: 'p_rev_row',
      billId: 101,
      customerName: 'Shop One',
      paymentDate: '2026-11-08',
      amount: -300,
      mode: 'cash',
      recordedBy: 'Ravi',
      salesmanId: 'sm_1',
      reversalOf: 'p_orig_rev',
      createdAt: '2026-11-08T10:05:00.000Z',
    },
  ];

  const cashBoxEntries: CashBoxEntry[] = [
    {
      id: 'box_1',
      date: '2026-11-06',
      sourceType: 'salesman',
      salesmanId: 'sm_1',
      sourceName: 'Ravi',
      amount: 3000,
      note: 'First cash box hand-in',
      createdAt: '2026-11-06T18:00:00.000Z',
    },
    {
      id: 'box_2',
      date: '2026-11-14',
      sourceType: 'salesman',
      salesmanId: 'sm_1',
      sourceName: 'Ravi',
      amount: 1000,
      note: 'Weekly deposit into box',
      createdAt: '2026-11-14T18:00:00.000Z',
    },
    {
      id: 'box_3',
      date: '2026-11-15',
      sourceType: 'other',
      sourceName: 'Counter Staff',
      amount: 1000,
      note: 'Office cash put in box',
      createdAt: '2026-11-15T19:00:00.000Z',
    },
  ];

  // Filter period to Nov 10..Nov 16 (till date remains cumulative from openingDate 2026-11-01)
  const boxSummary = summarizeCashBoxReconciliation({
    orgProfile: baseOrg,
    bills,
    payments,
    salesmen,
    cashBoxEntries,
    asOfDate: '2026-11-16',
    periodStart: '2026-11-10',
    periodEnd: '2026-11-16',
  });

  // Ravi app cash till date = 5000 - 400 (refund) = 4600; in period (Nov 10..16) = -400
  // Suresh app cash till date = 1200 (legacy cash bill 102); in period = 1200
  // Other / Office cash till date = 1500 (Admin collected); in period = 1500
  // Total App Cash Till Date = 4600 + 1200 + 1500 = 7300
  assert.equal(boxSummary.totalAppCashTillDate, 7300);
  assert.equal(boxSummary.totalAppCashInPeriod, 2300);

  // Box received till date = 3000 + 1000 + 1000 = 5000; in period (Nov 10..16) = 1000 + 1000 = 2000
  assert.equal(boxSummary.totalBoxReceivedTillDate, 5000);
  assert.equal(boxSummary.totalBoxReceivedInPeriod, 2000);
  assert.equal(boxSummary.totalPendingTillDate, 2300);

  const ravi = boxSummary.people.find((p) => p.salesmanId === 'sm_1')!;
  const suresh = boxSummary.people.find((p) => p.salesmanId === 'sm_2')!;
  const other = boxSummary.people.find((p) => p.sourceType === 'other')!;

  assert.equal(ravi.appReceivedTillDate, 4600);
  assert.equal(ravi.boxReceivedTillDate, 4000);
  assert.equal(ravi.boxReceivedInPeriod, 1000);
  assert.equal(ravi.pendingTillDate, 600);

  assert.equal(suresh.appReceivedTillDate, 1200);
  assert.equal(suresh.boxReceivedTillDate, 0);
  assert.equal(suresh.pendingTillDate, 1200);

  assert.equal(other.appReceivedTillDate, 1500);
  assert.equal(other.boxReceivedTillDate, 1000);
  assert.equal(other.pendingTillDate, 500);

  // Verify Cash Book balances are 100% isolated from CashBoxEntry
  const cbWithZeroBox = summarizeCashAndInvestment({
    orgProfile: baseOrg,
    bills,
    payments,
    salesmen,
  });
  assert.equal(cbWithZeroBox.cashBalance, round2(baseOrg.openingCash + 7300));
  assert.equal(cbWithZeroBox.bankBalance, round2(baseOrg.openingBank + 800));
});


