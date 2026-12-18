import React, { useState, useRef, useEffect } from 'react';
import {
  Share,
  Share2,
  FileSpreadsheet,
  FileText,
  MessageSquare,
  Check,
  Columns3,
  ChevronDown,
  Lock,
} from 'lucide-react';
import {
  downloadPdf,
  downloadXlsx,
  fileSlug,
  fileStamp,
  normalizeSelectedColumns,
  selectMatchingColumns,
  type ExportColumnDef,
  type SheetSpec,
  type PdfSection,
} from '../../../utils/reportDownload';
import { openExternalUrl } from '../../../utils/openExternalUrl';
import { BodyPortal } from '../../ui';

export interface ReportShareMenuProps {
  reportTitle: string;
  periodLabel: string;
  orgName?: string;
  summaryMetrics?: { label: string; value: string }[];
  sheets: SheetSpec[];
  pdfSections: PdfSection[];
  filenamePrefix?: string;
  customWhatsappText?: string;
  align?: 'left' | 'right';
  className?: string;
  triggerClassName?: string;
  iconClassName?: string;
  iconOnly?: boolean;
  columns?: ExportColumnDef[];
  selectedColumns?: string[];
  onSelectedColumnsChange?: (ids: string[]) => void;
  matchColumnId?: (headerText: string, index: number) => string;
}

