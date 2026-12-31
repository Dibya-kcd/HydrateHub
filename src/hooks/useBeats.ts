import { useCallback, useMemo } from 'react';
import { useLedger } from '../context/LedgerContext';
import { BEAT_ROUTES, BeatRoute } from '../constants/beats';
import type { Customer } from '../types';
import {
  DEFAULT_BEAT_HUB,
  beatOfCustomer,
  beatsForSalesman,
  findBeatNameClash,
  newBeatId,
  normBeat,
} from '../utils/beats';
import { normCustomerName, realLast10Phone } from '../utils/customerDedupe';

export const BILL_ONLY_PREFIX = '__billonly__:';

export const isBillOnlyBeatCustomer = (id?: string): boolean =>
  typeof id === 'string' && id.startsWith(BILL_ONLY_PREFIX);

/**
 * Beats / delivery areas. The owner's list lives in orgProfile.beats (synced with the profile) and is edited in
 * Settings → Beats (owner only). Until the owner saves one, the built-in default list is used.
 *
 * Customers are linked by `beatId`; `route` keeps the beat's name so older records and lists keep working.
 * Every change that touches customers (rename, move, delete, assign) is done here so the two never drift apart.
 */
export function useBeats() {
  const {
    orgProfile,
    updateOrgProfile,
    customers,
    existingCustomers,
    trips,
    upsertCustomersBatch,
    currentUser,
  } = useLedger();

  const configured = Array.isArray(orgProfile?.beats);
  const beats: BeatRoute[] = useMemo(
    () => (configured ? (orgProfile.beats as BeatRoute[]) : BEAT_ROUTES),
    [configured, orgProfile?.beats]
  );
  const activeBeats = useMemo(() => beats.filter((b) => b.active !== false), [beats]);

  // The beats a signed-in salesman works (set by the owner). Empty for the owner and for an unassigned salesman.
  const myBeats = useMemo(
    () => (currentUser?.role === 'salesman' ? beatsForSalesman(beats, currentUser.id) : []),
    [beats, currentUser]
  );

  // Customers discovered from invoices that do not have a saved master record yet.
  // Assigning them to a beat promotes them into a real master record in the same batched save.
  const billOnlyCustomers: Customer[] = useMemo(() => {
    const masterIdSet = new Set((customers || []).map((c) => c.id));
    const seenKeys = new Set<string>();
    const out: Customer[] = [];
    for (const ec of existingCustomers || []) {
      if (ec.id && masterIdSet.has(ec.id)) continue;
      const nk = normCustomerName(ec.name);
      if (!nk) continue;
      const p10 = realLast10Phone(ec.phone);
      const dedupeKey = `${nk}::${p10}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      out.push({
        id: `${BILL_ONLY_PREFIX}${dedupeKey}`,
        name: ec.name,
        nameOr: (ec as { nameOr?: string }).nameOr,
        phone: ec.phone || '',
        altPhone: ec.altPhone,
        address: ec.address,
        city: ec.city,
        gstin: ec.gstin,
        creditLimit: ec.creditLimit,
        openingBalance: ec.openingBalance || 0,
        createdAt: ec.lastBillDate || '',
      });
    }
    return out;
  }, [customers, existingCustomers]);

  const save = useCallback((next: BeatRoute[]) => updateOrgProfile({ beats: next }), [updateOrgProfile]);

  const customerBeat = useCallback((c: Parameters<typeof beatOfCustomer>[0]) => beatOfCustomer(c, beats), [beats]);

  const usage = useCallback(
    (name: string) => {
      const b = beats.find((x) => x.name === name);
      return {
        customers: (customers || []).filter((c) => (b ? beatOfCustomer(c, beats)?.id === b.id : (c.route || '').trim() === name)).length,
        trips: (trips || []).filter((t) => (t.route || '').trim() === name).length,
      };
    },
    [customers, trips, beats]
  );

  const customersIn = useCallback(
    (beatId: string): Customer[] => (customers || []).filter((c) => beatOfCustomer(c, beats)?.id === beatId),
    [customers, beats]
  );

  const stamp = (c: Customer, beat: BeatRoute | null): Customer =>
    beat ? { ...c, beatId: beat.id, route: beat.name } : { ...c, beatId: undefined, route: undefined };

  /** Assign multiple customers (potentially across different beats, including bill-only customers) in one save. */
  const assignCustomersBatch = useCallback(
    (assignments: Array<{ customerId: string; beatId: string | null }>): number => {
      if (!assignments.length) return 0;
      const list = customers || [];
      const masterById = new Map(list.map((c) => [c.id, c]));
      const billOnlyById = new Map(billOnlyCustomers.map((c) => [c.id, c]));
      const beatById = new Map(beats.map((b) => [b.id, b]));

      const targetBeatById = new Map<string, BeatRoute | null>();
      for (const a of assignments) {
        if (a.beatId !== null && !beatById.has(a.beatId)) continue;
        targetBeatById.set(a.customerId, a.beatId ? beatById.get(a.beatId)! : null);
      }
      if (targetBeatById.size === 0) return 0;

      // Also include any legacy same-shop duplicate master record (same normalized name, compatible phone)
      // so bulk beat assignment never leaves a duplicate copy unmapped.
      for (const [cid, desiredBeat] of Array.from(targetBeatById.entries())) {
        if (isBillOnlyBeatCustomer(cid)) continue;
        const s = masterById.get(cid);
        if (!s) continue;
        const sk = normCustomerName(s.name);
        if (!sk) continue;
        const sp = realLast10Phone(s.phone);
        for (const other of list) {
          if (targetBeatById.has(other.id) || normCustomerName(other.name) !== sk) continue;
          const op = realLast10Phone(other.phone);
          if (!sp || !op || sp === op) targetBeatById.set(other.id, desiredBeat);
        }
      }

      const toUpsert: Array<Omit<Customer, 'id' | 'createdAt'> & { id?: string; createdAt?: string }> = [];
      for (const [cid, beat] of targetBeatById) {
        if (isBillOnlyBeatCustomer(cid)) {
          if (!beat) continue;
          const virtual = billOnlyById.get(cid);
          if (!virtual) continue;
          const { id: _virtualId, ...rest } = virtual;
          toUpsert.push({
            ...rest,
            beatId: beat.id,
            route: beat.name,
            createdAt: virtual.createdAt || new Date().toISOString(),
          });
          continue;
        }
        const existing = masterById.get(cid);
        if (!existing) continue;
        const unchanged = beat
          ? existing.beatId === beat.id && existing.route === beat.name
          : !existing.beatId && !existing.route;
        if (unchanged) continue;
        toUpsert.push(stamp(existing, beat));
      }

      if (toUpsert.length === 0) return 0;
      const saved = upsertCustomersBatch(toUpsert);
      return saved.length;
    },
    [beats, customers, billOnlyCustomers, upsertCustomersBatch]
  );

  /** Put customers in a beat (or take them out with null). Returns how many changed. */
  const assignCustomers = useCallback(
    (customerIds: string[], beatId: string | null): number =>
      assignCustomersBatch(customerIds.map((customerId) => ({ customerId, beatId }))),
    [assignCustomersBatch]
  );

  const buildBeatRecord = (clean: string, existing: BeatRoute[], opts?: { hub?: string }): BeatRoute => {
    const preset = BEAT_ROUTES.find((r) => normBeat(r.name) === normBeat(clean));
    const canReuseId = preset && !existing.some((b) => b.id === preset.id);
    return {
      id: canReuseId ? preset.id : newBeatId(),
      name: clean,
      hub: opts?.hub ?? preset?.hub ?? DEFAULT_BEAT_HUB,
      stops: preset?.stops ? [...preset.stops] : [],
      label: preset?.label || clean,
      active: true,
    };
  };

  const addBeat = useCallback(
    (name: string, opts?: { hub?: string }): { ok: boolean; error?: string; beat?: BeatRoute } => {
      const clean = name.trim().replace(/\s+/g, ' ');
      if (!clean) return { ok: false, error: 'Enter a beat name.' };
      if (findBeatNameClash(beats, clean)) return { ok: false, error: `A beat named "${clean}" already exists.` };
      const base = configured ? beats : [];
      const beat = buildBeatRecord(clean, base, opts);
      // The first save replaces the built-in default list with the owner's own.
      void save([...base, beat]);
      return { ok: true, beat };
    },
    [beats, configured, save]
  );

  const addBeats = useCallback(
    (names: string[]): number => {
      const base = configured ? [...beats] : [];
      let added = 0;
      for (const raw of names) {
        const clean = raw.trim().replace(/\s+/g, ' ');
        if (!clean || findBeatNameClash(base, clean)) continue;
        base.push(buildBeatRecord(clean, base));
        added++;
      }
      if (added > 0) void save(base);
      return added;
    },
    [beats, configured, save]
  );

  /** Rename and keep every customer of the beat pointing at it (their `route` text follows the new name). */
  const renameBeat = useCallback(
    (
      id: string,
      name: string,
      patch?: Partial<Pick<BeatRoute, 'active' | 'salesmanIds'>>,
    ): { ok: boolean; error?: string } => {
      const clean = name.trim().replace(/\s+/g, ' ');
      const cur = beats.find((b) => b.id === id);
      if (!cur) return { ok: false, error: 'Beat not found.' };
      if (!clean) return { ok: false, error: 'Enter a beat name.' };
      if (findBeatNameClash(beats, clean, id)) return { ok: false, error: `A beat named "${clean}" already exists.` };
      if (clean === cur.name && !patch) return { ok: true };
      const members = clean !== cur.name ? customersIn(id) : [];
      void save(beats.map((b) => (b.id === id ? { ...b, ...patch, name: clean, label: clean } : b)));
      if (members.length > 0) {
        upsertCustomersBatch(members.map((c) => ({ ...c, beatId: id, route: clean })));
      }
      return { ok: true };
    },
    [beats, customersIn, save, upsertCustomersBatch]
  );

  const updateBeat = useCallback(
    (id: string, patch: Partial<BeatRoute> & { salesmanIds?: string[] }) => {
      void save(beats.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    },
    [beats, save]
  );

  /**
   * Delete a beat. If customers are in it, they must be moved to another beat (or released to "no beat") first;
   * the caller chooses with `moveTo`: a beat id, null = release, undefined = refuse when the beat is in use.
   */
  const deleteBeat = useCallback(
    (id: string, moveTo?: string | null): { ok: boolean; error?: string } => {
      const members = customersIn(id);
      if (members.length > 0 && moveTo === undefined) {
        return { ok: false, error: `${members.length} customer${members.length === 1 ? ' is' : 's are'} in this beat. Move them first, or switch the beat off instead.` };
      }
      if (members.length > 0) assignCustomers(members.map((c) => c.id), moveTo ?? null);
      void save(beats.filter((b) => b.id !== id));
      return { ok: true };
    },
    [assignCustomers, beats, customersIn, save]
  );

  return {
    beats,
    activeBeats,
    myBeats,
    configured,
    billOnlyCustomers,
    saveBeats: save,
    beatUsage: usage,
    customerBeat,
    customersIn,
    assignCustomers,
    assignCustomersBatch,
    addBeat,
    addBeats,
    renameBeat,
    updateBeat,
    deleteBeat,
  };
}
