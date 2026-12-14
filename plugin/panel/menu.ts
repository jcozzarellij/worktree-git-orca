// Reusable context menu for the isolated frame: nested submenus, disabled
// items, shortcut hints, kept inside the window (a submenu goes beside its
// item, or below it in a narrow panel: see src/shared/menu-placement.ts), and
// keyboard driven (↑ ↓ → ← Enter Esc). Items carry closures;
// the panel builds them from the pure model in src/shared/context-menu.ts.
// Looks like Orca's menus: an icon column, shortcuts on the right, destructive
// items in red, and a short entry animation. Styles live in index.html
// (.menu, .mi, .msep).
import { MENU_MARGIN as MARGIN, placeSubmenu } from '../src/shared/menu-placement.ts'
import { iconMarkup, type IconName } from './icons.ts'
import { hideTooltip } from './tooltip.ts'

export type MenuItem =
  | {
      label: string
      disabled?: boolean
      shortcut?: string
      detail?: string
      icon?: IconName
      /** Destructive: drawn in the destructive colour. */
      danger?: boolean
      /** A toggle that is on: a check mark takes the icon's place. */
      checked?: boolean
      run?: () => void
      submenu?: MenuItem[]
    }
  | 'sep'

let root: HTMLDivElement | null = null
let onClosed: (() => void) | undefined

export function isMenuOpen(): boolean {
  return root !== null
}

export function closeMenu(): void {
  if (!root) return
  root.remove()
  root = null
  const done = onClosed
  onClosed = undefined
  done?.()
}

/** Opens the menu with its top-left corner at (x, y), moved to fit the window. */
export function openMenu(x: number, y: number, items: MenuItem[], options: { onClose?: () => void } = {}): void {
  show(items, options, (menu) => place(menu, x, y))
}

/**
 * Opens the menu by a control (a split button's arrow): below it when it fits,
 * else above, its right edge on the control's right edge.
 */
export function openMenuAt(anchor: DOMRect, items: MenuItem[], options: { onClose?: () => void } = {}): void {
  show(items, options, (menu) => {
    const r = sizeOf(menu)
    const below = anchor.bottom + 4 + r.height <= innerHeight - MARGIN
    menu.style.transformOrigin = below ? 'top right' : 'bottom right'
    place(menu, anchor.right - r.width, below ? anchor.bottom + 4 : anchor.top - 4 - r.height)
  })
}

function show(items: MenuItem[], options: { onClose?: () => void }, position: (menu: HTMLElement) => void): void {
  closeMenu()
  hideTooltip()
  onClosed = options.onClose
  root = buildMenu(items)
  document.body.append(root)
  position(root)
  root.focus()
}

function buildMenu(items: MenuItem[]): HTMLDivElement {
  const menu = document.createElement('div')
  menu.className = 'menu'
  menu.tabIndex = -1
  menu.setAttribute('role', 'menu')
  for (const it of items) {
    if (it === 'sep') {
      const sep = document.createElement('div')
      sep.className = 'msep'
      sep.setAttribute('role', 'separator')
      menu.append(sep)
      continue
    }
    const enabled = !it.disabled && (it.run !== undefined || (it.submenu?.length ?? 0) > 0)
    const mi = document.createElement('div')
    mi.className = 'mi' + (enabled ? '' : ' dis') + (it.submenu ? ' has-sub' : '') + (it.danger ? ' danger' : '')
    mi.setAttribute('role', it.checked === undefined ? 'menuitem' : 'menuitemcheckbox')
    if (it.checked !== undefined) mi.setAttribute('aria-checked', String(it.checked))
    if (!enabled) mi.setAttribute('aria-disabled', 'true')
    const ico = span('mico', '')
    const glyph: IconName | undefined = it.checked ? 'check' : it.checked === false ? undefined : it.icon
    if (glyph) ico.innerHTML = iconMarkup(glyph, 14) // static markup
    mi.append(ico)
    const label = document.createElement('span')
    label.className = 'ml'
    label.textContent = it.label
    mi.append(label)
    if (it.detail) mi.append(span('md', it.detail))
    if (it.submenu) { const k = span('mk', ''); k.innerHTML = iconMarkup('chevron-right', 13); mi.append(k) }
    else if (it.shortcut) mi.append(span('mk', it.shortcut))

    if (enabled && it.submenu) {
      const sub = buildMenu(it.submenu)
      sub.classList.add('sub')
      mi.append(sub)
      mi.addEventListener('mouseenter', () => openSub(mi))
      mi.addEventListener('click', (e) => { if (e.target === mi || label.contains(e.target as Node)) openSub(mi) })
    } else if (enabled && it.run) {
      const run = it.run
      mi.addEventListener('click', (e) => {
        e.stopPropagation()
        closeMenu()
        run()
      })
    }
    mi.addEventListener('mouseenter', () => {
      setActive(menu, mi)
      // Leaving a submenu parent for a sibling closes the sibling's submenu.
      for (const other of Array.from(menu.querySelectorAll<HTMLElement>(':scope > .mi.open'))) if (other !== mi) closeSub(other)
    })
    menu.append(mi)
  }
  return menu
}