export const ReportShareMenu: React.FC<ReportShareMenuProps> = ({
  reportTitle,
  periodLabel,
  orgName = 'Hydrate Hub',
  summaryMetrics = [],
  sheets,
  pdfSections,
  filenamePrefix,
  customWhatsappText,
  align = 'right',
  className = '',
  triggerClassName,
  iconClassName,
  iconOnly = false,
  columns,
  selectedColumns,
  onSelectedColumnsChange,
  matchColumnId,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [colsOpen, setColsOpen] = useState(false);
  const [isExporting, setIsExporting] = useState<'pdf' | 'excel' | null>(null);
  const [copied, setCopied] = useState(false);
  const [dropdownSide, setDropdownSide] = useState<'left' | 'right'>(align);
  const [isMobile, setIsMobile] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const hasColumnPicker = Boolean(
    columns && columns.length > 0 && onSelectedColumnsChange && matchColumnId,
  );
  const activeColIds = columns
    ? normalizeSelectedColumns(columns, selectedColumns)
    : [];
  const activeColSet = new Set(activeColIds);

  const toggleColumn = (col: ExportColumnDef) => {
    if (!columns || !onSelectedColumnsChange || col.required) return;
    const next = activeColSet.has(col.id)
      ? activeColIds.filter((id) => id !== col.id)
      : [...activeColIds, col.id];
    onSelectedColumnsChange(normalizeSelectedColumns(columns, next));
  };

  const resetColumns = () => {
    if (!columns || !onSelectedColumnsChange) return;
    onSelectedColumnsChange(columns.map((c) => c.id));
  };

  // Detect mobile / narrow viewport
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 640);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Auto-detect side for desktop popover
  useEffect(() => {
    if (isOpen && menuRef.current && !isMobile) {
      const rect = menuRef.current.getBoundingClientRect();
      if (rect.right < 265) {
        setDropdownSide('left');
      } else if (rect.left + 265 > window.innerWidth) {
        setDropdownSide('right');
      } else {
        setDropdownSide(align);
      }
    }
  }, [isOpen, align, isMobile]);

  // Close on outside click / escape
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setIsOpen(false);
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEsc);
      if (isMobile) document.body.style.overflow = 'hidden';
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
      document.body.style.overflow = '';
    };
  }, [isOpen, isMobile]);

  const slug = fileSlug(filenamePrefix || reportTitle);

  const handleShareWhatsApp = () => {
    setIsOpen(false);
    let text = customWhatsappText;
    if (!text) {
      const lines: string[] = [
        `📊 *${orgName} · ${reportTitle}*`,
        `📅 Period: ${periodLabel}`,
        `━━━━━━━━━━━━━━━━━━━━`,
      ];

      if (summaryMetrics.length > 0) {
        summaryMetrics.forEach((m) => {
          lines.push(`• *${m.label}:* ${m.value}`);
        });
        lines.push(`━━━━━━━━━━━━━━━━━━━━`);
      }

      if (sheets[0]?.rows && sheets[0].rows.length > 0) {
        const topRows = sheets[0].rows.slice(0, 5);
        lines.push(`📋 *Recent Items:*`);
        topRows.forEach((r) => {
          lines.push(`  - ${r[0]} | ${r[r.length - 1]}`);
        });
        if (sheets[0].rows.length > 5) {
          lines.push(`  _...and ${sheets[0].rows.length - 5} more entries_`);
        }
        lines.push(`━━━━━━━━━━━━━━━━━━━━`);
      }

      lines.push(`_Generated on ${new Date().toLocaleDateString('en-IN')}_`);
      text = lines.join('\n');
    }

    const whatsappUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    if (!openExternalUrl(whatsappUrl)) {
      navigator.clipboard?.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  const handleDownloadPdf = async () => {
    setIsOpen(false);
    setIsExporting('pdf');
    try {
      const projectedSections =
        hasColumnPicker && matchColumnId
          ? pdfSections.map((s) => selectMatchingColumns(s, matchColumnId, activeColIds))
          : pdfSections;
      await downloadPdf({
        filename: `${slug}-${fileStamp()}.pdf`,
        title: `${orgName} - ${reportTitle}`,
        subtitle: [
          `Period: ${periodLabel}`,
          `Generated: ${new Date().toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}`,
        ],
        landscape: projectedSections.some((s) => s.header.length > 5),
        sections: projectedSections,
      });
    } catch (err) {
      console.error('Failed to export PDF:', err);
    } finally {
      setIsExporting(null);
    }
  };

  const handleDownloadExcel = async () => {
    setIsOpen(false);
    setIsExporting('excel');
    try {
      const projectedSheets =
        hasColumnPicker && matchColumnId
          ? sheets.map((s) => selectMatchingColumns(s, matchColumnId, activeColIds))
          : sheets;
      await downloadXlsx(`${slug}-${fileStamp()}.xlsx`, projectedSheets);
    } catch (err) {
      console.error('Failed to export Excel:', err);
    } finally {
      setIsExporting(null);
    }
  };

  const menuContent = (
    <>
      <div className="px-3 py-2 border-b border-slate-100 mb-1">
        <p className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
          Share & Export
        </p>
        <p className="text-xs font-bold text-slate-800 truncate">{reportTitle}</p>
      </div>

      <div className="space-y-0.5">
        <button
          type="button"
          onClick={handleShareWhatsApp}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-emerald-50 text-slate-800 transition cursor-pointer group"
        >
          <div className="h-9 w-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 group-hover:bg-emerald-600 group-hover:text-white transition">
            <MessageSquare size={16} />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 group-hover:text-emerald-900">
              Share via WhatsApp
            </div>
            <div className="text-xs text-slate-400 truncate">Send summary message</div>
          </div>
        </button>

        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={isExporting !== null}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-rose-50 text-slate-800 transition cursor-pointer group disabled:opacity-50"
        >
          <div className="h-9 w-9 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 group-hover:bg-rose-600 group-hover:text-white transition">
            <FileText size={16} />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 group-hover:text-rose-900">
              Download as PDF
            </div>
            <div className="text-xs text-slate-400 truncate">
              {hasColumnPicker ? `${activeColIds.length}/${columns!.length} columns · A4 document` : 'Print-ready A4 document'}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={handleDownloadExcel}
          disabled={isExporting !== null}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-emerald-50 text-slate-800 transition cursor-pointer group disabled:opacity-50"
        >
          <div className="h-9 w-9 rounded-lg bg-emerald-100 text-[#047857] flex items-center justify-center shrink-0 group-hover:bg-[#047857] group-hover:text-white transition">
            <FileSpreadsheet size={16} />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 group-hover:text-emerald-900">
              Download as Excel
            </div>
            <div className="text-xs text-slate-400 truncate">
              {hasColumnPicker ? `${activeColIds.length}/${columns!.length} columns · .xlsx` : 'Full .xlsx spreadsheet'}
            </div>
          </div>
        </button>
      </div>

      {hasColumnPicker && columns && (
        <div className="mt-1 pt-1 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setColsOpen((v) => !v)}
            aria-expanded={colsOpen}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Columns3 size={15} className="text-slate-500" />
              <span>Choose columns ({activeColIds.length}/{columns.length})</span>
            </span>
            <ChevronDown size={14} className={`text-slate-400 transition-transform ${colsOpen ? 'rotate-180' : ''}`} />
          </button>

          {colsOpen && (
            <div className="px-2 pb-2 pt-1 space-y-1 max-h-52 overflow-y-auto">
              <div className="flex items-center justify-between px-1 pb-1">
                <span className="text-[11px] font-semibold text-slate-400">Include in PDF & Excel</span>
                {activeColIds.length < columns.length && (
                  <button
                    type="button"
                    onClick={resetColumns}
                    className="text-[11px] font-bold text-[var(--primary)] hover:underline cursor-pointer"
                  >
                    Select all
                  </button>
                )}
              </div>
              {columns.map((col) => {
                const checked = activeColSet.has(col.id);
                return (
                  <label
                    key={col.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs select-none ${
                      col.required ? 'text-slate-500 bg-slate-50 cursor-default' : 'text-slate-800 hover:bg-slate-50 cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={col.required}
                        onChange={() => toggleColumn(col)}
                        className="size-3.5 accent-[var(--primary)] shrink-0"
                      />
                      <span className="truncate font-medium">{col.label}</span>
                    </span>
                    {col.required && <Lock size={11} className="text-slate-400 shrink-0" />}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className={`relative inline-block ${className}`} ref={menuRef}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Share and export options"
        aria-expanded={isOpen}
        className={
          triggerClassName ||
          (iconOnly
            ? "inline-flex items-center justify-center w-9 h-9 rounded-full text-white hover:bg-white/15 active:scale-95 transition-all cursor-pointer"
            : "flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold shadow-xs transition-colors cursor-pointer")
        }
      >
        {iconOnly ? (
          <Share size={17} strokeWidth={2.2} className={iconClassName || "text-white"} />
        ) : (
          <>
            <Share2 size={14} className={iconClassName || "text-slate-600"} />
            <span className="font-bold">Share</span>
          </>
        )}
      </button>

      {/* Mobile: full-width bottom sheet to avoid clipping */}
      {isOpen && isMobile && (
        <BodyPortal>
          <div
            className="fixed inset-0 bg-black/40 z-[90]"
            onClick={() => setIsOpen(false)}
            aria-hidden
          />
          <div className="fixed bottom-0 left-0 right-0 z-[95] rounded-t-2xl border border-slate-200 bg-white p-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl animate-in slide-in-from-bottom duration-200 max-h-[82dvh] overflow-y-auto overscroll-contain">
            <div className="w-10 h-1 rounded-full bg-slate-200 mx-auto mb-2" />
            {menuContent}
          </div>
        </BodyPortal>
      )}

      {/* Desktop / tablet: anchored dropdown */}
      {isOpen && !isMobile && (
        <div
          className={`absolute ${
            dropdownSide === 'left' ? 'left-0' : 'right-0'
          } mt-1.5 w-72 max-w-[min(18rem,calc(100vw-1.5rem))] rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl z-[60] animate-in fade-in zoom-in-95 duration-100 text-left`}
        >
          {menuContent}
        </div>
      )}

      {copied && (
        <div className="absolute top-full mt-2 left-1/2 -translate-x-1/2 px-2.5 py-1 bg-slate-900 text-white text-xs font-bold rounded-lg shadow-lg z-[70] whitespace-nowrap flex items-center gap-1">
          <Check size={12} className="text-emerald-400" /> Copied summary to clipboard!
        </div>
      )}
    </div>
  );
};
