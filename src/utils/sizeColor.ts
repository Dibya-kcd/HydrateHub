import { volumeFromName, detectPack } from './billing';

/**
 * Distinct colour per (pack type × capacity) combination so e.g. 150ml Can vs 150ml PET,
 * or 150ml vs 250ml vs 500ml vs 1L, are all unmistakably told apart at a glance in carts,
 * catalogs, inventory, and load sheets.
 * Class names are written out in full so Tailwind v4 can see every utility class.
 */
export interface SizeTheme {
  /** e.g. "500ml" or "1L" ('' when the size is unknown) */
  label: string;
  /** solid colour, used for the left stripe and icon gradient base */
  hex: string;
  /** lighter tint for icon badge gradient */
  hexLight: string;
  /** chip classes (background + text + border) */
  chip: string;
  /** proportional tile & glyph pixel sizes by capacity so 150ml..2L+ scale visibly */
  tileMd: number;
  glyphMd: number;
  tileSm: number;
  glyphSm: number;
}

export type PackGroupKey = 'PET' | 'Can' | 'Glass' | 'Tetra' | 'Other';

export interface PackGroupInfo {
  key: PackGroupKey;
  label: string;
  heading: string;
  order: number;
}

interface SizeDimensionBucket {
  max: number;
  tileMd: number;
  glyphMd: number;
  tileSm: number;
  glyphSm: number;
}

interface ColorEntry {
  hex: string;
  hexLight: string;
  chip: string;
}

const SIZE_DIMENSIONS: SizeDimensionBucket[] = [
  { max: 170, tileMd: 22, glyphMd: 12, tileSm: 18, glyphSm: 10 }, // 150ml
  { max: 220, tileMd: 24, glyphMd: 14, tileSm: 20, glyphSm: 11 }, // 180-200ml
  { max: 280, tileMd: 26, glyphMd: 15, tileSm: 22, glyphSm: 12 }, // 250ml
  { max: 350, tileMd: 28, glyphMd: 16, tileSm: 23, glyphSm: 13 }, // 300-330ml
  { max: 450, tileMd: 30, glyphMd: 17, tileSm: 24, glyphSm: 14 }, // 400ml
  { max: 550, tileMd: 32, glyphMd: 19, tileSm: 26, glyphSm: 15 }, // 500ml
  { max: 650, tileMd: 34, glyphMd: 20, tileSm: 27, glyphSm: 16 }, // 600ml
  { max: 850, tileMd: 36, glyphMd: 21, tileSm: 28, glyphSm: 17 }, // 750ml
  { max: 1100, tileMd: 38, glyphMd: 23, tileSm: 30, glyphSm: 18 }, // 1L
  { max: 1700, tileMd: 39, glyphMd: 24, tileSm: 31, glyphSm: 19 }, // 1.25-1.5L
  { max: 2100, tileMd: 41, glyphMd: 25, tileSm: 33, glyphSm: 20 }, // 2L
  { max: Infinity, tileMd: 42, glyphMd: 26, tileSm: 34, glyphSm: 21 }, // 2.25L+
];

/**
 * 12 unique colours per PackGroupKey (60 distinct combinations total).
 * Within any single capacity (same index across packs), hues sit far apart on the colour wheel
 * so 150ml PET (Ruby Rose) vs 150ml Can (Cerulean Sky) vs 150ml Glass (Forest Pine)
 * vs 150ml Tetra (Marigold Amber) never look similar.
 */
