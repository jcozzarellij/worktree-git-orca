// Right-click menu and PyCharm shortcuts of the tree. Both come from the same
// pure model (src/shared/context-menu.ts): the menu shows its entries, and a
// key (F2, F4, Supr, Ctrl+D, Ctrl+Alt+Z, Alt+Mayús+A, Alt+Mayús+M) runs what
// the entry showing that shortcut would run, so keys and menu never disagree.
import { actionForShortcut, shortcutOf, type ChangesAction, type MenuEntry, type Selection } from '../src/shared/context-menu.ts'
import { isDialogOpen } from './dialog.ts'
import { isMenuOpen, openMenu, type MenuItem } from './menu.ts'

export type ShortcutDeps = {
  list: HTMLElement
  /** Right-click on a row that is not selected makes it the selection (PyCharm). */
  selectRowAt: (target: HTMLElement) => void
  /** The current selection and its menu entries; null with no status yet. */
  menu: () => { sel: Selection; entries: MenuEntry<ChangesAction>[] } | null
  runAction: (action: ChangesAction) => void
  diff: { isOpen: () => boolean; close: () => void }
  toast: (text: string) => void
}

const EDITABLE = 'textarea, input, select, [contenteditable="true"]'
const MOVE_SHORTCUT = 'Alt+Mayús+M'

export function wireShortcuts(deps: ShortcutDeps): void {
  /** Model entries → menu items with closures. */
  function toItems(entries: MenuEntry<ChangesAction>[]): MenuItem[] {
    return entries.map((e) => e === 'sep' ? e : {
      label: e.label,
      disabled: !e.enabled,
      shortcut: e.shortcut,
      detail: e.detail,
      // An entry with a submenu opens it on click; its action is for the shortcut.
      run: e.action && !e.submenu ? () => deps.runAction(e.action!) : undefined,
      submenu: e.submenu ? toItems(e.submenu) : undefined
    })
  }

  document.addEventListener('contextmenu', (e) => {
    const target = e.target as HTMLElement
    // Leave editable fields to Orca's own Cut/Copy/Paste menu.
    if (target.closest('textarea, input, [contenteditable="true"]')) return
    e.preventDefault()
    if (isDialogOpen() || deps.diff.isOpen()) return
    deps.selectRowAt(target)
    deps.list.focus()
    const items = toItems(deps.menu()?.entries ?? [])
    if (!items.length) return
    openMenu(e.clientX, e.clientY, items, { onClose: () => deps.list.focus() })
  })

  document.addEventListener('keydown', (e) => {
    // The diff view handles its own keys; Esc here covers focus lost to the page.
    if (deps.diff.isOpen()) {
      if (e.key === 'Escape' && !isDialogOpen()) { e.preventDefault(); deps.diff.close() }
      return
    }
    if (isMenuOpen() || isDialogOpen()) return
    if ((e.target as HTMLElement).closest(EDITABLE)) return
    const shortcut = shortcutOf(e)
    const menu = shortcut ? deps.menu() : null
    if (!shortcut || !menu) return
    e.preventDefault()
    const action = actionForShortcut(menu.entries, shortcut)
    if (action) deps.runAction(action)
    else if (shortcut === MOVE_SHORTCUT && menu.sel.unversioned.length) {
      deps.toast('Los archivos sin versionar no se pueden mover a una changelist; añádelos antes a git.')
    }
  })
}
