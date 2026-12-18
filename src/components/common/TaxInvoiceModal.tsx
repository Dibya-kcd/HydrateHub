import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  Share2,
  X,
  Edit,
} from 'lucide-react';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useLanguage } from '../../i18n/LanguageContext';
import { useLedger } from '../../context/LedgerContext';
import { Bill } from '../../types';
import {
  money,
  cgstSgstLabels,
  statusOf,
  whatsappLink,
  nonGstSummary,
} from '../../utils/billing';
import { formatBillNumber, inrToWords, isBillGstInvoice, isGstExcludedBill } from '../../utils/invoiceCommon';
import { resolveInvoicePaper, type InvoicePaper } from '../../utils/invoicePdfMeta';
import { downloadInvoicePdf, printInvoicePdf, shareInvoicePdf, preloadInvoicePdf } from '../../utils/invoicePdfLazy';
import { billNetTotal } from '../../utils/salesReturns';
import { billTaxBreakdown } from '../../utils/gstReports';
import { buildBillMessage } from '../../utils/receiptText';
import { openExternalUrl } from '../../utils/openExternalUrl';
import { TaxInvoicePhoneView } from './invoice/TaxInvoicePhoneView';
import { TaxInvoiceItemsSection } from './invoice/TaxInvoiceItemsSection';
import { TaxInvoiceShareModal } from './invoice/TaxInvoiceShareModal';
import { BodyPortal } from '../ui/BodyPortal';

interface TaxInvoiceModalProps {
  bill: Bill;
  onClose: () => void;
  defaultFormat?: 'gst' | 'non_gst';
  onEditBill?: (bill: Bill) => void;
  onCancelBill?: (bill: Bill) => void;
}