const PACK_COLOR_MATRICES: Record<PackGroupKey, ColorEntry[]> = {
  PET: [
    { hex: '#e11d48', hexLight: '#fb7185', chip: 'bg-rose-100 text-rose-900 border-rose-400' }, // 150ml PET
    { hex: '#ea580c', hexLight: '#fb923c', chip: 'bg-orange-100 text-orange-900 border-orange-400' }, // 180-200ml PET
    { hex: '#ca8a04', hexLight: '#facc15', chip: 'bg-yellow-100 text-yellow-900 border-yellow-500' }, // 250ml PET
    { hex: '#65a30d', hexLight: '#a3e635', chip: 'bg-lime-100 text-lime-900 border-lime-500' }, // 300-330ml PET
    { hex: '#16a34a', hexLight: '#4ade80', chip: 'bg-green-100 text-green-900 border-green-500' }, // 400ml PET
    { hex: '#0d9488', hexLight: '#2dd4bf', chip: 'bg-teal-100 text-teal-900 border-teal-500' }, // 500ml PET
    { hex: '#0891b2', hexLight: '#22d3ee', chip: 'bg-cyan-100 text-cyan-900 border-cyan-500' }, // 600ml PET
    { hex: '#2563eb', hexLight: '#60a5fa', chip: 'bg-blue-100 text-blue-900 border-blue-500' }, // 750ml PET
    { hex: '#4f46e5', hexLight: '#818cf8', chip: 'bg-indigo-100 text-indigo-900 border-indigo-500' }, // 1L PET
    { hex: '#7c3aed', hexLight: '#a78bfa', chip: 'bg-violet-100 text-violet-900 border-violet-500' }, // 1.25-1.5L PET
    { hex: '#c026d3', hexLight: '#e879f9', chip: 'bg-fuchsia-100 text-fuchsia-900 border-fuchsia-500' }, // 2L PET
    { hex: '#db2777', hexLight: '#f472b6', chip: 'bg-pink-100 text-pink-900 border-pink-500' }, // 2.25L+ PET
  ],
  Can: [
    { hex: '#0284c7', hexLight: '#38bdf8', chip: 'bg-sky-100 text-sky-900 border-sky-400' }, // 150ml Can
    { hex: '#6d28d9', hexLight: '#a78bfa', chip: 'bg-purple-100 text-purple-900 border-purple-400' }, // 180-200ml Can
    { hex: '#047857', hexLight: '#34d399', chip: 'bg-emerald-100 text-emerald-900 border-emerald-400' }, // 250ml Can
    { hex: '#1d4ed8', hexLight: '#60a5fa', chip: 'bg-blue-100 text-blue-900 border-blue-400' }, // 300-330ml Can
    { hex: '#a21caf', hexLight: '#e879f9', chip: 'bg-fuchsia-100 text-fuchsia-900 border-fuchsia-400' }, // 400ml Can
    { hex: '#b91c1c', hexLight: '#f87171', chip: 'bg-red-100 text-red-900 border-red-400' }, // 500ml Can
    { hex: '#334155', hexLight: '#94a3b8', chip: 'bg-slate-200 text-slate-900 border-slate-400' }, // 600ml Can
    { hex: '#b45309', hexLight: '#fbbf24', chip: 'bg-amber-100 text-amber-900 border-amber-400' }, // 750ml Can
    { hex: '#0e7490', hexLight: '#22d3ee', chip: 'bg-cyan-100 text-cyan-900 border-cyan-400' }, // 1L Can
    { hex: '#9f1239', hexLight: '#fb7185', chip: 'bg-rose-100 text-rose-900 border-rose-400' }, // 1.25-1.5L Can
    { hex: '#059669', hexLight: '#6ee7b7', chip: 'bg-emerald-100 text-emerald-950 border-emerald-500' }, // 2L Can
    { hex: '#1e293b', hexLight: '#64748b', chip: 'bg-slate-200 text-slate-950 border-slate-500' }, // 2.25L+ Can
  ],
  Glass: [
    { hex: '#15803d', hexLight: '#4ade80', chip: 'bg-green-100 text-green-900 border-green-500' }, // 150ml Glass
    { hex: '#0f766e', hexLight: '#2dd4bf', chip: 'bg-teal-100 text-teal-900 border-teal-500' }, // 180-200ml Glass
    { hex: '#3730a3', hexLight: '#818cf8', chip: 'bg-indigo-100 text-indigo-900 border-indigo-500' }, // 250ml Glass
    { hex: '#9333ea', hexLight: '#c084fc', chip: 'bg-purple-100 text-purple-900 border-purple-500' }, // 300-330ml Glass
    { hex: '#92400e', hexLight: '#f59e0b', chip: 'bg-amber-100 text-amber-900 border-amber-500' }, // 400ml Glass
    { hex: '#854d0e', hexLight: '#eab308', chip: 'bg-yellow-100 text-yellow-900 border-yellow-500' }, // 500ml Glass
    { hex: '#be185d', hexLight: '#f472b6', chip: 'bg-pink-100 text-pink-900 border-pink-500' }, // 600ml Glass
    { hex: '#3f6212', hexLight: '#a3e635', chip: 'bg-lime-100 text-lime-900 border-lime-500' }, // 750ml Glass
    { hex: '#881337', hexLight: '#fda4af', chip: 'bg-rose-100 text-rose-950 border-rose-500' }, // 1L Glass
    { hex: '#1e40af', hexLight: '#93c5fd', chip: 'bg-blue-100 text-blue-950 border-blue-500' }, // 1.25-1.5L Glass
    { hex: '#78350f', hexLight: '#fdba74', chip: 'bg-orange-100 text-orange-950 border-orange-500' }, // 2L Glass
    { hex: '#115e59', hexLight: '#5eead4', chip: 'bg-teal-100 text-teal-950 border-teal-500' }, // 2.25L+ Glass
  ],
  Tetra: [
    { hex: '#d97706', hexLight: '#fbbf24', chip: 'bg-amber-100 text-amber-900 border-amber-400' }, // 150ml Tetra
    { hex: '#f43f5e', hexLight: '#fda4af', chip: 'bg-rose-100 text-rose-900 border-rose-400' }, // 180-200ml Tetra
    { hex: '#dc2626', hexLight: '#fca5a5', chip: 'bg-red-100 text-red-900 border-red-400' }, // 250ml Tetra
    { hex: '#c2410c', hexLight: '#fdba74', chip: 'bg-orange-100 text-orange-900 border-orange-400' }, // 300-330ml Tetra
    { hex: '#0369a1', hexLight: '#7dd3fc', chip: 'bg-sky-100 text-sky-900 border-sky-400' }, // 400ml Tetra
    { hex: '#4338ca', hexLight: '#a5b4fc', chip: 'bg-indigo-100 text-indigo-900 border-indigo-400' }, // 500ml Tetra
    { hex: '#166534', hexLight: '#86efac', chip: 'bg-green-100 text-green-950 border-green-500' }, // 600ml Tetra
    { hex: '#7e22ce', hexLight: '#d8b4fe', chip: 'bg-purple-100 text-purple-950 border-purple-500' }, // 750ml Tetra
    { hex: '#155e75', hexLight: '#67e8f9', chip: 'bg-cyan-100 text-cyan-950 border-cyan-500' }, // 1L Tetra
    { hex: '#a16207', hexLight: '#fde047', chip: 'bg-yellow-100 text-yellow-950 border-yellow-500' }, // 1.25-1.5L Tetra
    { hex: '#1e3a8a', hexLight: '#93c5fd', chip: 'bg-blue-100 text-blue-950 border-blue-500' }, // 2L Tetra
    { hex: '#991b1b', hexLight: '#fca5a5', chip: 'bg-red-100 text-red-950 border-red-500' }, // 2.25L+ Tetra
  ],
  Other: [
    { hex: '#475569', hexLight: '#cbd5e1', chip: 'bg-slate-100 text-slate-900 border-slate-400' }, // 150ml Other
    { hex: '#57534e', hexLight: '#a8a29e', chip: 'bg-stone-100 text-stone-900 border-stone-400' }, // 180-200ml Other
    { hex: '#4d7c0f', hexLight: '#bef264', chip: 'bg-lime-100 text-lime-950 border-lime-500' }, // 250ml Other
    { hex: '#9a3412', hexLight: '#fdba74', chip: 'bg-orange-100 text-orange-950 border-orange-500' }, // 300-330ml Other
    { hex: '#6b21a8', hexLight: '#d8b4fe', chip: 'bg-purple-100 text-purple-950 border-purple-500' }, // 400ml Other
    { hex: '#3f3f46', hexLight: '#a1a1aa', chip: 'bg-zinc-100 text-zinc-900 border-zinc-400' }, // 500ml Other
    { hex: '#065f46', hexLight: '#6ee7b7', chip: 'bg-emerald-100 text-emerald-950 border-emerald-500' }, // 600ml Other
    { hex: '#86198f', hexLight: '#f0abfc', chip: 'bg-fuchsia-100 text-fuchsia-950 border-fuchsia-500' }, // 750ml Other
    { hex: '#52525b', hexLight: '#d4d4d8', chip: 'bg-zinc-100 text-zinc-950 border-zinc-500' }, // 1L Other
    { hex: '#0c4a6e', hexLight: '#7dd3fc', chip: 'bg-sky-100 text-sky-950 border-sky-500' }, // 1.25-1.5L Other
    { hex: '#312e81', hexLight: '#a5b4fc', chip: 'bg-indigo-100 text-indigo-950 border-indigo-500' }, // 2L Other
    { hex: '#701a75', hexLight: '#f0abfc', chip: 'bg-fuchsia-100 text-fuchsia-950 border-fuchsia-500' }, // 2.25L+ Other
  ],
};

