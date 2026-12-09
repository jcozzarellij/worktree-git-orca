import { assert, test } from 'orca/testing'
import type { FileEntry, FileStatus } from './protocol.ts'
import { actionForShortcut, changesMenu, selectionOf, shortcutOf, type MenuEntry } from './context-menu.ts'
import { UNVERSIONED, buildRows, groupKey } from './tree.ts'

const CHANGES = { id: 'changes', name: 'Changes', description: '' }
const NOSUBIR = { id: 'nosubir', name: 'NO SUBIR', description: 'local' }
const EMPTY = { id: 'vacia', name: 'Vacía', description: '' }

function file(path: string, status: FileStatus = 'M', changelistId: string | null = 'changes'): FileEntry {
  return { path, status, additions: null, deletions: null, changelistId: status === '?' ? null : changelistId }
}

const snap = {
  files: [file('src/a.ts'), file('src/b.ts'), file('local.cfg', 'M', 'nosubir'), file('nuevo.txt', '?')],
  changelists: [CHANGES, NOSUBIR, EMPTY],
  activeId: 'changes'
}
const rows = buildRows(snap, { groupByDir: true, collapsed: new Set() })
const key = (pred: (r: any) => boolean) => rows.find(pred)!.key
const fileKey = (path: string) => key((r) => r.kind === 'file' && r.file.path === path)

/** label → enabled, with submenus as nested objects; separators dropped. */
function shape(entries: MenuEntry<unknown>[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const e of entries) {
    if (e === 'sep') continue
    out[e.label] = e.submenu ? (e.enabled ? shape(e.submenu) : false) : e.enabled
  }
  return out
}
const find = (entries: MenuEntry<any>[], label: string): any =>
  entries.find((e) => e !== 'sep' && e.label === label)

test('the selection of a folder or changelist covers every file under it', () => {
  const sel = selectionOf(rows, [key((r) => r.kind === 'dir' && r.dirPath === 'src')], snap)
  assert.deepEqual(sel.files.map((f) => f.path), ['src/a.ts', 'src/b.ts'])
  assert.equal(sel.changelist?.id, 'changes')
  const all = selectionOf(rows, [groupKey('changes'), fileKey('src/a.ts'), groupKey(UNVERSIONED)], snap)
  assert.deepEqual(all.files.map((f) => f.path), ['src/a.ts', 'src/b.ts', 'nuevo.txt'], 'no duplicates')
  assert.deepEqual(all.tracked.map((f) => f.path), ['src/a.ts', 'src/b.ts'])
  assert.deepEqual(all.unversioned.map((f) => f.path), ['nuevo.txt'])
})

test('menu on a file of the active changelist: move to the others, edit its changelist', () => {
  const menu = changesMenu(selectionOf(rows, [fileKey('src/a.ts')], snap), snap)
  const s = shape(menu)
  assert.deepEqual(s['Move to Another Changelist…'], { 'NO SUBIR': true, 'Vacía': true, 'Nueva changelist…': true })
  assert.equal(s['New Changelist…'], true)
  assert.equal(s['Edit Changelist…'], true)
  assert.equal(s['Set Active Changelist'], false, 'only on a changelist row')
  assert.equal(s['Delete Changelist…'], false)
  assert.deepEqual(find(menu, 'Edit Changelist…').action, { type: 'editChangelist', id: 'changes' })
  const move = find(menu, 'Move to Another Changelist…')
  assert.equal(move.shortcut, 'Alt+Mayús+M')
  assert.deepEqual(find(move.submenu, 'NO SUBIR').action, { type: 'moveFiles', paths: ['src/a.ts'], to: 'nosubir' })
  assert.deepEqual(find(move.submenu, 'Nueva changelist…').action, { type: 'newChangelist', paths: ['src/a.ts'] })
})

test('menu on a changelist that is not active: set active and delete are enabled', () => {
  const menu = changesMenu(selectionOf(rows, [groupKey('nosubir')], snap), snap)
  assert.deepEqual(find(menu, 'Set Active Changelist').action, { type: 'setActive', id: 'nosubir' })
  assert.deepEqual(find(menu, 'Delete Changelist…').action, { type: 'deleteChangelist', id: 'nosubir' })
  assert.equal(find(menu, 'Delete Changelist…').enabled, true)
})

test('menu on the active changelist: it cannot be set active again or deleted', () => {
  const s = shape(changesMenu(selectionOf(rows, [groupKey('changes')], snap), snap))
  assert.equal(s['Set Active Changelist'], false)
  assert.equal(s['Delete Changelist…'], false)
  assert.equal(s['Edit Changelist…'], true)
})

test('menu on an empty changelist: nothing to move, but it can be edited and deleted', () => {
  const s = shape(changesMenu(selectionOf(rows, [groupKey('vacia')], snap), snap))
  assert.equal(s['Move to Another Changelist…'], false)
  assert.equal(s['Delete Changelist…'], true)
})

