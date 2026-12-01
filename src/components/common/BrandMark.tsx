import React, { useState } from 'react';

/**
 * The HydroBoost "H" mark (transparent PNG in /public/logo-mark.png).
 * It sits on a white rounded tile so it reads on both the light app shell and the dark sign-in panel.
 * If the image cannot load (offline first run, blocked file) it falls back to the old lettered tile.
 * `letter` is only used by that fallback.
 */
export const BrandMark: React.FC<{ letter?: string; className?: string }> = ({ letter = 'H', className = 'size-10 text-base' }) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`hh-brandmark rounded-2xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center font-black text-white shadow-md shadow-blue-500/25 select-none shrink-0 ${className}`}
        aria-hidden="true"
      >
        {letter}
      </div>
    );
  }

  return (
    <div
      className={`hh-brandmark rounded-2xl bg-white flex items-center justify-center p-[3px] shadow-md shadow-sky-900/10 ring-1 ring-black/5 select-none shrink-0 ${className}`}
      aria-hidden="true"
    >
      <img
        src={`${import.meta.env.BASE_URL}logo-mark.png`}
        alt=""
        draggable={false}
        className="h-full w-full object-contain pointer-events-none"
        onError={() => setFailed(true)}
      />
    </div>
  );
};
