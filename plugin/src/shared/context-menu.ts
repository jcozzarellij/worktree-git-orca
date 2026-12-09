// What the right-click menu offers for a selection of tree rows. Pure: it
// returns entries with an `action` value; the panel renders them (panel/menu.ts)
// and runs the action. Later tickets add their actions (commit, rollback,
// diff, delete, add to VCS...) here, next to the changelist ones.
import type { Changelist, FileEntry } from './protocol.ts'
import type { Row, TreeInput } from './tree.ts'

/** A menu line: enabled or not, with an action and/or a submenu. */
export type MenuEntry<A> =
  | {
      label: string
      enabled: boolean
      /** Keyboard shortcut shown on the right (PyCharm's). */
      shortcut?: string
      /** Muted note on the right, e.g. "activa". */
      detail?: string
      /** Icon on the left (the panel draws it, see panel/icons.ts). */
      icon?: MenuIcon
      /** Destructive action: drawn in the destructive colour. */
      danger?: boolean
      action?: A
      submenu?: MenuEntry<A>[]
    }
  | 'sep'

/** Icons a menu line may show: lucide names, as Orca's own menus draw them. */
export type MenuIcon =
  | 'git-commit' | 'undo' | 'folder-input' | 'file-diff' | 'external-link' | 'file-code' | 'copy' | 'trash'
  | 'plus' | 'pencil' | 'check' | 'list-x' | 'chevrons-up-down' | 'chevrons-down-up' | 'refresh-cw' | 'file-plus'

export type ChangesAction =
  | { type: 'newChangelist'; paths: string[] }
  | { type: 'editChangelist'; id: string }
  | { type: 'setActive'; id: string }
  | { type: 'deleteChangelist'; id: string }
  | { type: 'moveFiles'; paths: string[]; to: string }
  /** Move to Another Changelist… from the keyboard: the dialog to pick the target. */
  | { type: 'moveDialog'; paths: string[] }
  | { type: 'copyPath'; paths: string[]; absolute: boolean }
  | { type: 'showDiff'; path: string }
  /** The git difftool the user configured (diff.tool / diff.guitool). */
  | { type: 'openDifftool'; path: string }
  | { type: 'commitFiles'; paths: string[] }
  | { type: 'rollback'; paths: string[] }
  | { type: 'deleteFiles'; paths: string[] }
  | { type: 'addToVcs'; paths: string[] }
  | { type: 'jumpToSource'; paths: string[] }
  | { type: 'expandAll' }
  | { type: 'collapseAll' }
  | { type: 'refresh' }

/** What a list of selected rows means for the actions. */
export type Selection = {
  keys: string[]
  /** Every file under the selected rows, once, in selection order. */
  files: FileEntry[]
  /** Versioned files (the ones that belong to a changelist). */
  tracked: FileEntry[]
  unversioned: FileEntry[]
  /** Changelist of the first selected row (Edit/Set Active/Delete act on it). */
  changelist: Changelist | null
  /** Exactly one row selected and it is a changelist. */
  onlyChangelist: boolean
  /** Folder path when exactly one folder row is selected. */
  dirPath: string | null
}

export function selectionOf(rows: Row[], keys: string[], input: TreeInput): Selection {
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const byPath = new Map(input.files.map((f) => [f.path, f]))
  const selected = keys.map((k) => byKey.get(k)).filter((r): r is Row => r !== undefined)
  const seen = new Set<string>()
  const files: FileEntry[] = []
  for (const r of selected) {
    const paths = r.kind === 'file' ? [r.file.path] : r.paths
    for (const p of paths) {
      const f = byPath.get(p)
      if (f && !seen.has(p)) { seen.add(p); files.push(f) }
    }
  }
  const first = selected[0]
  const changelist = first ? input.changelists.find((c) => c.id === first.groupId) ?? null : null
  return {
    keys: selected.map((r) => r.key),
    files,
    tracked: files.filter((f) => f.status !== '?'),
    unversioned: files.filter((f) => f.status === '?'),
    changelist,
    onlyChangelist: selected.length === 1 && first.kind === 'group' && changelist !== null,
    dirPath: selected.length === 1 && first.kind === 'dir' ? first.dirPath : null
  }
}

type Item = MenuEntry<ChangesAction>

const item = (label: string, action: ChangesAction | undefined, extra: Partial<Exclude<Item, 'sep'>> = {}): Item =>
  ({ label, enabled: action !== undefined, action, ...extra })

/** The changelists a selection can move to: those not already holding all of it. */
function moveTargets(sel: Selection, input: TreeInput): Item[] {
  const paths = sel.tracked.map((f) => f.path)
  const targets = input.changelists.filter((c) => !sel.tracked.every((f) => f.changelistId === c.id))
  return [
    ...targets.map((c) => item(c.name, { type: 'moveFiles', paths, to: c.id }, { icon: 'folder-input', ...(c.id === input.activeId ? { detail: 'activa' } : {}) })),
    'sep',
    item('Nueva changelist…', { type: 'newChangelist', paths }, { icon: 'plus' })
  ]
}