test('menu on unversioned files: they cannot be moved and there is no changelist to edit', () => {
  const s = shape(changesMenu(selectionOf(rows, [fileKey('nuevo.txt')], snap), snap))
  assert.equal(s['Move to Another Changelist…'], false)
  assert.equal(s['Edit Changelist…'], false)
  assert.equal(s['New Changelist…'], true)
})

test('moving a mixed selection only moves its versioned files', () => {
  const sel = selectionOf(rows, [fileKey('src/a.ts'), fileKey('nuevo.txt'), fileKey('local.cfg')], snap)
  const move = find(changesMenu(sel, snap), 'Move to Another Changelist…')
  // Both "Changes" and "NO SUBIR" hold part of the selection, so both are targets.
  assert.deepEqual(move.submenu.filter((e: any) => e !== 'sep').map((e: any) => e.label), ['Changes', 'NO SUBIR', 'Vacía', 'Nueva changelist…'])
  assert.deepEqual(find(move.submenu, 'Vacía').action.paths, ['src/a.ts', 'local.cfg'])
})

test('file actions apply to the whole selection, each to the files it makes sense for', () => {
  const sel = selectionOf(rows, [fileKey('src/a.ts'), fileKey('nuevo.txt')], snap)
  const menu = changesMenu(sel, snap)
  assert.deepEqual(find(menu, 'Commit Files…').action, { type: 'commitFiles', paths: ['src/a.ts', 'nuevo.txt'] })
  assert.deepEqual(find(menu, 'Rollback').action, { type: 'rollback', paths: ['src/a.ts'] })
  assert.equal(find(menu, 'Rollback').shortcut, 'Ctrl+Alt+Z')
  assert.deepEqual(find(menu, 'Jump to Source').action, { type: 'jumpToSource', paths: ['src/a.ts', 'nuevo.txt'] })
  assert.equal(find(menu, 'Jump to Source').shortcut, 'F4')
  assert.deepEqual(find(menu, 'Delete…').action, { type: 'deleteFiles', paths: ['src/a.ts', 'nuevo.txt'] })
  assert.equal(find(menu, 'Delete…').shortcut, 'Supr')
  assert.deepEqual(find(menu, 'Add to VCS').action, { type: 'addToVcs', paths: ['nuevo.txt'] })
  assert.equal(find(menu, 'Add to VCS').shortcut, 'Alt+Mayús+A')
  // Two plain actions, no submenu, as Orca's explorer offers them.
  assert.equal(find(menu, 'Copy Path').submenu, undefined)
  assert.deepEqual(find(menu, 'Copy Path').action, { type: 'copyPath', paths: ['src/a.ts', 'nuevo.txt'], absolute: true })
  assert.deepEqual(find(menu, 'Copy Relative Path').action, { type: 'copyPath', paths: ['src/a.ts', 'nuevo.txt'], absolute: false })
})

test('only versioned files roll back and only unversioned ones are added to VCS', () => {
  const tracked = shape(changesMenu(selectionOf(rows, [fileKey('src/a.ts')], snap), snap))
  assert.equal(tracked['Rollback'], true)
  assert.equal(tracked['Add to VCS'], false)
  const unversioned = shape(changesMenu(selectionOf(rows, [fileKey('nuevo.txt')], snap), snap))
  assert.equal(unversioned['Rollback'], false)
  assert.equal(unversioned['Add to VCS'], true)
})

test('deleted files can be rolled back but not deleted again or opened', () => {
  const input = { ...snap, files: [file('gone.ts', 'D')] }
  const r = buildRows(input, { groupByDir: true, collapsed: new Set() })
  const k = r.find((x: any) => x.kind === 'file')!.key
  const s = shape(changesMenu(selectionOf(r, [k], input), input))
  assert.equal(s['Rollback'], true)
  assert.equal(s['Delete…'], false)
  assert.equal(s['Jump to Source'], false)
})

test('a shortcut runs the enabled action of the menu entry that shows it', () => {
  const menu = changesMenu(selectionOf(rows, [fileKey('nuevo.txt')], snap), snap)
  assert.deepEqual(actionForShortcut(menu, 'Alt+Mayús+A'), { type: 'addToVcs', paths: ['nuevo.txt'] })
  assert.equal(actionForShortcut(menu, 'Ctrl+Alt+Z'), undefined, 'disabled: nothing to roll back')
  assert.equal(actionForShortcut(menu, 'Nope'), undefined)
})

test('F2, Ctrl+D and Alt+Mayús+M run their menu entries too', () => {
  const menu = changesMenu(selectionOf(rows, [fileKey('src/b.ts'), fileKey('local.cfg')], snap), snap)
  assert.deepEqual(actionForShortcut(menu, 'F2'), { type: 'editChangelist', id: 'changes' })
  assert.deepEqual(actionForShortcut(menu, 'Ctrl+D'), { type: 'showDiff', path: 'src/b.ts' })
  assert.deepEqual(actionForShortcut(menu, 'Alt+Mayús+M'), { type: 'moveDialog', paths: ['src/b.ts', 'local.cfg'] })
  const onNew = changesMenu(selectionOf(rows, [fileKey('nuevo.txt')], snap), snap)
  assert.equal(actionForShortcut(onNew, 'Alt+Mayús+M'), undefined, 'unversioned files do not move')
})

