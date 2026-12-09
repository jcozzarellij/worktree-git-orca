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
      action?: A
      submenu?: MenuEntry<A>[]
    }
  | 'sep'

export type ChangesAction =
  | { type: 'newChangelist'; paths: string[] }
  | { type: 'editChangelist'; id: string }
  | { type: 'setActive'; id: string }
  | { type: 'deleteChangelist'; id: string }
  | { type: 'moveFiles'; paths: string[]; to: string }
  | { type: 'copyPath'; paths: string[] }
  | { type: 'showDiff'; path: string }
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
    ...targets.map((c) => item(c.name, { type: 'moveFiles', paths, to: c.id }, c.id === input.activeId ? { detail: 'activa' } : {})),
    'sep',
    item('Nueva changelist…', { type: 'newChangelist', paths })
  ]
}

/** The context menu for `sel`, PyCharm's order. */
export function changesMenu(sel: Selection, input: TreeInput): Item[] {
  const cl = sel.changelist
  const isActive = cl !== null && cl.id === input.activeId
  const copyPaths = sel.dirPath !== null ? [sel.dirPath] : sel.files.map((f) => f.path)
  const canMove = sel.tracked.length > 0
  return [
    {
      label: 'Move to Another Changelist…',
      shortcut: 'Alt+Mayús+M',
      enabled: canMove,
      submenu: canMove ? moveTargets(sel, input) : undefined
    },
    item('Show Diff', sel.files.length ? { type: 'showDiff', path: sel.files[0].path } : undefined, { shortcut: 'Ctrl+D' }),
    item('Copy Path', copyPaths.length ? { type: 'copyPath', paths: copyPaths } : undefined),
    'sep',
    item('New Changelist…', { type: 'newChangelist', paths: [] }),
    item('Edit Changelist…', cl ? { type: 'editChangelist', id: cl.id } : undefined, { shortcut: 'F2' }),
    item('Set Active Changelist', sel.onlyChangelist && !isActive ? { type: 'setActive', id: cl!.id } : undefined),
    item('Delete Changelist…', sel.onlyChangelist && !isActive ? { type: 'deleteChangelist', id: cl!.id } : undefined),
    'sep',
    item('Expandir todo', { type: 'expandAll' }),
    item('Colapsar todo', { type: 'collapseAll' }),
    item('Refresh', { type: 'refresh' })
  ]
}
