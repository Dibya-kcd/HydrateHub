import React, { useMemo, useState } from 'react';
import { Check, ChevronLeft, Pencil, Plus, Route, Search, Trash2, Users, X } from 'lucide-react';
import { useLedger } from '../../context/LedgerContext';
import { isBillOnlyBeatCustomer, useBeats } from '../../hooks/useBeats';
import { useIsMobile } from '../../hooks/useIsMobile';
import { SUGGESTED_BEAT_NAMES, beatOfCustomer, placesWithoutBeat, suggestBeat } from '../../utils/beats';
import { ToggleSwitch } from '../ui/ToggleSwitch';
import { BodyPortal } from '../ui';

/**
 * Settings → Beats (owner only). Create, rename, switch off and delete beats, say which salesmen work each one,
 * and map customers into beats (manual searchable picker, suggestions from places already typed, and auto-match preview).
 */
export const BeatsSettings: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  const isPhone = useIsMobile(1023);
  const { currentUser, salesmen, customers, goBack } = useLedger();
  const {
    beats, configured, billOnlyCustomers, addBeat, addBeats, renameBeat, updateBeat, deleteBeat, assignCustomers, assignCustomersBatch, customersIn,
  } = useBeats();

  const handleBack = () => {
    if (onBack) onBack();
    else goBack();
  };

  const [newName, setNewName] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [picked, setPicked] = useState<string[]>(SUGGESTED_BEAT_NAMES);
  const [extra, setExtra] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState<string>('');
  const [matchOpen, setMatchOpen] = useState(false);
  const [matchOff, setMatchOff] = useState<Set<string>>(new Set());

  // Manual customer mapping picker state (shared across desktop modal & phone sub-screen)
  const [managingBeatId, setManagingBeatId] = useState<string | null>(null);
  const [custSearch, setCustSearch] = useState('');
  const [custFilter, setCustFilter] = useState<'all' | 'in' | 'unassigned'>('all');

  // Unassigned customer quick-assign / bulk-assign state
  const [unassignedOpen, setUnassignedOpen] = useState(false);
  const [unassignedSearch, setUnassignedSearch] = useState('');
  const [unassignedTargetBeatId, setUnassignedTargetBeatId] = useState('');
  const [unassignedSelected, setUnassignedSelected] = useState<Set<string>>(new Set());

  // Phone sub-screen state
  const [phoneSelectedId, setPhoneSelectedId] = useState<string | null>(null);
  const [phoneEditName, setPhoneEditName] = useState('');
  const [phoneEditActive, setPhoneEditActive] = useState(true);
  const [phoneAddOpen, setPhoneAddOpen] = useState(false);
  const [phoneMoveOpen, setPhoneMoveOpen] = useState(false);
  const [phoneMoveTargetId, setPhoneMoveTargetId] = useState('');

  const allCustomers = useMemo(
    () =>
      [...(customers || []), ...billOnlyCustomers].sort((a, b) =>
        (a.name || '').localeCompare(b.name || ''),
      ),
    [customers, billOnlyCustomers],
  );
  const staff = useMemo(() => (salesmen || []).filter((s) => s.active !== false), [salesmen]);
  const unassigned = useMemo(
    () => allCustomers.filter((c) => !beatOfCustomer(c, beats)),
    [allCustomers, beats],
  );
  const places = useMemo(
    () => (configured ? placesWithoutBeat(allCustomers, beats).slice(0, 8) : []),
    [allCustomers, beats, configured],
  );
  const matches = useMemo(() => {
    const out: { c: (typeof unassigned)[number]; beat: (typeof beats)[number] }[] = [];
    for (const c of unassigned) {
      const beat = suggestBeat(c, beats);
      if (beat) out.push({ c, beat });
    }
    return out;
  }, [unassigned, beats]);

  const managingBeat = managingBeatId ? beats.find((b) => b.id === managingBeatId) : undefined;
  const filteredPickerCustomers = useMemo(() => {
    if (!managingBeat) return [];
    const q = custSearch.trim().toLowerCase();
    return allCustomers.filter((c) => {
      const curBeat = beatOfCustomer(c, beats);
      if (custFilter === 'in' && curBeat?.id !== managingBeat.id) return false;
      if (custFilter === 'unassigned' && curBeat) return false;
      if (!q) return true;
      return (
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.phone || '').toLowerCase().includes(q) ||
        String(c.city || '').toLowerCase().includes(q) ||
        String(c.route || '').toLowerCase().includes(q) ||
        String(c.address || '').toLowerCase().includes(q)
      );
    });
  }, [allCustomers, beats, managingBeat, custSearch, custFilter]);

  const filteredUnassigned = useMemo(() => {
    const q = unassignedSearch.trim().toLowerCase();
    if (!q) return unassigned;
    return unassigned.filter(
      (c) =>
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.phone || '').toLowerCase().includes(q) ||
        String(c.city || '').toLowerCase().includes(q) ||
        String(c.route || '').toLowerCase().includes(q) ||
        String(c.address || '').toLowerCase().includes(q),
    );
  }, [unassigned, unassignedSearch]);

  if (currentUser?.role !== 'admin') {
    if (isPhone) {
      return (
        <BodyPortal>
          <div id="view-settings" className="rt-flow-phone">
            <div className="hh-sales-top hh-sales-top--flush hh-inv-top hh-inv-top--flow">
              <div className="hh-sales-top__row">
                <button type="button" className="hh-inv-backbtn" onClick={handleBack}>
                  <ChevronLeft size={20} strokeWidth={2.4} aria-hidden="true" />
                  <span>Beats</span>
                </button>
              </div>
            </div>
            <div className="rt-flow-phone__body">
              <div className="hh-inv-card text-sm text-slate-600">Only the owner can change beats.</div>
            </div>
          </div>
        </BodyPortal>
      );
    }
    return (
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 text-sm text-slate-600">
        Only the owner can change beats.
      </div>
    );
  }

  const say = (tone: 'ok' | 'err', text: string) => setMsg({ tone, text });
  const card = 'rounded-2xl border p-4 sm:p-5 shadow-xs';
  const chip = (on: boolean) =>
    `h-8 px-3 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
      on
        ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-2xs'
        : 'bg-white/85 text-slate-700 border-black/10 hover:bg-white'
    }`;
  const btn = 'h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer transition-colors';

  const createInitial = () => {
    const names = [...picked, ...extra.split(',').map((s) => s.trim()).filter(Boolean)];
    const n = addBeats(names);
    say(n > 0 ? 'ok' : 'err', n > 0 ? `${n} beat${n === 1 ? '' : 's'} created.` : 'Pick or type at least one beat name.');
    setExtra('');
  };

  const openManageCustomers = (beatId: string) => {
    setManagingBeatId(beatId);
    setCustSearch('');
    setCustFilter('all');
  };

  const toggleCustomerInBeat = (customerId: string, targetBeatId: string, isCurrentlyIn: boolean) => {
    const n = assignCustomers([customerId], isCurrentlyIn ? null : targetBeatId);
    if (n > 0) {
      say('ok', isCurrentlyIn ? 'Customer removed from beat.' : 'Customer assigned to beat.');
    }
  };

  const renderCustomerPickerList = (targetBeatId: string) => (
    <div className="space-y-3">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
        <input
          type="search"
          value={custSearch}
          onChange={(e) => setCustSearch(e.target.value)}
          placeholder="Search customer, phone, area..."
          className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20"
        />
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter customers">
        {([
          { id: 'all', label: `All (${allCustomers.length})` },
          { id: 'in', label: `In beat (${customersIn(targetBeatId).length})` },
          { id: 'unassigned', label: `No beat (${unassigned.length})` },
        ] as const).map((f) => (
          <button
            key={f.id}
            type="button"
            className={chip(custFilter === f.id)}
            aria-pressed={custFilter === f.id}
            onClick={() => setCustFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filteredPickerCustomers.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">
          No matching customers found.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white max-h-[52vh] overflow-y-auto">
          {filteredPickerCustomers.map((c) => {
            const curBeat = beatOfCustomer(c, beats);
            const isIn = curBeat?.id === targetBeatId;
            const sub = [
              c.phone,
              c.city || c.route || c.address,
              isBillOnlyBeatCustomer(c.id) ? 'From bills' : '',
            ].filter(Boolean).join(' · ');
            return (
              <label
                key={c.id}
                className="flex items-center gap-3 px-3 py-2.5 text-xs cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={isIn}
                  onChange={() => toggleCustomerInBeat(c.id, targetBeatId, isIn)}
                  className="size-4 accent-[var(--primary)] shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-slate-900 truncate">{c.name}</div>
                  {sub && <div className="text-[11px] text-slate-500 truncate">{sub}</div>}
                </div>
                {curBeat && !isIn && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold shrink-0 max-w-[120px] truncate">
                    {curBeat.name}
                  </span>
                )}
                {isIn && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold shrink-0">
                    Assigned
                  </span>
                )}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderUnassignedAssignPanel = () => {
    const activeBeatOptions = beats.filter((b) => b.active !== false);
    const chosenBeatId = unassignedTargetBeatId && activeBeatOptions.some((b) => b.id === unassignedTargetBeatId)
      ? unassignedTargetBeatId
      : activeBeatOptions[0]?.id || '';

    if (activeBeatOptions.length === 0) return null;

    const MAX_SHOWN = 200;
    const visible = filteredUnassigned.slice(0, MAX_SHOWN);
    const unassignedIdSet = new Set(unassigned.map((c) => c.id));
    const selectedIds = Array.from(unassignedSelected).filter((id) => unassignedIdSet.has(id));
    const visibleSelectedCount = visible.filter((c) => unassignedSelected.has(c.id)).length;
    const allVisibleSelected = visible.length > 0 && visibleSelectedCount === visible.length;
    const targetBeat = activeBeatOptions.find((b) => b.id === chosenBeatId);

    const toggleOne = (id: string) => {
      setUnassignedSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    };

    const toggleAllVisible = () => {
      setUnassignedSelected((prev) => {
        const next = new Set(prev);
        if (allVisibleSelected) {
          for (const c of visible) next.delete(c.id);
        } else {
          for (const c of visible) next.add(c.id);
        }
        return next;
      });
    };

    const assignSelectedBatch = () => {
      if (selectedIds.length === 0 || !chosenBeatId) return;
      const n = assignCustomers(selectedIds, chosenBeatId);
      setUnassignedSelected(new Set());
      if (n > 0) {
        say('ok', `${n} customer${n === 1 ? '' : 's'} assigned to ${targetBeat?.name || 'beat'}.`);
      }
    };

    return (
      <div className="pt-2 border-t border-slate-100 space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={unassignedSearch}
              onChange={(e) => setUnassignedSearch(e.target.value)}
              placeholder="Search by name, phone, or area..."
              className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white"
            />
          </div>
          <select
            value={chosenBeatId}
            onChange={(e) => setUnassignedTargetBeatId(e.target.value)}
            aria-label="Target beat"
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
          >
            {activeBeatOptions.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>

        {visible.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-3 min-w-0">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleAllVisible}
                  className="size-4 accent-[var(--primary)] shrink-0"
                />
                <span>
                  {allVisibleSelected
                    ? `Unselect all (${visible.length})`
                    : `Select all (${visible.length})`}
                </span>
              </label>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setUnassignedSelected(new Set())}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={assignSelectedBatch}
              className={`${btn} bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed shrink-0`}
            >
              {selectedIds.length > 0 ? `Assign selected (${selectedIds.length})` : 'Assign selected'}
            </button>
          </div>
        )}

        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {visible.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-slate-500">No matching unassigned customers.</div>
          ) : (
            visible.map((c) => {
              const checked = unassignedSelected.has(c.id);
              const sub = [
                c.phone,
                c.city || c.route || c.address,
                isBillOnlyBeatCustomer(c.id) ? 'From bills' : '',
              ].filter(Boolean).join(' · ');
              return (
                <div
                  key={c.id}
                  className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                    checked ? 'bg-blue-50/60' : ''
                  }`}
                >
                  <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOne(c.id)}
                      className="size-4 accent-[var(--primary)] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 truncate">{c.name}</div>
                      {sub && <div className="text-[11px] text-slate-500 truncate">{sub}</div>}
                    </div>
                  </label>
                  <button
                    type="button"
                    className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0`}
                    onClick={() => {
                      const n = assignCustomers([c.id], chosenBeatId);
                      setUnassignedSelected((prev) => {
                        if (!prev.has(c.id)) return prev;
                        const next = new Set(prev);
                        next.delete(c.id);
                        return next;
                      });
                      if (n > 0) say('ok', `${c.name} assigned to ${targetBeat?.name || 'beat'}.`);
                    }}
                  >
                    Assign
                  </button>
                </div>
              );
            })
          )}
        </div>
        {filteredUnassigned.length > MAX_SHOWN && (
          <p className="text-[11px] text-slate-500 px-1 tabular-nums">
            Showing first {MAX_SHOWN} of {filteredUnassigned.length} unassigned customers. Use search to narrow down.
          </p>
        )}
      </div>
    );
  };

  const deleting_ = deleting ? beats.find((b) => b.id === deleting) : undefined;
  const deletingMembers = deleting_ ? customersIn(deleting_.id) : [];

  const phoneEditingBeat = phoneSelectedId ? beats.find((b) => b.id === phoneSelectedId) : undefined;
  const phoneEditingMembers = phoneEditingBeat ? customersIn(phoneEditingBeat.id) : [];

  if (isPhone) {
    if (managingBeat) {
      return (
        <BodyPortal>
          <div id="view-settings" className="rt-flow-phone">
            <div className="hh-sales-top hh-sales-top--flush hh-inv-top hh-inv-top--flow">
              <div className="hh-sales-top__row">
                <button
                  type="button"
                  className="hh-inv-backbtn"
                  onClick={() => setManagingBeatId(null)}
                >
                  <ChevronLeft size={20} strokeWidth={2.4} aria-hidden="true" />
                  <span className="truncate">{managingBeat.name}</span>
                </button>
                <span className="text-xs font-bold text-white/90 tabular-nums shrink-0 pr-1">
                  {customersIn(managingBeat.id).length} assigned
                </span>
              </div>
            </div>

            <div className="rt-flow-phone__body space-y-3">
              {msg && (
                <div
                  role="status"
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
                    msg.tone === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {msg.text}
                </div>
              )}
              {renderCustomerPickerList(managingBeat.id)}
            </div>

            <div className="hh-set-footer">
              <button
                type="button"
                className="hh-inv-btn-primary w-full"
                onClick={() => setManagingBeatId(null)}
              >
                Done
              </button>
            </div>
          </div>
        </BodyPortal>
      );
    }

    if (phoneEditingBeat) {
      const otherBeats = beats.filter((x) => x.id !== phoneEditingBeat.id);
      const previewNames = phoneEditingMembers.slice(0, 3).map((c) => c.name).join(', ');
      return (
        <BodyPortal>
          <div id="view-settings" className="rt-flow-phone">
            <div className="hh-sales-top hh-sales-top--flush hh-inv-top hh-inv-top--flow">
              <div className="hh-sales-top__row">
                <button
                  type="button"
                  className="hh-inv-backbtn"
                  onClick={() => setPhoneSelectedId(null)}
                >
                  <ChevronLeft size={20} strokeWidth={2.4} aria-hidden="true" />
                  <span>Edit beat</span>
                </button>
                <button
                  type="button"
                  className="hh-sales-top__iconbtn"
                  aria-label={`Delete ${phoneEditingBeat.name}`}
                  onClick={() => { setDeleting(phoneEditingBeat.id); setMoveTo(''); }}
                >
                  <Trash2 size={18} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="rt-flow-phone__body space-y-3">
              {msg && (
                <div
                  role="status"
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
                    msg.tone === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {msg.text}
                </div>
              )}

              <label className="hh-inv-field hh-inv-field--focus">
                <span className="hh-inv-field__label">BEAT NAME</span>
                <input
                  type="text"
                  value={phoneEditName}
                  onChange={(e) => setPhoneEditName(e.target.value)}
                  placeholder="Beat name"
                />
              </label>

              <div className="flex items-center justify-between gap-3 py-1 px-0.5">
                <div
                  id="phone-beat-active-lbl"
                  onClick={() => setPhoneEditActive((v) => !v)}
                  className="cursor-pointer select-none min-w-0"
                >
                  <div className="text-sm font-bold text-slate-900">Active</div>
                  <div className="text-xs text-slate-500">Inactive beats are hidden from filters</div>
                </div>
                <ToggleSwitch
                  id="toggle-phone-beat-active"
                  checked={phoneEditActive}
                  onChange={setPhoneEditActive}
                  ariaLabelledBy="phone-beat-active-lbl"
                />
              </div>

              <div className="hh-inv-card space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900">Customers in this beat</span>
                  <span className="hh-set-badge-blue tabular-nums">{phoneEditingMembers.length}</span>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {phoneEditingMembers.length === 0
                    ? 'No customers assigned to this beat yet.'
                    : `${previewNames}${phoneEditingMembers.length > 3 ? '...' : ''}`}
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  <button
                    type="button"
                    onClick={() => openManageCustomers(phoneEditingBeat.id)}
                    className="text-xs font-bold text-[#2864d9] cursor-pointer"
                  >
                    Assign / manage customers
                  </button>
                  {phoneEditingMembers.length > 0 && otherBeats.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneMoveTargetId(otherBeats[0]?.id || '');
                        setPhoneMoveOpen(true);
                      }}
                      className="text-xs font-bold text-slate-600 cursor-pointer"
                    >
                      Move all to another beat
                    </button>
                  )}
                </div>
              </div>

              <div className="hh-inv-card space-y-2">
                <span className="text-xs font-bold text-slate-700 block">Assigned salesmen</span>
                {staff.length === 0 ? (
                  <p className="text-xs text-slate-400">Add salesmen under Staff first.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {staff.map((s) => {
                      const on = (phoneEditingBeat.salesmanIds || []).includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-pressed={on}
                          className={chip(on)}
                          onClick={() =>
                            updateBeat(phoneEditingBeat.id, {
                              salesmanIds: on
                                ? (phoneEditingBeat.salesmanIds || []).filter((x) => x !== s.id)
                                : [...(phoneEditingBeat.salesmanIds || []), s.id],
                            })
                          }
                        >
                          {on && <Check size={12} className="shrink-0" />}
                          <span>{s.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="hh-set-footer">
              <button
                type="button"
                className="hh-inv-btn-primary w-full"
                onClick={() => {
                  const trimmed = phoneEditName.trim();
                  if (!trimmed) {
                    say('err', 'Beat name is required.');
                    return;
                  }
                  const r = renameBeat(phoneEditingBeat.id, trimmed, { active: phoneEditActive });
                  if (!r.ok) {
                    say('err', r.error || 'Could not save beat.');
                    return;
                  }
                  say('ok', 'Beat updated.');
                  setPhoneSelectedId(null);
                }}
              >
                Save beat
              </button>
            </div>

            {phoneMoveOpen && (
              <BodyPortal>
                <div className="rt-bsheet-scrim" role="dialog" aria-modal="true" aria-label="Move customers" onClick={() => setPhoneMoveOpen(false)}>
                  <div className="rt-bsheet" onClick={(e) => e.stopPropagation()}>
                    <div className="hh-grab" aria-hidden="true" />
                    <h3 className="text-base font-extrabold text-slate-900">Move {phoneEditingMembers.length} customers</h3>
                    <p className="text-xs text-slate-500">Pick the beat to move all customers from {phoneEditingBeat.name}:</p>
                    <label className="hh-inv-field">
                      <span className="hh-inv-field__label">DESTINATION BEAT</span>
                      <select value={phoneMoveTargetId} onChange={(e) => setPhoneMoveTargetId(e.target.value)}>
                        {otherBeats.map((x) => (
                          <option key={x.id} value={x.id}>{x.name}</option>
                        ))}
                      </select>
                    </label>
                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <button type="button" className="hh-inv-btn-outline" onClick={() => setPhoneMoveOpen(false)}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="hh-inv-btn-primary"
                        disabled={!phoneMoveTargetId}
                        onClick={() => {
                          const count = assignCustomers(phoneEditingMembers.map((m) => m.id), phoneMoveTargetId);
                          setPhoneMoveOpen(false);
                          say('ok', `${count} customer${count === 1 ? '' : 's'} moved.`);
                        }}
                      >
                        Move all
                      </button>
                    </div>
                  </div>
                </div>
              </BodyPortal>
            )}

            {deleting_ && (
              <BodyPortal>
                <div className="rt-bsheet-scrim" role="dialog" aria-modal="true" onClick={() => setDeleting(null)}>
                  <div className="rt-bsheet" onClick={(e) => e.stopPropagation()}>
                    <div className="hh-grab" aria-hidden="true" />
                    <h3 className="text-base font-extrabold text-rose-600">Delete &quot;{deleting_.name}&quot;?</h3>
                    {deletingMembers.length > 0 ? (
                      <>
                        <p className="text-xs text-slate-600">{deletingMembers.length} customer{deletingMembers.length === 1 ? ' is' : 's are'} in this beat. Choose where they go:</p>
                        <label className="hh-inv-field">
                          <span className="hh-inv-field__label">MOVE CUSTOMERS TO</span>
                          <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                            <option value="">No beat (assign later)</option>
                            {beats.filter((x) => x.id !== deleting_.id && x.active !== false).map((x) => (
                              <option key={x.id} value={x.id}>{x.name}</option>
                            ))}
                          </select>
                        </label>
                      </>
                    ) : (
                      <p className="text-xs text-slate-600">No customers are in this beat. Past trips keep their route name.</p>
                    )}
                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <button type="button" className="hh-inv-btn-outline" onClick={() => setDeleting(null)}>Keep</button>
                      <button
                        type="button"
                        className="hh-inv-btn-danger"
                        onClick={() => {
                          const r = deleteBeat(deleting_.id, moveTo === '' ? null : moveTo);
                          setDeleting(null);
                          setPhoneSelectedId(null);
                          say(r.ok ? 'ok' : 'err', r.ok ? `Beat "${deleting_.name}" deleted.` : r.error || '');
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              </BodyPortal>
            )}
          </div>
        </BodyPortal>
      );
    }

    return (
      <BodyPortal>
        <div id="view-settings" className="rt-flow-phone">
          <div className="hh-sales-top hh-sales-top--flush hh-inv-top hh-inv-top--flow">
            <div className="hh-sales-top__row">
              <button type="button" className="hh-inv-backbtn" onClick={handleBack}>
                <ChevronLeft size={20} strokeWidth={2.4} aria-hidden="true" />
                <span>Beats</span>
              </button>
              <button
                type="button"
                className="hh-sales-top__iconbtn"
                aria-label="Add beat"
                onClick={() => setPhoneAddOpen(true)}
              >
                <Plus size={20} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="rt-flow-phone__body space-y-2.5 hh-inv-pb">
            {msg && (
              <div
                role="status"
                className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
                  msg.tone === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {msg.text}
              </div>
            )}

            {!configured && (
              <div className="hh-inv-card space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900">Set up your beats</h3>
                <p className="text-xs text-slate-500">Tap to choose initial beats or add your own.</p>
                <div className="flex flex-wrap gap-1.5">
                  {SUGGESTED_BEAT_NAMES.map((n) => (
                    <button key={n} type="button" className={chip(picked.includes(n))} onClick={() => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]))}>
                      {picked.includes(n) && <Check size={12} className="shrink-0" />}
                      <span>{n}</span>
                    </button>
                  ))}
                </div>
                <label className="hh-inv-field">
                  <span className="hh-inv-field__label">OTHER BEATS (COMMA SEPARATED)</span>
                  <input
                    placeholder="e.g. Sixth Beat, Another Place"
                    value={extra}
                    onChange={(e) => setExtra(e.target.value)}
                  />
                </label>
                <button type="button" className="hh-inv-btn-primary w-full" onClick={createInitial}>
                  Create beats
                </button>
              </div>
            )}

            {configured && beats.length === 0 && (
              <div className="hh-inv-card text-center py-6 space-y-2">
                <p className="text-sm font-bold text-slate-800">No beats yet</p>
                <p className="text-xs text-slate-500">Tap + above to create your first delivery route.</p>
              </div>
            )}

            {beats.map((b) => {
              const members = customersIn(b.id).length;
              const isActive = b.active !== false;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setPhoneSelectedId(b.id);
                    setPhoneEditName(b.name);
                    setPhoneEditActive(b.active !== false);
                  }}
                  className="hh-inv-card w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="hh-set-icon bg-blue-50 text-[#2864d9]">
                      <Route size={16} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-slate-900 truncate">{b.name}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {members} customer{members === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>
                  <span className={isActive ? 'hh-set-badge-green shrink-0' : 'hh-set-badge-blue shrink-0'}>
                    {isActive ? 'Active' : 'Inactive'}
                  </span>
                </button>
              );
            })}

            {beats.length > 0 && (
              <div className="hh-inv-card space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-900">Customers without a beat</div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {unassigned.length === 0
                        ? 'All customers are mapped to a beat.'
                        : matches.length > 0
                          ? `${unassigned.length} unassigned · ${matches.length} address match${matches.length === 1 ? '' : 'es'}`
                          : `${unassigned.length} unassigned · no address matches found`}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {matches.length > 0 && (
                      <button
                        type="button"
                        className="text-xs font-bold text-[#2864d9] cursor-pointer"
                        onClick={() => {
                          setUnassignedOpen(false);
                          setMatchOpen((v) => !v);
                          setMatchOff(new Set());
                        }}
                      >
                        {matchOpen ? 'Hide' : `Auto-match ${matches.length}`}
                      </button>
                    )}
                    {unassigned.length > 0 && (
                      <button
                        type="button"
                        className="text-xs font-bold text-slate-700 cursor-pointer"
                        onClick={() => {
                          setMatchOpen(false);
                          setUnassignedOpen((v) => !v);
                        }}
                      >
                        {unassignedOpen ? 'Hide' : 'Assign'}
                      </button>
                    )}
                  </div>
                </div>
                {matchOpen && matches.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                      {matches.map(({ c, beat }) => (
                        <label key={c.id} className="flex items-center gap-2 py-2 text-xs cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!matchOff.has(c.id)}
                            onChange={() =>
                              setMatchOff((s) => {
                                const n = new Set(s);
                                if (n.has(c.id)) n.delete(c.id);
                                else n.add(c.id);
                                return n;
                              })
                            }
                          />
                          <span className="flex-1 min-w-0 truncate font-semibold text-slate-800">{c.name}</span>
                          <span className="font-bold text-[#2864d9] shrink-0">→ {beat.name}</span>
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="hh-inv-btn-primary w-full"
                      onClick={() => {
                        const assignments = matches
                          .filter(({ c }) => !matchOff.has(c.id))
                          .map(({ c, beat }) => ({ customerId: c.id, beatId: beat.id }));
                        const n = assignCustomersBatch(assignments);
                        setMatchOpen(false);
                        say('ok', `${n} customer${n === 1 ? '' : 's'} added to their beats.`);
                      }}
                    >
                      Apply matches
                    </button>
                  </div>
                )}
                {unassignedOpen && unassigned.length > 0 && renderUnassignedAssignPanel()}
              </div>
            )}
          </div>

          {phoneAddOpen && (
            <BodyPortal>
              <div className="rt-bsheet-scrim" role="dialog" aria-modal="true" aria-label="Add beat" onClick={() => setPhoneAddOpen(false)}>
                <div className="rt-bsheet" onClick={(e) => e.stopPropagation()}>
                  <div className="hh-grab" aria-hidden="true" />
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-extrabold text-slate-900">New beat</h3>
                    <button type="button" aria-label="Close" onClick={() => setPhoneAddOpen(false)} className="p-1 text-slate-400">
                      <X size={18} />
                    </button>
                  </div>
                  <label className="hh-inv-field hh-inv-field--focus">
                    <span className="hh-inv-field__label">BEAT NAME</span>
                    <input
                      type="text"
                      autoFocus
                      placeholder="e.g. Old Town"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                  </label>
                  {places.length > 0 && (
                    <div>
                      <div className="hh-set-section-lbl">Suggested from addresses</div>
                      <div className="flex flex-wrap gap-1.5">
                        {places.map((p) => (
                          <button
                            key={p.name}
                            type="button"
                            className={chip(false)}
                            onClick={() => {
                              const r = addBeat(p.name);
                              say(r.ok ? 'ok' : 'err', r.ok ? `Beat "${p.name}" added.` : r.error || '');
                              if (r.ok) setPhoneAddOpen(false);
                            }}
                          >
                            <span>{p.name}</span>
                            <span className="text-slate-400 tabular-nums">{p.count}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    className="hh-inv-btn-primary w-full"
                    disabled={!newName.trim()}
                    onClick={() => {
                      const r = addBeat(newName);
                      if (r.ok) {
                        setNewName('');
                        setPhoneAddOpen(false);
                        say('ok', `Beat "${r.beat?.name}" added.`);
                      } else {
                        say('err', r.error || 'Could not add.');
                      }
                    }}
                  >
                    Add beat
                  </button>
                </div>
              </div>
            </BodyPortal>
          )}
        </div>
      </BodyPortal>
    );
  }

  return (
    <div className="space-y-3.5">
      {msg && (
        <div
          role="status"
          className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
            msg.tone === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {!configured && (
        <div data-card-tone="sales" className={card}>
          <h3 className="text-sm font-bold text-slate-900">Set up your beats</h3>
          <p className="text-xs text-slate-500 mt-1">Tap to choose, then add any others (separate with commas). You can change all of this later.</p>
          <div className="flex flex-wrap gap-1.5 mt-3">
            {SUGGESTED_BEAT_NAMES.map((n) => (
              <button key={n} type="button" className={chip(picked.includes(n))} onClick={() => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]))}>
                {picked.includes(n) && <Check size={12} className="shrink-0" />}
                <span>{n}</span>
              </button>
            ))}
          </div>
          <input
            className="crate-input mt-3 w-full"
            placeholder="Other beats, e.g. Sixth Beat, Another Place"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
          <button
            type="button"
            className="mt-3 px-4 py-2 rounded-xl bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] text-xs font-semibold cursor-pointer"
            onClick={createInitial}
          >
            Create beats
          </button>
        </div>
      )}

      {configured && (
        <div data-card-tone="profit" className={card}>
          <div className="flex items-center gap-2">
            <input
              className="crate-input flex-1 min-w-0"
              placeholder="New beat name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget.nextElementSibling as HTMLButtonElement | null)?.click(); }}
            />
            <button
              type="button"
              className="px-4 py-2.5 rounded-xl bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              onClick={() => {
                const r = addBeat(newName);
                if (r.ok) { setNewName(''); say('ok', `Beat "${r.beat?.name}" added.`); } else say('err', r.error || 'Could not add.');
              }}
            >
              Add beat
            </button>
          </div>
          {places.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-100">
              <p className="text-xs text-slate-500 mb-2">Suggested from customer addresses:</p>
              <div className="flex flex-wrap gap-1.5">
                {places.map((p) => (
                  <button key={p.name} type="button" className={chip(false)} onClick={() => { const r = addBeat(p.name); say(r.ok ? 'ok' : 'err', r.ok ? `Beat "${p.name}" added.` : r.error || ''); }}>
                    <span>{p.name}</span>
                    <span className="text-slate-400 tabular-nums">{p.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {configured && beats.length === 0 && <div data-card-tone="neutral" className={card}><p className="text-sm text-slate-500">No beats yet. Add one above.</p></div>}

      <div className="space-y-3">
        {beats.map((b) => {
          const members = customersIn(b.id).length;
          const isEditing = editing?.id === b.id;
          const isActive = b.active !== false;
          return (
            <div
              key={b.id}
              data-card-tone={isActive ? 'sales' : 'neutral'}
              className={`${card} ${!isActive ? 'opacity-75' : ''}`}
            >
              {isEditing ? (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    className="crate-input flex-1 min-w-0"
                    value={editing.name}
                    onChange={(e) => setEditing({ id: b.id, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const r = renameBeat(b.id, editing.name);
                        if (r.ok) { setEditing(null); say('ok', 'Beat renamed. Its customers moved with it.'); }
                        else say('err', r.error || '');
                      }
                    }}
                    autoFocus
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      className={`${btn} bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)]`}
                      onClick={() => {
                        const r = renameBeat(b.id, editing.name);
                        if (r.ok) { setEditing(null); say('ok', 'Beat renamed. Its customers moved with it.'); }
                        else say('err', r.error || '');
                      }}
                    >
                      Save
                    </button>
                    <button type="button" className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`} onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`hh-icon-badge ${isActive ? 'hh-icon-badge--blue' : 'hh-icon-badge--slate'}`}>
                      <Route size={18} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[15px] font-extrabold text-slate-900 leading-snug break-words">
                          {b.name}
                        </h3>
                        {!isActive && (
                          <span className="px-2 py-0.5 rounded-full bg-white/80 text-xs font-bold uppercase text-slate-500 border border-slate-200">
                            Off
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/80 border border-black/5 text-xs font-bold text-slate-700 tabular-nums">
                          {members} customer{members === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      className={`${btn} border border-black/10 bg-white/85 text-[#2864d9] hover:bg-white`}
                      onClick={() => openManageCustomers(b.id)}
                    >
                      <Users size={12} className="shrink-0" />
                      <span>Customers</span>
                    </button>
                    <button
                      type="button"
                      className={`${btn} border border-black/10 bg-white/85 text-slate-800 hover:bg-white`}
                      onClick={() => setEditing({ id: b.id, name: b.name })}
                    >
                      <Pencil size={12} className="text-slate-600 shrink-0" />
                      <span>Rename</span>
                    </button>
                    <button
                      type="button"
                      className={`${btn} border border-black/10 bg-white/85 text-slate-800 hover:bg-white`}
                      onClick={() => updateBeat(b.id, { active: b.active === false })}
                    >
                      {b.active === false ? 'Switch on' : 'Switch off'}
                    </button>
                    <button
                      type="button"
                      className="ml-auto sm:ml-0 size-8 rounded-lg border border-rose-200/80 bg-white/80 text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
                      onClick={() => { setDeleting(b.id); setMoveTo(''); }}
                      aria-label={`Delete ${b.name}`}
                      title={`Delete ${b.name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              )}

              <div className="mt-3 pt-3 border-t border-black/5">
                <p className="text-xs font-medium text-slate-500 mb-2">Assigned salesmen</p>
                {staff.length === 0 ? (
                  <p className="text-xs text-slate-400">Add salesmen under Staff &amp; Roles first.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {staff.map((s) => {
                      const on = (b.salesmanIds || []).includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-pressed={on}
                          className={chip(on)}
                          onClick={() =>
                            updateBeat(b.id, {
                              salesmanIds: on
                                ? (b.salesmanIds || []).filter((x) => x !== s.id)
                                : [...(b.salesmanIds || []), s.id],
                            })
                          }
                        >
                          {on && <Check size={12} className="shrink-0" />}
                          <span>{s.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {beats.length > 0 && (
        <div
          data-card-tone={unassigned.length > 0 ? 'warning' : 'received'}
          className={card}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`hh-icon-badge ${
                  unassigned.length > 0 ? 'hh-icon-badge--amber' : 'hh-icon-badge--green'
                }`}
              >
                <Users size={18} />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">Customers without a beat</h3>
                <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                  {unassigned.length === 0
                    ? 'All customers are assigned to a beat.'
                    : matches.length > 0
                      ? `${unassigned.length} customer${unassigned.length === 1 ? '' : 's'} not assigned yet · ${matches.length} auto-match${matches.length === 1 ? '' : 'es'} ready.`
                      : `${unassigned.length} customer${unassigned.length === 1 ? '' : 's'} not assigned yet · no automatic address matches found.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              {matches.length > 0 && (
                <button
                  type="button"
                  className={`${btn} bg-slate-900 text-white hover:bg-slate-800`}
                  onClick={() => {
                    setUnassignedOpen(false);
                    setMatchOpen((v) => !v);
                    setMatchOff(new Set());
                  }}
                >
                  {matchOpen ? 'Hide matches' : `Auto-match ${matches.length}`}
                </button>
              )}
              {unassigned.length > 0 && (
                <button
                  type="button"
                  className={`${btn} border border-black/15 bg-white text-slate-800 hover:bg-slate-50`}
                  onClick={() => {
                    setMatchOpen(false);
                    setUnassignedOpen((v) => !v);
                  }}
                >
                  {unassignedOpen ? 'Hide list' : 'Assign manually'}
                </button>
              )}
            </div>
          </div>
          {matchOpen && matches.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-3">
              <p className="text-xs text-slate-500 mb-2">Matched from each customer&apos;s address. Uncheck any that do not fit, then apply.</p>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {matches.map(({ c, beat }) => (
                  <label key={c.id} className="flex items-center gap-2 py-2 text-xs cursor-pointer">
                    <input type="checkbox" checked={!matchOff.has(c.id)} onChange={() => setMatchOff((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
                    <span className="flex-1 min-w-0 break-words font-semibold text-slate-800">{c.name}</span>
                    <span className="font-semibold text-[var(--primary)] whitespace-nowrap shrink-0">→ {beat.name}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                className={`${btn} bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] mt-3`}
                onClick={() => {
                  const assignments = matches
                    .filter(({ c }) => !matchOff.has(c.id))
                    .map(({ c, beat }) => ({ customerId: c.id, beatId: beat.id }));
                  const n = assignCustomersBatch(assignments);
                  setMatchOpen(false);
                  say('ok', `${n} customer${n === 1 ? '' : 's'} added to their beats.`);
                }}
              >
                Apply matches
              </button>
            </div>
          )}
          {unassignedOpen && unassigned.length > 0 && renderUnassignedAssignPanel()}
        </div>
      )}

      {managingBeat && (
        <BodyPortal>
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
            role="dialog"
            aria-modal="true"
            aria-label={`Assign customers to ${managingBeat.name}`}
            onClick={() => setManagingBeatId(null)}
          >
            <div className="bg-white rounded-2xl p-5 max-w-lg w-full space-y-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-slate-900 truncate">Customers in {managingBeat.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {customersIn(managingBeat.id).length} assigned · toggle checkboxes to map or unmap customers
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setManagingBeatId(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer shrink-0"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>
              {renderCustomerPickerList(managingBeat.id)}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setManagingBeatId(null)}
                  className={`${btn} bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] px-5`}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </BodyPortal>
      )}

      {deleting_ && (
        <BodyPortal>
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true">
            <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-3">
              <h3 className="font-bold text-neutral-900">Delete &quot;{deleting_.name}&quot;?</h3>
              {deletingMembers.length > 0 ? (
                <>
                  <p className="text-xs text-neutral-600">{deletingMembers.length} customer{deletingMembers.length === 1 ? ' is' : 's are'} in this beat. Choose where they go:</p>
                  <select className="crate-input w-full" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                    <option value="">No beat (assign later)</option>
                    {beats.filter((x) => x.id !== deleting_.id && x.active !== false).map((x) => <option key={x.id} value={x.id}>Move to {x.name}</option>)}
                  </select>
                </>
              ) : (
                <p className="text-xs text-neutral-600">No customers are in this beat.</p>
              )}
              <p className="text-xs text-neutral-500">Past trips keep their route name. If unsure, use Switch off instead.</p>
              <div className="flex justify-end gap-2">
                <button type="button" className={`${btn} border border-neutral-300`} onClick={() => setDeleting(null)}>Cancel</button>
                <button
                  type="button"
                  className={`${btn} bg-rose-600 text-white`}
                  onClick={() => {
                    const r = deleteBeat(deleting_.id, moveTo === '' ? null : moveTo);
                    setDeleting(null);
                    say(r.ok ? 'ok' : 'err', r.ok ? `Beat "${deleting_.name}" deleted.` : r.error || '');
                  }}
                >
                  Delete beat
                </button>
              </div>
            </div>
          </div>
        </BodyPortal>
      )}
    </div>
  );
};