const press = (key: string, code: string, mods: Partial<Record<'ctrl' | 'alt' | 'shift' | 'meta', boolean>> = {}) =>
  shortcutOf({ key, code, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: !!mods.shift, metaKey: !!mods.meta })

test('key presses map to the shortcut labels the menu shows', () => {
  assert.equal(press('F2', 'F2'), 'F2')
  assert.equal(press('F4', 'F4'), 'F4')
  assert.equal(press('Delete', 'Delete'), 'Supr')
  assert.equal(press('d', 'KeyD', { ctrl: true }), 'Ctrl+D')
  assert.equal(press('d', 'KeyD', { meta: true }), 'Ctrl+D')
  assert.equal(press('z', 'KeyZ', { ctrl: true, alt: true }), 'Ctrl+Alt+Z')
  // Ctrl+Alt+A is Orca's own (new floating terminal/note/browser): Add to VCS uses Alt+Mayús+A.
  assert.equal(press('a', 'KeyA', { ctrl: true, alt: true }), null)
  assert.equal(press('A', 'KeyA', { alt: true, shift: true }), 'Alt+Mayús+A')
  // Alt+Shift+M types different characters per layout: the physical key counts.
  assert.equal(press('Í', 'KeyM', { alt: true, shift: true }), 'Alt+Mayús+M')
  assert.equal(press('F2', 'F2', { ctrl: true }), null)
  assert.equal(press('d', 'KeyD', { ctrl: true, shift: true }), null)
  assert.equal(press('m', 'KeyM'), null)
})

test('the copy path of a folder row is the folder itself', () => {
  const menu = changesMenu(selectionOf(rows, [key((r) => r.kind === 'dir' && r.dirPath === 'src')], snap), snap)
  assert.deepEqual(find(menu, 'Copy Path').action, { type: 'copyPath', paths: ['src'], absolute: true })
  assert.deepEqual(find(menu, 'Copy Relative Path').action, { type: 'copyPath', paths: ['src'], absolute: false })
})

test('menu with nothing selected only offers what needs no selection', () => {
  const s = shape(changesMenu(selectionOf(rows, [], snap), snap))
  assert.equal(s['New Changelist…'], true)
  assert.equal(s['Refresh'], true)
  assert.equal(s['Move to Another Changelist…'], false)
  assert.equal(s['Edit Changelist…'], false)
  assert.equal(s['Copy Path'], false)
  assert.equal(s['Copy Relative Path'], false)
  for (const label of ['Commit Files…', 'Rollback', 'Jump to Source', 'Delete…', 'Add to VCS']) assert.equal(s[label], false, label)
})

test('Show Diff opens the first selected file, unversioned ones included', () => {
  const onFile = find(changesMenu(selectionOf(rows, [fileKey('src/b.ts')], snap), snap), 'Show Diff')
  assert.equal(onFile.shortcut, 'Ctrl+D')
  assert.deepEqual(onFile.action, { type: 'showDiff', path: 'src/b.ts' })
  const onNew = find(changesMenu(selectionOf(rows, [fileKey('nuevo.txt')], snap), snap), 'Show Diff')
  assert.deepEqual(onNew.action, { type: 'showDiff', path: 'nuevo.txt' })
  const onFolder = find(changesMenu(selectionOf(rows, [key((r) => r.kind === 'dir' && r.dirPath === 'src')], snap), snap), 'Show Diff')
  assert.deepEqual(onFolder.action, { type: 'showDiff', path: 'src/a.ts' })
  assert.equal(shape(changesMenu(selectionOf(rows, [groupKey('vacia')], snap), snap))['Show Diff'], false)
})

/** Every entry, submenus included, separators dropped. */
const flat = (entries: MenuEntry<any>[]): any[] =>
  entries.flatMap((e) => (e === 'sep' ? [] : [e, ...(e.submenu ? flat(e.submenu) : [])]))

test('every action, submenus included, carries an icon, and only Rollback and Delete are marked as destructive', () => {
  const menu = changesMenu(selectionOf(rows, [fileKey('src/a.ts')], snap), snap)
  assert.deepEqual(flat(menu).filter((e) => !e.icon).map((e) => e.label), [])
  assert.deepEqual(flat(menu).filter((e) => e.danger).map((e) => e.label), ['Rollback', 'Delete…'])
})

test('Open in Difftool is offered only when git has a difftool configured, and Show Diff always', () => {
  const sel = selectionOf(rows, [fileKey('src/a.ts')], snap)
  const without = changesMenu(sel, snap)
  const withTool = changesMenu(sel, snap, { difftool: true })
  assert.equal(find(without, 'Open in Difftool'), undefined)
  assert.deepEqual(find(withTool, 'Open in Difftool').action, { type: 'openDifftool', path: 'src/a.ts' })
  assert.deepEqual(find(without, 'Show Diff').action, { type: 'showDiff', path: 'src/a.ts' })
})
