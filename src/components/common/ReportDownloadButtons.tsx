import React, { useState, useRef, useEffect } from 'react';
import {
  Share2,
  FileSpreadsheet,
  FileText,
  MessageSquare,
  Loader2,
  Check,
  Columns3,
  ChevronDown,
  Lock,
} from 'lucide-react';
import { openExternalUrl } from '../../utils/openExternalUrl';
import { normalizeSelectedColumns, type ExportColumnDef } from '../../utils/reportDownload';

/** Unified Share & Export menu: Share via WhatsApp, Download as PDF, Download as Excel (with optional column picker). */
export const ReportDownloadButtons: React.FC<{
  onExcel: () => Promise<void> | void;
  onPdf: () => Promise<void> | void;
  onWhatsApp?: () => Promise<void> | void;
  reportTitle?: string;
  whatsappText?: string;
  disabled?: boolean;
  columns?: ExportColumnDef[];
  selectedColumns?: string[];
  onSelectedColumnsChange?: (ids: string[]) => void;
}> = ({
  onExcel,
  onPdf,
  onWhatsApp,
  reportTitle,
  whatsappText,
  disabled,
  columns,
  selectedColumns,
  onSelectedColumnsChange,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [colsOpen, setColsOpen] = useState(false);
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | 'whatsapp' | null>(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const hasColumnPicker = Boolean(columns && columns.length > 0 && onSelectedColumnsChange);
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

  const run = async (kind: 'xlsx' | 'pdf' | 'whatsapp', fn: () => Promise<void> | void) => {
    setBusy(kind);
    setErr('');
    try {
      await fn();
    } catch (e) {
      console.error('Report action failed', e);
      setErr('Action failed. Please try again.');
    } finally {
      setBusy(null);
      setIsOpen(false);
    }
  };

  const handleWhatsApp = () => {
    if (onWhatsApp) {
      return run('whatsapp', onWhatsApp);
    }
    const title = reportTitle || document.title || 'Business Report';
    const text = whatsappText || `📊 *${title}*\nReport summary from Hydrate Hub.\n_Generated on ${new Date().toLocaleDateString('en-IN')}_`;
    const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    if (!openExternalUrl(url)) {
      navigator.clipboard?.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
    setIsOpen(false);
  };

  return (
    <div className="relative inline-block text-left" ref={menuRef}>
      <button
        type="button"
        disabled={disabled || busy !== null}
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Share and download options"
        className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        {busy ? (
          <Loader2 size={14} className="animate-spin text-slate-500" />
        ) : (
          <Share2 size={14} className="text-slate-600" />
        )}
        <span>Download / Share</span>
        <ChevronDown size={13} className="text-slate-400" />
      </button>

      {/* Popover Menu */}
      {isOpen && (
        <div className="absolute right-0 mt-1.5 w-64 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl z-50 animate-in fade-in zoom-in-95 duration-100 text-left">
          <div className="px-3 py-1.5 border-b border-slate-100 mb-1">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
              Share & Export
            </p>
            {reportTitle && (
              <p className="text-xs font-bold text-slate-800 truncate">
                {reportTitle}
              </p>
            )}
          </div>

          <div className="space-y-0.5">
            {/* WhatsApp */}
            <button
              type="button"
              onClick={handleWhatsApp}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-emerald-50 text-slate-800 transition cursor-pointer group"
            >
              <div className="h-7 w-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 group-hover:bg-emerald-600 group-hover:text-white transition">
                <MessageSquare size={14} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">
                  Share via WhatsApp
                </div>
                <div className="text-xs text-slate-400">Summary message</div>
              </div>
            </button>

            {/* Download PDF */}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => run('pdf', onPdf)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-rose-50 text-slate-800 transition cursor-pointer group disabled:opacity-50"
            >
              <div className="h-7 w-7 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 group-hover:bg-rose-600 group-hover:text-white transition">
                <FileText size={14} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 group-hover:text-rose-900">
                  Download as PDF
                </div>
                <div className="text-xs text-slate-400">
                  {hasColumnPicker ? `${activeColIds.length}/${columns!.length} columns · A4 print` : 'Print-ready document'}
                </div>
              </div>
            </button>

            {/* Download Excel */}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => run('xlsx', onExcel)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-emerald-50 text-slate-800 transition cursor-pointer group disabled:opacity-50"
            >
              <div className="h-7 w-7 rounded-lg bg-emerald-100 text-[#047857] flex items-center justify-center shrink-0 group-hover:bg-[#047857] group-hover:text-white transition">
                <FileSpreadsheet size={14} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">
                  Download as Excel
                </div>
                <div className="text-xs text-slate-400">
                  {hasColumnPicker ? `${activeColIds.length}/${columns!.length} columns · .xlsx` : '.xlsx spreadsheet'}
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
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Columns3 size={14} className="text-slate-500" />
                  <span>Choose columns ({activeColIds.length}/{columns.length})</span>
                </span>
                <ChevronDown size={14} className={`text-slate-400 transition-transform ${colsOpen ? 'rotate-180' : ''}`} />
              </button>

              {colsOpen && (
                <div className="px-2 pb-1.5 pt-1 space-y-1 max-h-56 overflow-y-auto">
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
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs select-none ${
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
        </div>
      )}

      {copied && (
        <div className="absolute top-full mt-2 right-0 px-2.5 py-1 bg-slate-900 text-white text-xs font-bold rounded-lg shadow-lg z-50 whitespace-nowrap flex items-center gap-1">
          <Check size={12} className="text-emerald-400" /> Copied summary!
        </div>
      )}

      {err && <span className="text-xs text-rose-700 mt-1 block">{err}</span>}
    </div>
  );
};
