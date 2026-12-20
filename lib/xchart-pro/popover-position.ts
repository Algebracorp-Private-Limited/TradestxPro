// Where a drawing-rail pop-out menu opens (B.02.7). Pure and client-safe.

export type Rect = { left: number; right: number; top: number; bottom: number };
export type MenuPosition = { left: number; top?: number; bottom?: number; maxHeight: number };

const GAP = 4, MARGIN = 8;

/**
 * Fixed-position placement beside a rail button, from the button's on-screen rectangle. The menu opens downward from
 * the button's top in the upper half of the viewport and upward from its bottom in the lower half, and never extends
 * past the viewport (it scrolls instead), so the lower tool groups stay reachable on any screen height.
 */
export function railMenuPosition(r: Rect, viewport: { width: number; height: number }, menuWidth = 288): MenuPosition {
  const left = Math.max(MARGIN, Math.min(r.right + GAP, viewport.width - menuWidth - MARGIN));
  if (r.top + (r.bottom - r.top) / 2 <= viewport.height / 2) {
    const top = Math.max(MARGIN, r.top);
    return { left, top, maxHeight: Math.max(120, viewport.height - top - MARGIN) };
  }
  const bottom = Math.max(MARGIN, viewport.height - r.bottom);
  return { left, bottom, maxHeight: Math.max(120, viewport.height - bottom - MARGIN) };
}

/**
 * Fixed-position placement under a menu-bar or toolbar button: left-aligned with the button (pulled left to stay on
 * screen), below it when there is room and above it otherwise, capped to the viewport (the menu scrolls inside).
 */
export function belowMenuPosition(r: Rect, viewport: { width: number; height: number }, menuWidth = 320): MenuPosition {
  const width = Math.min(menuWidth, viewport.width - 2 * MARGIN);
  const left = Math.max(MARGIN, Math.min(r.left, viewport.width - width - MARGIN));
  const below = viewport.height - r.bottom - GAP - MARGIN, above = r.top - GAP - MARGIN;
  if (below >= 240 || below >= above) return { left, top: r.bottom + GAP, maxHeight: Math.max(120, below) };
  return { left, bottom: viewport.height - r.top + GAP, maxHeight: Math.max(120, above) };
}