function span(cls: string, text: string): HTMLSpanElement {
  const s = document.createElement('span')
  s.className = cls
  s.textContent = text
  return s
}

/**
 * A menu's laid-out size. Not getBoundingClientRect: while the entry animation
 * scales the menu down, that reports it smaller than it ends up, and the menu
 * would be placed partly outside the frame.
 */
function sizeOf(menu: HTMLElement): { width: number; height: number } {
  return { width: menu.offsetWidth, height: menu.offsetHeight }
}

/** Clamps the menu inside the window. */
function place(menu: HTMLElement, x: number, y: number): void {
  const r = sizeOf(menu)
  menu.style.left = `${Math.max(MARGIN, Math.min(x, innerWidth - r.width - MARGIN))}px`
  menu.style.top = `${Math.max(MARGIN, Math.min(y, innerHeight - r.height - MARGIN))}px`
}

function subOf(mi: HTMLElement): HTMLElement | null {
  return mi.querySelector<HTMLElement>(':scope > .menu')
}

/** Shows a submenu fully inside the window: beside its item, or below it when neither side fits. */
function openSub(mi: HTMLElement): void {
  const sub = subOf(mi)
  if (!sub || mi.classList.contains('open')) return
  mi.classList.add('open')
  const size = sizeOf(sub)
  const pos = placeSubmenu(mi.getBoundingClientRect(), size, { width: innerWidth, height: innerHeight })
  sub.style.left = `${pos.left}px`
  sub.style.top = `${pos.top}px`
}

function closeSub(mi: HTMLElement): void {
  mi.classList.remove('open')
  const sub = subOf(mi)
  if (sub) for (const open of Array.from(sub.querySelectorAll<HTMLElement>('.mi.open'))) open.classList.remove('open')
}

function setActive(menu: HTMLElement, mi: HTMLElement | null): void {
  for (const a of Array.from(menu.querySelectorAll<HTMLElement>(':scope > .mi.hot'))) a.classList.remove('hot')
  mi?.classList.add('hot')
}

/** Deepest open menu: where the keyboard acts. */
function currentMenu(): HTMLElement | null {
  let menu: HTMLElement | null = root
  while (menu) {
    const open = menu.querySelector<HTMLElement>(':scope > .mi.open')
    const sub = open ? subOf(open) : null
    if (!sub) return menu
    menu = sub
  }
  return null
}

function move(menu: HTMLElement, step: 1 | -1): void {
  const items = Array.from(menu.querySelectorAll<HTMLElement>(':scope > .mi:not(.dis)'))
  if (!items.length) return
  const hot = menu.querySelector<HTMLElement>(':scope > .mi.hot')
  const i = hot ? items.indexOf(hot) : step === 1 ? -1 : 0
  const next = items[(i + step + items.length) % items.length]
  setActive(menu, next)
  next.scrollIntoView({ block: 'nearest' })
}

document.addEventListener('keydown', (e) => {
  if (!root) return
  const menu = currentMenu()!
  const hot = menu.querySelector<HTMLElement>(':scope > .mi.hot')
  let handled = true
  if (e.key === 'Escape') closeMenu()
  else if (e.key === 'ArrowDown') move(menu, 1)
  else if (e.key === 'ArrowUp') move(menu, -1)
  else if (e.key === 'ArrowRight' && hot && subOf(hot)) { openSub(hot); move(subOf(hot)!, 1) }
  else if (e.key === 'ArrowLeft' && menu !== root) closeSub(menu.parentElement!)
  else if ((e.key === 'Enter' || e.key === ' ') && hot) {
    if (subOf(hot)) { openSub(hot); move(subOf(hot)!, 1) } else hot.click()
  } else handled = false
  if (handled) { e.preventDefault(); e.stopPropagation() }
}, true)

document.addEventListener('mousedown', (e) => {
  if (root && !root.contains(e.target as Node)) closeMenu()
}, true)
window.addEventListener('blur', closeMenu)
window.addEventListener('resize', closeMenu)
