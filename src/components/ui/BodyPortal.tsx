import React from 'react';
import { createPortal } from 'react-dom';

/**
 * Portals overlays directly into `document.body` so fixed modals, bottom sheets,
 * and full-screen pickers never get trapped or clipped by ancestor `overflow`,
 * `transform`, `sticky`, or iOS Safari scroll stacking contexts.
 */
export const BodyPortal: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (typeof document === 'undefined') return null;
  return <>{createPortal(children, document.body)}</>;
};

export default BodyPortal;
