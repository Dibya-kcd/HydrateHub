import { todayISO } from "./dateLocal";
/**
 * Download helpers for the beat / receipt reports: an Excel workbook (one sheet per table) and a PDF.
 * The libraries are loaded only when a button is pressed, so they do not slow the app down at start-up.
 * PDF text uses "Rs." because the built-in PDF fonts cannot print the rupee sign (same as invoice PDFs).
 */

export interface SheetSpec {
  name: string;
  header: string[];
  rows: (string | number)[][];
  /** Shown as the last row, bold. */
  total?: (string | number)[];
}

export interface PdfSection {
  title?: string;
  header: string[];
  rows: (string | number)[][];
  total?: (string | number)[];
  /** Column indexes to right-align (numbers). */
  rightAlign?: number[];
}

export interface ExportColumnDef {
  id: string;
  label: string;
  /** Cannot be unchecked (for example, party / customer / date identifier). */
  required?: boolean;
  /** Included by default (defaults to true). */
  defaultSelected?: boolean;
}

/** Resolve valid selected column IDs while always retaining required columns. */
export function normalizeSelectedColumns(
  columns: ExportColumnDef[],
  selectedIds?: string[] | null,
): string[] {
  if (!selectedIds || selectedIds.length === 0) {
    return columns
      .filter((c) => c.defaultSelected !== false || c.required)
      .map((c) => c.id);
  }
  const wanted = new Set(selectedIds);
  const resolved = columns
    .filter((c) => c.required || wanted.has(c.id))
    .map((c) => c.id);
  return resolved.length > 0 ? resolved : columns.map((c) => c.id);
}

/** Filter a table's header/rows/total/rightAlign by keeping only selected column IDs in original order. */
export function selectColumnsForTable<
  T extends {
    header: string[];
    rows: (string | number)[][];
    total?: (string | number)[];
    rightAlign?: number[];
  },
>(table: T, columnIds: string[], selectedIds?: string[] | null): T {
  if (!selectedIds || selectedIds.length === 0) return table;
  const wanted = new Set(selectedIds);
  const keepIndices: number[] = [];
  for (let i = 0; i < table.header.length; i++) {
    const id = columnIds[i];
    if (!id || wanted.has(id)) keepIndices.push(i);
  }
  if (keepIndices.length === 0 || keepIndices.length === table.header.length) {
    return table;
  }
  const remap = new Map<number, number>();
  keepIndices.forEach((origIdx, newIdx) => remap.set(origIdx, newIdx));
  return {
    ...table,
    header: keepIndices.map((i) => table.header[i]),
    rows: table.rows.map((r) => keepIndices.map((i) => r[i] ?? "")),
    ...(table.total
      ? { total: keepIndices.map((i) => table.total![i] ?? "") }
      : {}),
    ...(table.rightAlign
      ? {
          rightAlign: table.rightAlign
            .filter((i) => remap.has(i))
            .map((i) => remap.get(i)!),
        }
      : {}),
  };
}

/** Map column headers dynamically (useful when Excel & PDF share a single column picker). */
export function selectMatchingColumns<
  T extends {
    header: string[];
    rows: (string | number)[][];
    total?: (string | number)[];
    rightAlign?: number[];
  },
>(
  table: T,
  matchColumnId: (headerText: string, index: number) => string,
  selectedIds?: string[] | null,
): T {
  const ids = table.header.map((h, i) => matchColumnId(h, i));
  return selectColumnsForTable(table, ids, selectedIds);
}

const safeSheetName = (n: string) => n.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet';

export const fileStamp = (): string => todayISO();

export const fileSlug = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'report';

export async function downloadXlsx(filename: string, sheets: SheetSpec[]): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const aoa: (string | number)[][] = [s.header, ...s.rows];
    if (s.total) aoa.push(s.total);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // readable column widths
    ws['!cols'] = s.header.map((h, i) => {
      const longest = aoa.reduce((m, r) => Math.max(m, String(r[i] ?? '').length), h.length);
      return { wch: Math.min(40, Math.max(8, longest + 2)) };
    });
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName(s.name));
  }
  XLSX.writeFile(wb, filename);
}

export async function downloadPdf(opts: {
  filename: string;
  title: string;
  /** Lines under the title (shop name, period, filters). */
  subtitle?: string[];
  sections: PdfSection[];
  landscape?: boolean;
}): Promise<void> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const autoTable = autoTableMod.default;
  const doc = new jsPDF({ orientation: opts.landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const margin = 32;
  let y = 40;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(opts.title, margin, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90);
  for (const line of opts.subtitle || []) {
    doc.text(line, margin, y);
    y += 12;
  }
  doc.setTextColor(0);
  y += 4;

  for (const s of opts.sections) {
    if (s.title) {
      if (y > doc.internal.pageSize.getHeight() - 90) {
        doc.addPage();
        y = 40;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text(s.title, margin, y + 6);
      y += 12;
    }
    const rightSet = new Set(s.rightAlign || []);
    const body = s.rows.map((r) => r.map((c) => String(c)));
    const foot = s.total ? [s.total.map((c) => String(c))] : undefined;
    const colPadding = (colIdx: number) => {
      const isRight = rightSet.has(colIdx);
      const prevIsRight = colIdx > 0 && rightSet.has(colIdx - 1);
      const nextIsLeft = colIdx + 1 < s.header.length && !rightSet.has(colIdx + 1);
      return {
        top: 4.5,
        bottom: 4.5,
        left: !isRight && prevIsRight ? 12 : isRight && colIdx > 0 && !prevIsRight ? 10 : 6,
        right: isRight && nextIsLeft ? 12 : 6,
      };
    };
    const columnStyles: Record<number, { halign: 'left' | 'right'; cellPadding: { top: number; bottom: number; left: number; right: number } }> = {};
    for (let i = 0; i < s.header.length; i++) {
      columnStyles[i] = {
        halign: rightSet.has(i) ? 'right' : 'left',
        cellPadding: colPadding(i),
      };
    }
    const head = [
      s.header.map((h, i) => ({
        content: h,
        styles: {
          halign: rightSet.has(i) ? ('right' as const) : ('left' as const),
          cellPadding: colPadding(i),
        },
      })),
    ];
    autoTable(doc, {
      startY: y,
      head,
      body,
      foot,
      margin: { left: margin, right: margin },
      styles: { fontSize: 8.5, cellPadding: { top: 4.5, right: 6, bottom: 4.5, left: 6 }, valign: 'middle' },
      headStyles: { fillColor: [13, 74, 58], textColor: 255, fontStyle: 'bold' },
      footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' },
      columnStyles,
      didParseCell: (data) => {
        const colIdx = data.column.index;
        data.cell.styles.halign = rightSet.has(colIdx) ? 'right' : 'left';
        data.cell.styles.cellPadding = colPadding(colIdx);
      },
      showFoot: 'lastPage',
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 18;
  }

  // page numbers
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(
      `Page ${i} of ${pages}`,
      doc.internal.pageSize.getWidth() - margin,
      doc.internal.pageSize.getHeight() - 16,
      { align: 'right' },
    );
  }
  doc.save(opts.filename);
}