/** What the menu needs to know beyond the tree: a git difftool is configured. */
export type MenuOptions = { difftool?: boolean }

/** The context menu for `sel`, PyCharm's order. */
export function changesMenu(sel: Selection, input: TreeInput, options: MenuOptions = {}): Item[] {
  const cl = sel.changelist
  const isActive = cl !== null && cl.id === input.activeId
  const copyPaths = sel.dirPath !== null ? [sel.dirPath] : sel.files.map((f) => f.path)
  const canMove = sel.tracked.length > 0
  const all = sel.files.map((f) => f.path)
  const onDisk = sel.files.filter((f) => f.status !== 'D').map((f) => f.path)
  const act = <T extends ChangesAction['type']>(type: T, list: string[]) =>
    list.length ? ({ type, paths: list } as Extract<ChangesAction, { type: T }>) : undefined
  const first = sel.files[0]?.path
  return [
    item('Commit Files…', act('commitFiles', all), { icon: 'git-commit' }),
    item('Rollback', act('rollback', sel.tracked.map((f) => f.path)), { shortcut: 'Ctrl+Alt+Z', icon: 'undo', danger: true }),
    {
      label: 'Move to Another Changelist…',
      shortcut: 'Alt+Mayús+M',
      icon: 'folder-input',
      enabled: canMove,
      // The mouse picks the target in the submenu; the shortcut opens a dialog.
      action: act('moveDialog', sel.tracked.map((f) => f.path)),
      submenu: canMove ? moveTargets(sel, input) : undefined
    },
    item('Show Diff', first !== undefined ? { type: 'showDiff', path: first } : undefined, { shortcut: 'Ctrl+D', icon: 'file-diff' }),
    ...(options.difftool
      ? [item('Open in Difftool', first !== undefined ? { type: 'openDifftool', path: first } : undefined, { icon: 'external-link' })]
      : []),
    item('Jump to Source', act('jumpToSource', onDisk), { shortcut: 'F4', icon: 'file-code' }),
    {
      label: 'Copy Path',
      icon: 'copy',
      enabled: copyPaths.length > 0,
      submenu: copyPaths.length ? [
        item('Ruta relativa al repositorio', { type: 'copyPath', paths: copyPaths, absolute: false }, { icon: 'copy' }),
        item('Ruta absoluta', { type: 'copyPath', paths: copyPaths, absolute: true }, { icon: 'copy' })
      ] : undefined
    },
    item('Delete…', act('deleteFiles', onDisk), { shortcut: 'Supr', icon: 'trash', danger: true }),
    item('Add to VCS', act('addToVcs', sel.unversioned.map((f) => f.path)), { shortcut: 'Alt+Mayús+A', icon: 'file-plus' }),
    'sep',
    item('New Changelist…', { type: 'newChangelist', paths: [] }, { icon: 'plus' }),
    item('Edit Changelist…', cl ? { type: 'editChangelist', id: cl.id } : undefined, { shortcut: 'F2', icon: 'pencil' }),
    item('Set Active Changelist', sel.onlyChangelist && !isActive ? { type: 'setActive', id: cl!.id } : undefined, { icon: 'check' }),
    item('Delete Changelist…', sel.onlyChangelist && !isActive ? { type: 'deleteChangelist', id: cl!.id } : undefined, { icon: 'list-x' }),
    'sep',
    item('Expandir todo', { type: 'expandAll' }, { icon: 'chevrons-up-down' }),
    item('Colapsar todo', { type: 'collapseAll' }, { icon: 'chevrons-down-up' }),
    item('Refresh', { type: 'refresh' }, { icon: 'refresh-cw' })
  ]
}

/**
 * The action a keyboard shortcut runs: that of the enabled top-level entry
 * showing it, so keys and menu never disagree. Undefined when disabled.
 */
export function actionForShortcut<A>(entries: MenuEntry<A>[], shortcut: string): A | undefined {
  for (const e of entries) {
    if (e !== 'sep' && e.shortcut === shortcut) return e.enabled ? e.action : undefined
  }
  return undefined
}

/** The parts of a key press that pick a shortcut (a KeyboardEvent fits). */
export type KeyPress = { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }

/**
 * The menu shortcut label (as `changesMenu` shows it) a key press stands for,
 * or null. Letter keys go by physical key (`code`), so layouts do not matter;
 * Cmd counts as Ctrl.
 */
export function shortcutOf(e: KeyPress): string | null {
  const ctrl = e.ctrlKey || e.metaKey
  const mods = [ctrl ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Mayús' : ''].filter(Boolean).join('+')
  const name = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : e.key === 'Delete' ? 'Supr' : e.key
  const label = mods ? `${mods}+${name}` : name
  return SHORTCUTS.has(label) ? label : null
}

/** Every shortcut a menu entry shows. */
const SHORTCUTS = new Set(['F2', 'F4', 'Supr', 'Ctrl+D', 'Ctrl+Alt+Z', 'Alt+Mayús+A', 'Alt+Mayús+M'])
