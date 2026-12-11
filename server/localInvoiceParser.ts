/**
 * localInvoiceParser.ts  (server side)
 *
 * AI-free reader for DIGITAL (text-layer) supplier PDFs - e.g. invoices exported from
 * Busy / Marg / Tally style billing software. Used as a fallback when Gemini cannot be
 * reached (region block, quota, outage). Scanned PDFs and photos still need the AI.
 *
 * Output is the same raw shape the AI returns, so it goes through the same
 * normalizeAiInvoice() + validateInvoice() checks as an AI reading.
 */

const num = (s: string | undefined) => {
  const n = parseFloat(String(s ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Pull the text layer out of a PDF, one string per visual line (columns separated by 2+ spaces). */
export async function extractPdfLines(base64: string): Promise<string[]> {
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(Buffer.from(base64, 'base64')),
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
  }).promise;

  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items = (content.items as any[])
      .filter((i) => typeof i.str === 'string' && i.str.trim() !== '')
      .map((i) => ({ s: i.str as string, x: i.transform[4] as number, y: i.transform[5] as number, w: (i.width as number) || 0 }));
    // group by baseline (3pt tolerance), top to bottom
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { y: number; its: typeof items }[] = [];
    for (const it of items) {
      const row = rows.find((r) => Math.abs(r.y - it.y) <= 3);
      if (row) row.its.push(it);
      else rows.push({ y: it.y, its: [it] });
    }
    for (const row of rows) {
      row.its.sort((a, b) => a.x - b.x);
      let out = '';
      let prevEnd = 0;
      row.its.forEach((it, idx) => {
        if (idx > 0) out += it.x - prevEnd > 12 ? '  ' : ' ';
        out += it.s.trim();
        prevEnd = it.x + it.w;
      });
      lines.push(out);
    }
  }
  return lines;
}

const tidyName = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(\d+)ml\b/gi, '$1ml')
    .replace(/\bE\.h\./i, 'E.H.')
    .replace(/\bPet?\b$/i, (m) => m.toUpperCase());

export interface LocalParseResult {
  raw: any; // feed to normalizeAiInvoice()
  rowCount: number;
}

/** Returns null when the text does not look like a tax invoice with a recognisable item table. */
export function parseDigitalInvoiceLines(lines: string[]): LocalParseResult | null {
  const flat = lines.join(' ').replace(/\s+/g, ' ');

  /* ---- items (flattened so a row split over two visual lines still matches) ---- */
  const rowRe =
    /(?<![\d,.])(\d{1,3})\.\s+(.+?)\s+(\d{8})\s+([\d,]+(?:\.\d+)?)\s+(CASE|CASES|CS|CTN|CRT|BOX|PCS|NOS|BTL)\s+([\d,]+(?:\.\d+)?)\s+([\d.]+)\s*%\s+([\d.]+)\s*%\s+([\d,]+(?:\.\d+)?)\s+([\d.]+)\s*%\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)/gi;

  const items: any[] = [];
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(flat))) {
    const [, , desc, hsn, qtyS, unit, priceS, discS, cgstP, cgstAmtS, sgstP, sgstAmtS, amountS] = m;
    const qty = num(qtyS);
    const price = num(priceS);
    const disc = num(discS);
    const amount = num(amountS);
    const taxPct = num(cgstP) + num(sgstP);
    const taxAmt = num(cgstAmtS) + num(sgstAmtS);

    // Is the printed "List Price" tax-inclusive (amount == qty x price) or tax-exclusive?
    const net = qty * price * (1 - disc / 100);
    const tol = Math.max(1.5, 0.004 * amount);
    const inclusive = Math.abs(amount - net) <= tol && taxAmt > 0;
    const unitPrice = inclusive && qty > 0 ? round2((amount - taxAmt) / qty) : price;

    items.push({
      rawName: desc.trim(),
      productName: tidyName(desc.trim()),
      hsn,
      qty,
      qtyUnit: /^(PCS|NOS|BTL)$/i.test(unit) ? 'pcs' : 'case',
      freeQty: 0,
      unitPrice,
      rateUnit: /^(PCS|NOS|BTL)$/i.test(unit) ? 'pcs' : 'case',
      discountPercent: disc,
      cgstPercent: num(cgstP),
      sgstPercent: num(sgstP),
      lineTotal: amount,
      _taxPct: taxPct,
    });
  }
  if (items.length === 0) return null;
  items.forEach((i) => delete i._taxPct);

  /* ---- header ---- */
  const get = (re: RegExp) => (flat.match(re)?.[1] || '').trim();
  const supplierGstin = get(/GSTIN\s*:\s*([0-9A-Z]{15})/i);
  const invoiceNo = get(/Invoice No\.?\s*:\s*(.+?)\s+(?:Transport|Dated)\b/i);
  const invoiceDate = get(/Dated\s*:\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/i);
  const vehicleNo = get(/Vehicle No\.?\s*:\s*([A-Z0-9 ]+?)\s+(?:Station|Place|Reverse)\b/i);
  const placeOfSupply = get(/Place of Supply\s*:\s*(.+?)\s+(?:Station|Reverse)\b/i);

  const taxIdx = lines.findIndex((l) => /TAX INVOICE/i.test(l));
  const supplierName = taxIdx >= 0 ? (lines[taxIdx + 1] || '').trim() : '';
  const supplierAddress = taxIdx >= 0 ? lines.slice(taxIdx + 2, taxIdx + 4).join(', ').trim() : '';

  // buyer: first column of the lines under "Billed to"
  const billedIdx = lines.findIndex((l) => /Billed to/i.test(l));
  let billedTo = '';
  let shippedTo = '';
  let buyerGstin = '';
  if (billedIdx >= 0) {
    const block: string[][] = [];
    for (let i = billedIdx + 1; i < lines.length && !/GSTIN\s*\/\s*UIN/i.test(lines[i]); i++) {
      block.push(lines[i].split(/\s{2,}/));
    }
    billedTo = block.map((c) => c[0]).filter(Boolean).join(', ');
    shippedTo = block.map((c) => c[1] || c[0]).filter(Boolean).join(', ');
    const gl = lines.find((l, i) => i > billedIdx && /GSTIN\s*\/\s*UIN/i.test(l)) || '';
    buyerGstin = gl.match(/:\s*([0-9A-Z]{15})/)?.[1] || '';
  }

  /* ---- totals ---- */
  const roundSign = flat.match(/Rounded Off\s*\(([+-])\)\s*([\d,.]+)/i);
  const roundOff = roundSign ? (roundSign[1] === '-' ? -1 : 1) * num(roundSign[2]) : 0;
  const gt = flat.match(/Grand Total\s+([\d,]+(?:\.\d+)?)\s+(?:CASE|CASES|CS|CTN|BOX|PCS)?\s*`?\s*([\d,]+\.\d{2})/i);
  const grandTotal = gt ? num(gt[2]) : 0;
  const totalCases = gt ? num(gt[1]) : 0;

  return {
    rowCount: items.length,
    raw: {
      supplierName, supplierGstin, supplierAddress, supplierPhone: '', supplierEmail: '',
      invoiceNo, invoiceDate, vehicleNo, placeOfSupply,
      billedTo, buyerGstin, shippedTo,
      items,
      overallDiscount: 0, roundOff, otherCharges: 0, grandTotal, totalCases,
    },
  };
}