export const TaxInvoiceModal: React.FC<TaxInvoiceModalProps> = ({
  bill: propBill,
  onClose,
  defaultFormat,
  onEditBill,
  onCancelBill,
}) => {
  const { bills, products, orgProfile, billingSettings, palette, scale } = useLedger();
  const isPhone = useIsMobile(1023);
  const { t } = useLanguage();
  const [activeBillId, setActiveBillId] = useState<number>(propBill.id);
  useEffect(() => {
    setActiveBillId(propBill.id);
  }, [propBill.id]);
  const bill = bills.find((b) => b.id === activeBillId) || propBill;
  const splitSiblings = bill.splitGroupId
    ? bills.filter((b) => b.splitGroupId === bill.splitGroupId && b.status !== 'cancelled')
    : [];
  const [downloading, setDownloading] = useState(false);
  // Fetch the PDF code in the background so Download / Print / Share work instantly (and straight after the tap).
  useEffect(() => { preloadInvoicePdf().catch(() => {}); }, []);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [copiedInvoiceText, setCopiedInvoiceText] = useState(false);
  // Paper for Download / Print / Share PDF: starts from Settings -> Billing, can be switched here per invoice.
  const [paper, setPaper] = useState<InvoicePaper>(() => resolveInvoicePaper(billingSettings));
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const isNonGstMemo = isGstExcludedBill(bill, products);
  // Non-GST trading memos & composition / unregistered bills cannot be printed as GST Tax Invoices.
  const formatLocked = isNonGstMemo || Boolean(bill.taxStamp && bill.taxStamp.registrationType !== 'regular');
  const invoiceFormat: 'gst' | 'non_gst' = formatLocked
    ? 'non_gst'
    : isBillGstInvoice(bill, defaultFormat)
      ? 'gst'
      : 'non_gst';
  const isGst = invoiceFormat === 'gst';
  // Per-line GST and the tax summary by HSN / rate
  const taxBreakdown = isGst ? billTaxBreakdown(bill, []) : null;
  // Tax-inclusive summary used by the Non-GST (B2C) copy
  const nonGst = nonGstSummary(bill);

  const status = statusOf(billNetTotal(bill), bill.amountPaid);
  const invoiceNo = formatBillNumber(bill, billingSettings, invoiceFormat);
  const supplyLabel = bill.supplyType === 'B2B' && bill.customerGstin ? 'B2B' : 'B2C';
  const orgName = orgProfile?.name || 'MrWater';
  const orgAddress = orgProfile?.address
    ? `${orgProfile.address}, ${orgProfile.city || 'Sambalpur'}`
    : 'Main Godown Yard, Sambalpur';
  const orgPhone = orgProfile?.phone || '';
  const orgGstin = orgProfile?.gstin || '';
  const orgFssai = orgProfile?.fssai || '';
  const upiId = orgProfile?.upiId || '';

  const stateName = orgProfile?.state || (orgProfile?.gstin?.startsWith('21') ? 'Odisha' : 'Odisha');
  const stateCode = orgProfile?.stateCode || (orgProfile?.gstin ? orgProfile.gstin.slice(0, 2) : '21');
  const buyerStateCode =
    bill.customerGstin && bill.customerGstin.length >= 2
      ? bill.customerGstin.slice(0, 2)
      : stateCode;
  const buyerStateName = buyerStateCode === '21' ? 'Odisha' : stateName;

  const handleDownload = async (paperOverride?: InvoicePaper) => {
    const targetPaper = paperOverride ?? paper;
    setDownloading(true);
    try {
      await downloadInvoicePdf(bill, orgProfile, billingSettings, invoiceFormat, { showBatch: false, paper: targetPaper });
    } catch (err) {
      console.error('Error downloading invoice PDF:', err);
    } finally {
      setTimeout(() => setDownloading(false), 1200);
    }
  };

  const handlePrint = (paperOverride?: InvoicePaper) => {
    const targetPaper = paperOverride ?? paper;
    // A4 prints the on-screen invoice as before; the 80 mm receipt prints its own narrow PDF.
    if (targetPaper === '80mm') {
      Promise.resolve(printInvoicePdf(bill, orgProfile, billingSettings, invoiceFormat, { showBatch: false, paper: targetPaper }))
        .catch((err) => console.error('Error printing invoice PDF:', err));
      return;
    }
    window.print();
  };

  // Opens the phone's share sheet with the PDF attached (choose WhatsApp there). A wa.me link can only carry
  // text, so this is the way to forward the actual file. Browsers that cannot share files get a download.
  const handleSharePdf = async (paperOverride?: InvoicePaper) => {
    const targetPaper = paperOverride ?? paper;
    setSharing(true);
    setShareNote(null);
    try {
      const result = await shareInvoicePdf(bill, orgProfile, billingSettings, invoiceFormat, { showBatch: false, paper: targetPaper });
      if (result === 'downloaded') {
        setShareNote('This browser cannot attach files directly, so the PDF was saved. Attach it in WhatsApp from your downloads.');
      } else if (result === 'shared') {
        setShowShareModal(false);
      }
    } catch (err) {
      console.error('Error sharing invoice PDF:', err);
      setShareNote('Could not open the share sheet. Try Download PDF instead.');
    } finally {
      setSharing(false);
    }
  };

  const handleCopyUpi = () => {
    if (!upiId) return;
    navigator.clipboard.writeText(upiId);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2000);
  };

  const handleNativeShare = async () => {
    const text = buildBillMessage(bill, orgProfile, billingSettings, invoiceFormat);
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${isGst ? 'Tax Invoice' : 'Retail Bill'} #${invoiceNo} — ${bill.retailer}`,
          text,
        });
      } catch (err) {
        // User cancelled or share failed
      }
    } else {
      const url = whatsappLink(bill.phone, text);
      if (!openExternalUrl(url)) {
        navigator.clipboard?.writeText(text);
        setShareNote('Could not open WhatsApp directly. Invoice message copied to clipboard.');
      }
    }
  };

  if (isPhone) {
    return (
      <TaxInvoicePhoneView
        bill={bill}
        invoiceNo={invoiceNo}
        isGst={isGst}
        orgName={orgName}
        orgProfile={orgProfile}
        billingSettings={billingSettings}
        invoiceFormat={invoiceFormat}
        status={status}
        paper={paper}
        setPaper={setPaper}
        downloading={downloading}
        sharing={sharing}
        showShareModal={showShareModal}
        shareNote={shareNote}
        setShowShareModal={setShowShareModal}
        onClose={onClose}
        onPrint={handlePrint}
        onDownload={handleDownload}
        onSharePdf={handleSharePdf}
        onNativeShare={handleNativeShare}
        onEditBill={onEditBill}
        onCancelBill={onCancelBill}
        t={t}
      />
    );
  }

  return (
    <BodyPortal>
    <div data-esc-close
      role="dialog"
      aria-modal="true"
      aria-label={`${isGst ? 'Tax Invoice' : 'Retail Bill'} ${invoiceNo}`}
      className="fixed inset-0 z-[75] flex items-center justify-center p-2 sm:p-6 pt-[max(0.5rem,env(safe-area-inset-top,0px))] pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain print:p-0 print:bg-white print:static"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-white text-slate-900 border-2 w-full max-w-4xl shadow-2xl flex flex-col my-auto max-h-[94dvh] print:max-h-none print:shadow-none print:border-0 print:w-full rounded-2xl overflow-hidden"
        style={{ borderColor: palette.line }}
      >
        {/* =====================================================================
            TOP HEADER (Invoice #, Status, Edit & Share Controls, Close)
            ===================================================================== */}
        <div
          className="px-3 sm:px-5 py-2.5 border-b flex items-center justify-between gap-2 bg-slate-50 print:hidden select-none shrink-0"
          style={{ borderColor: palette.line }}
        >
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <FileText size={Math.round(18 * scale)} className="text-slate-700 shrink-0" aria-hidden="true" />
            <span className="font-extrabold text-xs sm:text-base text-slate-900 font-mono truncate">
              #{invoiceNo}
            </span>
            <span
              className="px-1.5 py-0.5 text-xs sm:text-xs font-bold uppercase rounded border shrink-0"
              style={{
                backgroundColor:
                  status.balance <= 0 ? '#10804315' : status.balance === bill.total ? '#B4282815' : '#D9770615',
                borderColor:
                  status.balance <= 0 ? '#108043' : status.balance === bill.total ? '#B42828' : '#D97706',
                color:
                  status.balance <= 0 ? '#108043' : status.balance === bill.total ? '#B42828' : '#D97706',
              }}
            >
              {status.label}
            </span>
            {splitSiblings.length > 1 && (
              <div className="hidden sm:inline-flex items-center gap-1 ml-1 bg-slate-200/75 p-0.5 rounded-lg">
                {splitSiblings.map((sib) => {
                  const sibNg = isGstExcludedBill(sib, products);
                  const sibDoc = formatBillNumber(sib, billingSettings);
                  return (
                    <button
                      key={sib.id}
                      type="button"
                      onClick={() => setActiveBillId(sib.id)}
                      className={`px-2 py-0.5 rounded-md text-xs font-bold font-mono cursor-pointer transition ${
                        sib.id === bill.id
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {sibDoc} {sibNg ? '(Non-GST)' : '(GST)'}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Edit Button on Top */}
            {onEditBill && (
              <button
                type="button"
                onClick={() => onEditBill(bill)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 font-bold bg-white hover:bg-slate-100 text-slate-800 text-xs cursor-pointer shadow-2xs transition-colors"
                title="Edit this invoice"
                aria-label="Edit this invoice"
                id="invoice-modal-top-edit-btn"
              >
                <Edit size={13} className="text-amber-600" />
                <span className="hidden sm:inline">Edit</span>
              </button>
            )}

            {/* Share Button on Top (opens WhatsApp, Print, Download PDF) */}
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-bold text-xs text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 shadow-xs cursor-pointer transition-transform"
              title="Share, print or download invoice"
              id="invoice-modal-top-share-btn"
            >
              <Share2 size={13} />
              <span>Share</span>
            </button>

            {/* Close Button */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice preview"
              className="p-1.5 rounded-lg border border-slate-300 text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              style={{ borderColor: palette.line }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* =====================================================================
            SCROLLABLE INVOICE SHEET (Responsive: Fits Mobile & Desktop cleanly)
            ===================================================================== */}
        <div className="overflow-y-auto p-2 sm:p-4 md:p-6 print:p-0 print:overflow-visible flex-1">
          <div
            id="printable-tax-invoice"
            className="border-2 p-3 sm:p-5 md:p-7 lg:p-8 bg-white text-slate-900 font-sans print:border-0 print:p-0 rounded-xl"
            style={{ borderColor: palette.line }}
          >
            {/* 1. Header Firm Info */}
            <div
              className="flex flex-col sm:flex-row justify-between items-start border-b-2 pb-4 sm:pb-5 gap-3 sm:gap-4"
              style={{ borderColor: palette.line }}
            >
              <div className="min-w-0 flex-1">
                <div className="text-xl sm:text-3xl font-black tracking-tight text-slate-900 leading-tight">
                  {orgName.toUpperCase()}
                </div>
                <div className="text-xs sm:text-sm font-semibold text-slate-600 mt-0.5">
                  {orgProfile?.tagline || 'Authorized Wholesale Beverage Distributor'}
                </div>
                <div className="text-xs sm:text-xs text-slate-600 mt-1 space-y-0.5">
                  <div>{orgAddress}</div>
                  <div>
                    Phone / WhatsApp: <span className="font-semibold text-slate-800">{orgPhone}</span>
                  </div>
                  {orgProfile?.email && <div>Email: {orgProfile.email}</div>}
                </div>
              </div>

              <div className="text-left sm:text-right flex flex-col sm:items-end shrink-0">
                <div
                  className={`inline-block font-black text-xs sm:text-sm px-2.5 sm:px-3 py-1 tracking-wider uppercase rounded-xs text-white ${
                    isGst ? 'bg-amber-600' : isNonGstMemo ? 'bg-slate-700' : 'bg-emerald-700'
                  }`}
                >
                  {isGst ? 'TAX INVOICE' : isNonGstMemo ? 'CASH MEMO (NON-GST)' : 'RETAIL BILL / BILL OF SUPPLY'}
                </div>
                <div className="text-xs sm:text-xs text-slate-500 font-medium mt-1">
                  {isGst
                    ? '(Original for Recipient · Rule 46)'
                    : isNonGstMemo
                      ? '(Trading / 0% GST · Excluded from GST Returns)'
                      : '(Non-GST / B2C Cash Memo)'}
                </div>
                <div className="mt-1.5 text-xs sm:text-xs font-mono font-bold bg-slate-100 border px-2 py-0.5 text-slate-800 rounded">
                  {isGst
                    ? `GSTIN: ${orgGstin || 'Unregistered'} · Supply: ${supplyLabel}`
                    : isNonGstMemo
                      ? `Trading Memo · No GST Charged`
                      : `Supply: B2C Retail Cash Memo`}
                </div>
                {orgFssai && (
                  <div className="text-xs sm:text-xs text-slate-600 font-medium mt-0.5">
                    FSSAI Lic: <span className="font-mono">{orgFssai}</span>
                  </div>
                )}
              </div>
            </div>

            {/* 2. Bill To & Invoice Credentials Grid */}
            <div
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4 py-3 sm:py-4 border-b-2 text-xs sm:text-sm"
              style={{ borderColor: palette.line }}
            >
              <div className="p-2.5 sm:p-3 bg-slate-50 border rounded-lg">
                <div className="text-xs sm:text-xs font-bold uppercase tracking-wider text-slate-500 mb-0.5">
                  Billed To (Party Details)
                </div>
                <div className="text-sm sm:text-base font-black text-slate-900 truncate">
                  {bill.retailer || 'Cash Retailer'}
                </div>
                {bill.phone ? (
                  <div className="text-slate-700 text-xs mt-0.5">
                    Contact: <span className="font-semibold font-mono">{bill.phone}</span>
                  </div>
                ) : (
                  <div className="text-slate-500 text-xs mt-0.5 italic">Counter Cash Sale</div>
                )}
                {isGst && bill.customerGstin ? (
                  <div className="text-slate-900 text-xs mt-1 font-mono font-bold text-sky-900 bg-sky-50 px-1.5 py-0.5 border border-sky-200 rounded inline-block">
                    Buyer GSTIN: {bill.customerGstin}
                  </div>
                ) : (
                  <div className="text-slate-600 text-xs mt-0.5">
                    Supply: <span className="font-medium text-slate-800">{isGst ? 'B2C / Unregistered' : 'Retail Consumer'}</span>
                  </div>
                )}
                <div className="text-slate-600 text-xs mt-0.5">
                  Place of Supply: <span className="font-medium text-slate-800">{buyerStateName} ({buyerStateCode})</span>
                </div>
              </div>

              <div className="p-2.5 sm:p-3 bg-slate-50 border rounded-lg flex flex-col justify-between">
                <div className="text-xs sm:text-xs font-bold uppercase tracking-wider text-slate-500 mb-0.5">
                  Invoice Details
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:gap-2 text-xs">
                  <div>
                    <span className="text-slate-500 block text-xs">{isGst ? 'Invoice No:' : 'Bill No:'}</span>
                    <div className="font-mono font-bold text-slate-900 text-xs sm:text-sm">{invoiceNo}</div>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-xs">Date:</span>
                    <div className="font-bold text-slate-900">{bill.date}</div>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-xs">Terms:</span>
                    <div className="font-semibold text-slate-800">Cash / Immediate</div>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-xs">Status:</span>
                    <span
                      className="inline-block px-1.5 py-0.5 text-xs font-bold rounded"
                      style={{
                        backgroundColor: status.balance <= 0 ? '#10804320' : '#B4282820',
                        color: status.balance <= 0 ? '#108043' : '#B42828',
                      }}
                    >
                      {status.label.toUpperCase()} (₹{money(bill.amountPaid)})
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <TaxInvoiceItemsSection
              bill={bill}
              isGst={isGst}
              taxBreakdown={taxBreakdown}
            />

            {/* 5. Bottom Grid: Words & Bank (Left) + Totals Breakdown (Right) */}
            <div
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 pt-3 mt-3 border-t-2"
              style={{ borderColor: palette.line }}
            >
              {/* Left Column: Words & Bank */}
              <div className="space-y-2.5">
                <div className="p-2.5 sm:p-3 bg-slate-50 border rounded-lg text-xs">
                  <div className="text-xs sm:text-xs font-bold uppercase tracking-wider text-slate-500 mb-0.5">
                    Amount Chargeable (in words)
                  </div>
                  <div className="font-bold text-slate-900 italic text-xs sm:text-sm">
                    {inrToWords(bill.total)}
                  </div>
                </div>

                <div className="p-2.5 sm:p-3 bg-slate-50 border rounded-lg text-xs">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                      Bank & Digital Settlement
                    </span>
                    {upiId && (
                      <button
                        type="button"
                        onClick={handleCopyUpi}
                        className="inline-flex items-center gap-1 text-xs font-bold text-sky-700 hover:underline cursor-pointer"
                      >
                        {copiedUpi ? <Check size={12} /> : <Copy size={12} />}
                        {copiedUpi ? 'Copied!' : 'Copy UPI'}
                      </button>
                    )}
                  </div>
                  <div className="font-semibold text-slate-900">
                    UPI ID: <span className="font-mono font-bold text-blue-800">{upiId || '—'}</span>
                  </div>
                  {orgProfile?.bankName && (
                    <div className="text-slate-700 text-xs mt-0.5">
                      Bank: {orgProfile.bankName} | A/c: <span className="font-mono">{orgProfile.accountNumber || '—'}</span> | IFSC: <span className="font-mono">{orgProfile.ifsc || '—'}</span>
                    </div>
                  )}
                  <div className="text-xs text-slate-500 mt-0.5">
                    Scan via Google Pay, PhonePe, Paytm, or BHIM.
                  </div>
                </div>
              </div>

              {/* Right Column: Financial Breakdown */}
              <div className="border rounded-lg p-2.5 sm:p-3 bg-slate-50 text-xs sm:text-sm space-y-1.5">
                <div className="flex justify-between text-slate-900 font-bold pb-1 border-b text-xs">
                  <span>Total Crates Delivered:</span>
                  <span className="font-mono font-black text-slate-900">
                    {bill.items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0)} Crates
                    {(() => {
                      const freeSum = bill.items.reduce((sum, it) => sum + (Number(it.freeQty) || 0), 0);
                      return freeSum > 0 ? ` (${freeSum} free incl.)` : '';
                    })()}
                  </span>
                </div>

                {isGst ? (
                  <>
                    <div className="flex justify-between text-slate-700 text-xs">
                      <span>Taxable Value:</span>
                      <span className="font-mono font-semibold">₹{money(bill.subtotal)}</span>
                    </div>

                    {bill.additionalDiscount && bill.additionalDiscount > 0 ? (
                      <div className="flex justify-between font-semibold text-rose-700 text-xs">
                        <span>Special Invoice Discount:</span>
                        <span className="font-mono">−₹{money(bill.additionalDiscount)}</span>
                      </div>
                    ) : null}

                    {bill.discount > (bill.additionalDiscount || 0) && (
                      <div className="flex justify-between font-semibold text-amber-700 text-xs">
                        <span>Trade Scheme Savings:</span>
                        <span className="font-mono">−₹{money(bill.discount - (bill.additionalDiscount || 0))}</span>
                      </div>
                    )}

                    {(bill.cgst > 0 || bill.sgst > 0) && (
                      <>
                        <div className="flex justify-between text-slate-600 text-xs">
                          <span>{cgstSgstLabels(bill.items || []).cgst}:</span>
                          <span className="font-mono">₹{money(bill.cgst)}</span>
                        </div>
                        <div className="flex justify-between text-slate-600 text-xs">
                          <span>{cgstSgstLabels(bill.items || []).sgst}:</span>
                          <span className="font-mono">₹{money(bill.sgst)}</span>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex justify-between text-slate-700 text-xs">
                      <span>Items Value:</span>
                      <span className="font-mono font-semibold">₹{money(nonGst.itemsValue)}</span>
                    </div>
                    {nonGst.schemeDiscount > 0 && (
                      <div className="flex justify-between font-semibold text-amber-700 text-xs">
                        <span>Trade Scheme Savings:</span>
                        <span className="font-mono">−₹{money(nonGst.schemeDiscount)}</span>
                      </div>
                    )}
                    {nonGst.specialDiscount > 0 && (
                      <div className="flex justify-between font-semibold text-rose-700 text-xs">
                        <span>Special Discount:</span>
                        <span className="font-mono">−₹{money(nonGst.specialDiscount)}</span>
                      </div>
                    )}
                  </>
                )}

                <div className="flex justify-between items-center pt-1.5 border-t-2 text-sm sm:text-base font-black text-slate-900">
                  <span>{isGst ? 'Total Invoice Value:' : 'Net Total Payable:'}</span>
                  <span className="font-mono text-base sm:text-lg" style={{ color: isGst ? palette.navy : '#047857' }}>
                    ₹{money(bill.total)}
                  </span>
                </div>

                <div className="flex justify-between text-slate-700 pt-1 border-t text-xs">
                  <span>Amount Paid / Received:</span>
                  <span className="font-mono font-semibold text-emerald-700">₹{money(bill.amountPaid)}</span>
                </div>

                <div className="flex justify-between items-center text-xs sm:text-sm font-bold pt-1">
                  <span>Balance Outstanding:</span>
                  <span
                    className="font-mono text-sm sm:text-base font-black"
                    style={{ color: status.balance > 0 ? '#B42828' : '#108043' }}
                  >
                    ₹{money(status.balance)}
                  </span>
                </div>
              </div>
            </div>

            {/* 6. Terms & Signatory Footer */}
            <div
              className="mt-5 pt-3 border-t-2 flex flex-col sm:flex-row justify-between items-end gap-4 text-xs text-slate-600"
              style={{ borderColor: palette.line }}
            >
              <div className="max-w-md">
                <div className="font-bold text-slate-800 uppercase text-xs sm:text-xs mb-0.5">
                  Terms & Conditions:
                </div>
                <p className="whitespace-pre-line leading-relaxed text-xs sm:text-xs text-slate-600">
                  {orgProfile?.invoiceTerms ||
                    '1. Goods once sold will not be taken back or exchanged.\n2. Payment strictly on delivery or agreed credit period.\n3. Empty glass bottles/crates must be returned in good condition.\n4. All disputes subject to local jurisdiction only.'}
                </p>
              </div>

              <div className="text-right sm:min-w-44">
                <div className="font-bold text-slate-900 text-xs uppercase">
                  For {orgName.toUpperCase()}
                </div>
                <div className="h-10 flex items-end justify-end">
                  <div className="border-b border-dashed border-slate-400 w-32"></div>
                </div>
                <div className="text-xs sm:text-xs text-slate-500 font-semibold mt-0.5">
                  Authorized Signatory
                </div>
              </div>
            </div>

            <div className="text-center text-xs text-slate-400 mt-4 pt-2 border-t">
              {isGst
                ? 'This is a Computer Generated Tax Invoice. E. & O.E.'
                : bill.taxStamp?.declaration
                  ? `${bill.taxStamp.declaration}. Computer generated Bill of Supply.`
                  : 'This is a Computer Generated Retail Bill of Supply (Non-GST / B2C). Thank You for Your Business!'}
            </div>
          </div>
        </div>
        {/* =====================================================================
            BOTTOM BAR (Issued Document Type Badge & Share Action)
            ===================================================================== */}
        <div
          className="px-4 py-3 bg-slate-50 border-t-2 flex items-center justify-between gap-3 shrink-0 print:hidden select-none"
          style={{ borderColor: palette.line }}
        >
          {/* Read-only issued document type badge */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`px-2 h-7 rounded-lg flex items-center justify-center font-black text-xs tracking-wide border shrink-0 ${
                isGst
                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                  : isNonGstMemo
                    ? 'bg-slate-200 text-slate-800 border-slate-300'
                    : 'bg-emerald-100 text-emerald-800 border-emerald-300'
              }`}
            >
              {isGst ? 'GST' : isNonGstMemo ? 'NON-GST' : bill.taxStamp ? 'BOS' : 'CASH'}
            </div>
            <span className="text-xs font-bold text-slate-800 truncate">
              {isGst
                ? 'GST Tax Invoice'
                : isNonGstMemo
                  ? 'Non-GST Cash Memo (Excluded from GST Returns)'
                  : bill.taxStamp?.registrationType === 'composition'
                    ? 'Bill of Supply · Composition'
                    : bill.taxStamp?.registrationType === 'unregistered'
                      ? 'Bill of Supply · Unregistered'
                      : bill.invoiceType === 'bill_of_supply'
                        ? 'Bill of Supply'
                        : 'Non-GST Retail Bill'}
            </span>
          </div>

          {/* Quick Share action button */}
          <button
            type="button"
            onClick={() => setShowShareModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-bold text-xs text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 shadow-xs cursor-pointer transition-transform shrink-0"
            id="invoice-modal-bottom-share-btn"
          >
            <Share2 size={14} />
            <span>Share &amp; Print</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          SHARE & EXPORT MODAL (WhatsApp, Download PDF, Print, Copy Text)
          ===================================================================== */}
      {showShareModal && (
        <TaxInvoiceShareModal
          bill={bill}
          isGst={isGst}
          orgProfile={orgProfile}
          billingSettings={billingSettings}
          invoiceFormat={invoiceFormat}
          palette={palette}
          paper={paper}
          setPaper={setPaper}
          sharing={sharing}
          shareNote={shareNote}
          downloading={downloading}
          copiedInvoiceText={copiedInvoiceText}
          setCopiedInvoiceText={setCopiedInvoiceText}
          onClose={() => setShowShareModal(false)}
          onSharePdf={handleSharePdf}
          onDownload={handleDownload}
          onPrint={handlePrint}
        />
      )}
    </div>
    </BodyPortal>
  );
};