const UNKNOWN: Omit<SizeTheme, 'label'> = {
  hex: '#94a3b8',
  hexLight: '#cbd5e1',
  chip: 'bg-slate-100 text-slate-700 border-slate-300',
  tileMd: 34,
  glyphMd: 20,
  tileSm: 28,
  glyphSm: 16,
};

/** Left stripe in the (pack × capacity) colour. Spread into a row's `style` so every list uses the same stripe. */
export function sizeStripe(volume?: number | null, name?: string | null, pack?: string | null): {
  borderLeftWidth: number;
  borderLeftStyle: 'solid';
  borderLeftColor: string;
} {
  return { borderLeftWidth: 6, borderLeftStyle: 'solid', borderLeftColor: sizeTheme(volume, name, pack).hex };
}

export function sizeTheme(volume?: number | null, name?: string | null, pack?: string | null): SizeTheme {
  const vol = (Number(volume) > 0 ? Number(volume) : name ? volumeFromName(name) : null) || 0;
  if (vol <= 0) return { label: '', ...UNKNOWN };
  const bucketIdx = SIZE_DIMENSIONS.findIndex((x) => vol <= x.max);
  const idx = bucketIdx >= 0 ? bucketIdx : SIZE_DIMENSIONS.length - 1;
  const dim = SIZE_DIMENSIONS[idx];
  const group = productPackGroup({ pack, name }).key;
  const color = PACK_COLOR_MATRICES[group][idx];
  const label = vol >= 1000 && vol % 1000 === 0 ? `${vol / 1000}L` : vol >= 1000 ? `${+(vol / 1000).toFixed(2)}L` : `${vol}ml`;
  return {
    label,
    hex: color.hex,
    hexLight: color.hexLight,
    chip: color.chip,
    tileMd: dim.tileMd,
    glyphMd: dim.glyphMd,
    tileSm: dim.tileSm,
    glyphSm: dim.glyphSm,
  };
}

