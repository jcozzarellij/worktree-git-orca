// Where a context submenu goes (pure, tested): beside its item when it fits,
// else below it, always fully inside the frame. The panel's frame is often a
// narrow sidebar, so "flip to the left" alone is not enough.

export type ItemRect = { left: number; right: number; top: number; bottom: number }
export type Size = { width: number; height: number }

/** Gap kept between a menu and the frame's edges. */
export const MENU_MARGIN = 4
/** The submenu's first item lines up with its parent item (menu padding + border). */
const ALIGN = 5

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max))

/** Top-left corner (viewport px) of a submenu of size `sub` opened from `item`. */
export function placeSubmenu(item: ItemRect, sub: Size, view: Size, margin = MENU_MARGIN): { left: number; top: number } {
  const maxLeft = view.width - margin - sub.width
  const maxTop = view.height - margin - sub.height
  if (item.right <= maxLeft) return { left: item.right, top: clamp(item.top - ALIGN, margin, maxTop) }
  if (item.left - sub.width >= margin) return { left: item.left - sub.width, top: clamp(item.top - ALIGN, margin, maxTop) }
  // Neither side fits: over the parent menu, below the item (above it when
  // there is no room below) so the item stays readable.
  const left = Math.max(margin, maxLeft)
  if (item.bottom <= maxTop) return { left, top: item.bottom }
  if (item.top - sub.height >= margin) return { left, top: item.top - sub.height }
  return { left, top: Math.max(margin, maxTop) }
}
