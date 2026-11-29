/** Where a floating menu goes next to the caret, in viewport (fixed) coordinates. */
export interface MenuPlacement {
  left: number;
  top: number;
  maxHeight: number;
  /** True when the menu was flipped above the caret for lack of room below. */
  above: boolean;
}

export interface MenuPlacementInput {
  /** Caret box from `EditorView.coordsAtPos`, in viewport coordinates. */
  caret: { top: number; bottom: number; left: number };
  /** The visible area: `visualViewport` when available, the window otherwise. */
  viewport: { top: number; left: number; width: number; height: number };
  menu: { width: number; height: number };
  /** Separation from the caret. */
  gap?: number;
  /** Distance kept from the viewport edges. */
  padding?: number;
  /** The menu is never shorter than this, even in a very short viewport (it then scrolls). */
  minHeight?: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * Places the slash menu below the caret and flips it above when there is not enough room, clamping it horizontally.
 * Pure so the geometry can be tested without a layout engine; the caller measures the menu and the caret.
 */
export function placeMenu({
  caret,
  viewport,
  menu,
  gap = 6,
  padding = 8,
  minHeight = 44,
}: MenuPlacementInput): MenuPlacement {
  const below = Math.max(0, viewport.top + viewport.height - caret.bottom - gap - padding);
  const above = Math.max(0, caret.top - gap - viewport.top - padding);
  const flipped = menu.height > below && above > below;
  const available = flipped ? above : below;
  const height = Math.min(menu.height, available);
  const top = flipped ? Math.max(viewport.top + padding, caret.top - gap - height) : caret.bottom + gap;
  const width = Math.min(menu.width, Math.max(0, viewport.width - padding * 2));
  const left = clamp(caret.left, viewport.left + padding, viewport.left + viewport.width - padding - width);
  return { left, top, maxHeight: Math.max(minHeight, available), above: flipped };
}
