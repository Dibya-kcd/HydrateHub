import type { CustomerAdjustment, CustomerAdjustmentCategory } from "../types";

export const CUSTOMER_ADJUSTMENTS_COLLECTION = "customer_adjustments";
const CACHE_KEY = "mrwater_cache_customer_adjustments";
const DELETED_KEY = "mrwater_deleted_customer_adjustments";

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Signed balance impact of a customer ledger adjustment:
 * - 'debit'  (e.g. Transportation / extra charge) => +amount (increases Due, reduces Advance)
 * - 'credit' (e.g. Discount / rebate / waiver)    => -amount (reduces Due, increases Advance)
 */
export function signedAdjustmentAmount(
  adj: Pick<CustomerAdjustment, "direction" | "amount">,
): number {
  const mag = Math.abs(round2(Number(adj.amount) || 0));
  if (mag === 0) return 0;
  return adj.direction === "debit" ? mag : -mag;
}

export function sumCustomerAdjustments(
  list: Pick<CustomerAdjustment, "direction" | "amount">[],
): number {
  let total = 0;
  for (const adj of list || []) {
    total += signedAdjustmentAmount(adj);
  }
  return round2(total);
}

export function adjustmentCategoryLabel(category: CustomerAdjustmentCategory): string {
  switch (category) {
    case "transportation":
      return "Transportation";
    case "discount":
      return "Discount";
    case "rounding":
      return "Rounding";
    default:
      return "Adjustment";
  }
}

export function readAdjustmentTombstones(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

export function addAdjustmentTombstones(ids: string[]): void {
  if (!ids.length) return;
  try {
    const cur = readAdjustmentTombstones();
    for (const id of ids) {
      const s = String(id || "").trim();
      if (s) cur.add(s);
    }
    localStorage.setItem(DELETED_KEY, JSON.stringify(Array.from(cur).slice(-5000)));
  } catch {
    /* ignore storage errors */
  }
}

export function loadCachedCustomerAdjustments(): CustomerAdjustment[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    const dead = readAdjustmentTombstones();
    return arr.filter((r) => r && r.id && !dead.has(String(r.id)));
  } catch {
    return [];
  }
}

export function saveCachedCustomerAdjustments(list: CustomerAdjustment[]): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(list));
  } catch {
    /* ignore quota errors */
  }
}

/**
 * Pure newest-edit-wins merge across cloud + local lists, respecting deleted tombstones.
 */
export function mergeCustomerAdjustments(
  deadIds: Set<string>,
  ...lists: CustomerAdjustment[][]
): CustomerAdjustment[] {
  const byId = new Map<string, CustomerAdjustment>();
  const stampOf = (r: CustomerAdjustment): number => {
    const raw = r.updatedAt || r.createdAt || "";
    const t = raw ? Date.parse(raw) : 0;
    return Number.isFinite(t) ? t : 0;
  };
  for (const list of lists) {
    for (const item of list || []) {
      if (!item || !item.id) continue;
      const id = String(item.id);
      if (deadIds.has(id)) continue;
      const prev = byId.get(id);
      if (!prev || stampOf(item) > stampOf(prev)) {
        byId.set(id, {
          ...item,
          id,
          amount: Math.abs(round2(Number(item.amount) || 0)),
          direction: item.direction === "debit" ? "debit" : "credit",
        });
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    return stampOf(b) - stampOf(a);
  });
}