/**
 * Pack type colour (solid, white text) so Can / PET / Glass / Tetra differ at a glance.
 * Solid fill on purpose: size chips are pale, pack chips are bold, so the two never look alike.
 */
export interface PackTheme {
  label: string;
  chip: string;
}

export function packTheme(pack?: string | null, name?: string | null): PackTheme {
  const raw = pack && pack.trim() && pack !== 'pcs' ? pack.trim() : name ? detectPack(name) : '';
  const k = raw.toLowerCase();
  if (!k) return { label: '', chip: '' };
  if (k.includes('can') || k.includes('tin')) return { label: 'Can', chip: 'bg-blue-600 text-white border-blue-800 shadow-2xs font-black' };
  if (k.includes('pet') || k.includes('plastic') || k.includes('bottle'))
    return { label: 'PET', chip: 'bg-red-600 text-white border-red-800 shadow-2xs font-black' };
  if (k.includes('glass') || k.includes('rgb')) return { label: raw, chip: 'bg-emerald-700 text-white border-emerald-900 shadow-2xs font-black' };
  if (k.includes('tetra') || k.includes('pouch') || k.includes('brick'))
    return { label: raw, chip: 'bg-amber-600 text-white border-amber-800 shadow-2xs font-black' };
  return { label: raw, chip: 'bg-slate-600 text-white border-slate-800 shadow-2xs font-black' };
}

