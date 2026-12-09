// Reusable context menu for the isolated frame: nested submenus, disabled
// items, shortcut hints, kept inside the window (flips left/up when it does
// not fit), and keyboard driven (↑ ↓ → ← Enter Esc). Items carry closures;
// the panel builds them from the pure model in src/shared/context-menu.ts.
// Styles live in index.html (.menu, .mi, .msep).

export type MenuItem =
  | {
      label: string
      disabled?: boolean
      shortcut?: string
      detail?: string
      run?: () => void
      submenu?: MenuItem[]
    }
  | 'sep'

const MARGIN = 4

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
  closeMenu()
  onClosed = options.onClose
  root = buildMenu(items)
  document.body.append(root)
  place(root, x, y)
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
    mi.className = 'mi' + (enabled ? '' : ' dis') + (it.submenu ? ' has-sub' : '')
    mi.setAttribute('role', 'menuitem')
    if (!enabled) mi.setAttribute('aria-disabled', 'true')
    const label = document.createElement('span')
    label.className = 'ml'
    label.textContent = it.label
    mi.append(label)
    if (it.detail) mi.append(span('md', it.detail))
    if (it.submenu) mi.append(span('mk', '›'))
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

/** Clamps the menu inside the window. */
function place(menu: HTMLElement, x: number, y: number): void {
  const r = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(MARGIN, Math.min(x, innerWidth - r.width - MARGIN))}px`
  menu.style.top = `${Math.max(MARGIN, Math.min(y, innerHeight - r.height - MARGIN))}px`
}

function subOf(mi: HTMLElement): HTMLElement | null {
  return mi.querySelector<HTMLElement>(':scope > .menu')
}

/** Shows a submenu to the right of its item, or to the left / higher when it does not fit. */
function openSub(mi: HTMLElement): void {
  const sub = subOf(mi)
  if (!sub || mi.classList.contains('open')) return
  mi.classList.add('open')
  sub.style.left = '100%'
  sub.style.right = 'auto'
  sub.style.top = '-5px'
  const r = sub.getBoundingClientRect()
  if (r.right > innerWidth - MARGIN) { sub.style.left = 'auto'; sub.style.right = '100%' }
  const overflow = r.bottom - (innerHeight - MARGIN)
  if (overflow > 0) sub.style.top = `${-5 - overflow}px`
  const after = sub.getBoundingClientRect()
  if (after.top < MARGIN) sub.style.top = `${-5 + (MARGIN - after.top)}px`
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
  setActive(menu, items[(i + step + items.length) % items.length])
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
