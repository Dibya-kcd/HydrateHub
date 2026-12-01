import React from 'react';
import { PackGroupKey, productPackGroup, sizeTheme } from '../../utils/sizeColor';

export const PACK_TEXT_COLOR: Record<PackGroupKey, string> = {
  Can: 'text-blue-700',
  PET: 'text-rose-700',
  Glass: 'text-emerald-700',
  Tetra: 'text-amber-700',
  Other: 'text-slate-600',
};

const PACK_TILE_CLASS: Record<PackGroupKey, string> = {
  Can: 'hh-icon-badge hh-icon-badge--blue border-transparent text-white',
  PET: 'hh-icon-badge hh-icon-badge--rose border-transparent text-white',
  Glass: 'hh-icon-badge hh-icon-badge--green border-transparent text-white',
  Tetra: 'hh-icon-badge hh-icon-badge--amber border-transparent text-white',
  Other: 'hh-icon-badge hh-icon-badge--slate border-transparent text-white',
};

export function packTextColor(pack?: string | null, name?: string | null): string {
  return PACK_TEXT_COLOR[productPackGroup({ pack, name }).key];
}

const PackGlyph: React.FC<{ group: PackGroupKey; widthPx: number; heightPx: number }> = ({
  group,
  widthPx,
  heightPx,
}) => {
  const commonProps = {
    width: widthPx,
    height: heightPx,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  switch (group) {
    case 'Can':
      return (
        <svg {...commonProps}>
          <path d="M8 3h8l1 2.2v13.6L16 21H8l-1-2.2V5.2L8 3z" fill="currentColor" fillOpacity={0.18} />
          <path d="M7 6.5h10" />
          <path d="M7 17.5h10" />
          <path d="M10.5 3l1.5-1.4" />
        </svg>
      );
    case 'PET':
      return (
        <svg {...commonProps}>
          <path d="M9.5 2.5h5v2.3h-5z" fill="currentColor" fillOpacity={0.35} />
          <path
            d="M10 4.8L7.5 8.6V19.5a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2V8.6L14 4.8"
            fill="currentColor"
            fillOpacity={0.18}
          />
          <path d="M7.5 12h9" />
          <path d="M7.5 15.5h9" />
        </svg>
      );
    case 'Glass':
      return (
        <svg {...commonProps}>
          <path d="M10 2.5h4v1.8h-4z" fill="currentColor" fillOpacity={0.35} />
          <path
            d="M10.5 4.3v4.2c0 1.3-2.5 2.4-2.5 4.5v6.8a1.7 1.7 0 0 0 1.7 1.7h4.6a1.7 1.7 0 0 0 1.7-1.7V13c0-2.1-2.5-3.2-2.5-4.5V4.3"
            fill="currentColor"
            fillOpacity={0.18}
          />
          <path d="M8 14.5h8" />
        </svg>
      );
    case 'Tetra':
      return (
        <svg {...commonProps}>
          <path
            d="M7.5 7.5L10 4h6.5l1.5 3.5v12.5a1.5 1.5 0 0 1-1.5 1.5H9a1.5 1.5 0 0 1-1.5-1.5V7.5z"
            fill="currentColor"
            fillOpacity={0.18}
          />
          <path d="M7.5 8.5h10.5" />
          <path d="M13 4V2.2l2.5-.7" />
        </svg>
      );
    default:
      return (
        <svg {...commonProps}>
          <rect x="4" y="6" width="16" height="14" rx="2" fill="currentColor" fillOpacity={0.18} />
          <path d="M4 11h16" />
          <path d="M10 6v14" />
        </svg>
      );
  }
};

export interface PackIconProps {
  pack?: string | null;
  name?: string | null;
  volume?: number | null;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Capacity-aware packaging icon tile.
 * PET bottles, Cans, Glass, and Tetra packs get distinct silhouettes, while different
 * capacities (150ml .. 2L+) render in distinct colours and proportional sizes so
 * items can be differentiated immediately in carts, inventory, and load sheets.
 */
export const PackIcon: React.FC<PackIconProps> = ({
  pack,
  name,
  volume,
  size = 'md',
  className = '',
}) => {
  const info = productPackGroup({ pack, name });
  const sTheme = sizeTheme(volume, name, pack);
  const hasCapacity = Boolean(sTheme.label);

  const slotSize = size === 'sm' ? 34 : 42;
  const tilePx = hasCapacity
    ? size === 'sm'
      ? sTheme.tileSm
      : sTheme.tileMd
    : size === 'sm'
      ? 28
      : 36;
  const glyphPx = hasCapacity
    ? size === 'sm'
      ? sTheme.glyphSm
      : sTheme.glyphMd
    : size === 'sm'
      ? 16
      : 20;

  // Distinct silhouette framing per pack type:
  // - PET / Glass: taller, slender bottle proportion
  // - Can: slightly wider, metallic-rimmed cylinder badge
  // - Tetra: crisp boxy carton corners
  const tileWidth =
    info.key === 'PET' || info.key === 'Glass'
      ? Math.max(18, Math.round(tilePx * 0.86))
      : info.key === 'Can'
        ? Math.min(slotSize, Math.round(tilePx * 1.04))
        : tilePx;
  const tileHeight = tilePx;
  const radius =
    info.key === 'Tetra'
      ? Math.max(4, Math.round(tilePx * 0.16))
      : info.key === 'Can'
        ? Math.max(5, Math.round(tilePx * 0.24))
        : Math.max(7, Math.round(tilePx * 0.34));

  const titleText = sTheme.label ? `${info.heading} · ${sTheme.label}` : info.heading;

  const badgeStyle: React.CSSProperties = hasCapacity
    ? info.key === 'Can'
      ? {
          width: tileWidth,
          height: tileHeight,
          borderRadius: radius,
          background: `linear-gradient(155deg, ${sTheme.hexLight} 0%, ${sTheme.hex} 62%, rgba(15,23,42,0.45) 100%)`,
          boxShadow: `inset 0 1.5px 0 rgba(255,255,255,0.65), inset 0 -2px 0 rgba(15,23,42,0.35), 0 0 0 1.5px rgba(71,85,105,0.45), 0 4px 10px -4px ${sTheme.hex}88`,
        }
      : info.key === 'Glass'
        ? {
            width: tileWidth,
            height: tileHeight,
            borderRadius: radius,
            background: `linear-gradient(135deg, ${sTheme.hexLight}, ${sTheme.hex})`,
            boxShadow: `inset 0 0 0 1.5px rgba(255,255,255,0.45), 0 4px 10px -4px ${sTheme.hex}88`,
          }
        : {
            width: tileWidth,
            height: tileHeight,
            borderRadius: radius,
            background: `linear-gradient(135deg, ${sTheme.hexLight}, ${sTheme.hex})`,
            boxShadow: `0 4px 10px -4px ${sTheme.hex}88`,
          }
    : {
        width: tileWidth,
        height: tileHeight,
        borderRadius: radius,
      };

  return (
    <span
      className={`inline-flex items-end justify-center shrink-0 ${className}`}
      style={{ minWidth: slotSize, height: slotSize }}
      title={titleText}
      aria-hidden="true"
    >
      <span
        className={`inline-flex items-center justify-center border shrink-0 transition-transform ${
          hasCapacity ? 'border-white/25 text-white' : PACK_TILE_CLASS[info.key]
        }`}
        style={badgeStyle}
      >
        <PackGlyph group={info.key} widthPx={glyphPx} heightPx={glyphPx} />
      </span>
    </span>
  );
};