const PACK_GROUPS: Record<PackGroupKey, PackGroupInfo> = {
  PET: { key: 'PET', label: 'PET', heading: 'PET Bottles', order: 0 },
  Can: { key: 'Can', label: 'Can', heading: 'Cans', order: 1 },
  Glass: { key: 'Glass', label: 'Glass', heading: 'Glass Bottles', order: 2 },
  Tetra: { key: 'Tetra', label: 'Tetra', heading: 'Tetra / Pouches', order: 3 },
  Other: { key: 'Other', label: 'Other', heading: 'Other Packs', order: 4 },
};

/**
 * Classifies a beverage into a canonical pack group (PET -> Can -> Glass -> Tetra -> Other)
 * so product pickers and load sheets stay grouped by container type instead of mixing haphazardly.
 */
export function productPackGroup(product?: { pack?: string | null; name?: string | null } | null): PackGroupInfo {
  const raw =
    product?.pack && product.pack.trim() && product.pack.trim().toLowerCase() !== 'pcs'
      ? product.pack.trim()
      : product?.name
        ? detectPack(product.name)
        : '';
  const k = raw.toLowerCase();
  if (k.includes('can') || k.includes('tin')) return PACK_GROUPS.Can;
  if (k.includes('glass') || k.includes('rgb') || k.includes('returnable')) return PACK_GROUPS.Glass;
  if (k.includes('tetra') || k.includes('pouch') || k.includes('brick')) return PACK_GROUPS.Tetra;
  if (k.includes('pet') || k.includes('plastic') || k.includes('bottle') || k.includes('btl')) return PACK_GROUPS.PET;
  return PACK_GROUPS.Other;
}

/** Volume in ml for deterministic ascending size sorting (150ml -> 185ml -> 250ml -> 500ml -> 1L -> 2L). */
export function productSequenceVolume(product?: { volume?: number | null; name?: string | null } | null): number {
  const explicit = Number(product?.volume);
  if (explicit > 0) return explicit;
  const inferred = product?.name ? volumeFromName(product.name) : null;
  return inferred && inferred > 0 ? inferred : 999999;
}

/**
 * Sorts products in easy-to-scan sequence:
 *   1. Pack type (PET Bottles, then Cans, then Glass, then Tetra, then Other)
 *   2. Volume ascending (150ml, 185ml, 250ml, 500ml, 1L, 2L...)
 *   3. Product name alphabetically
 */
export function compareProductsInSequence(
  a?: { pack?: string | null; volume?: number | null; name?: string | null } | null,
  b?: { pack?: string | null; volume?: number | null; name?: string | null } | null,
): number {
  const ga = productPackGroup(a);
  const gb = productPackGroup(b);
  if (ga.order !== gb.order) return ga.order - gb.order;

  const va = productSequenceVolume(a);
  const vb = productSequenceVolume(b);
  if (va !== vb) return va - vb;

  return (a?.name || '').localeCompare(b?.name || '');
}
