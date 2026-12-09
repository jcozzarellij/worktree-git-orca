import { assert, test } from 'orca/testing'
import type { FileEntry, FileStatus } from './protocol.ts'
import { UNVERSIONED, buildRows, groupKey } from './tree.ts'
import { canDrag, dragStart, dropTarget } from './drag.ts'
import { clickSelect, emptySelection } from './tree-selection.ts'

const CHANGES = { id: 'changes', name: 'Changes', description: '' }
const NOSUBIR = { id: 'nosubir', name: 'NO SUBIR', description: '' }
const EMPTY = { id: 'vacia', name: 'Vacía', description: '' }

function file(path: string, status: FileStatus = 'M', changelistId: string | null = 'changes'): FileEntry {
  return { path, status, additions: null, deletions: null, changelistId: status === '?' ? null : changelistId }
}

const snap = {
  files: [file('src/a.ts'), file('src/b.ts'), file('top.md'), file('local.cfg', 'M', 'nosubir'), file('nuevo.txt', '?')],
  changelists: [CHANGES, NOSUBIR, EMPTY],
  activeId: 'changes'
}
const rows = buildRows(snap, { groupByDir: true, collapsed: new Set() })
const k = (path: string) => rows.find((r) => r.kind === 'file' && r.file.path === path)!.key
const src = rows.find((r) => r.kind === 'dir')!.key
const row = (key: string) => rows.find((r) => r.key === key)!
const plain = { ctrl: false, shift: false }

test('files and folders of changelists can be dragged; changelists and unversioned files cannot', () => {
  assert.equal(canDrag(row(k('src/a.ts'))), true)
  assert.equal(canDrag(row(src)), true)
  assert.equal(canDrag(row(groupKey('changes'))), false)
  assert.equal(canDrag(row(k('nuevo.txt'))), false)
  assert.equal(canDrag(row(groupKey(UNVERSIONED))), false)
})

test('dragging a row outside the selection selects it and drags only its files', () => {
  const sel = clickSelect(emptySelection(), rows, k('top.md'), plain)
  const d = dragStart(sel, rows, src, snap)!
  assert.deepEqual(d.selection.keys, [src])
  assert.deepEqual(d.paths, ['src/a.ts', 'src/b.ts'])
})

test('dragging a selected row drags the tracked files of the whole selection', () => {
  let sel = clickSelect(emptySelection(), rows, k('src/a.ts'), plain)
  sel = clickSelect(sel, rows, k('local.cfg'), { ctrl: true, shift: false })
  sel = clickSelect(sel, rows, k('nuevo.txt'), { ctrl: true, shift: false })
  const d = dragStart(sel, rows, k('src/a.ts'), snap)!
  assert.deepEqual(d.selection, sel)
  assert.deepEqual(d.paths, ['src/a.ts', 'local.cfg'], 'unversioned files stay behind')
  assert.equal(dragStart(sel, rows, k('nuevo.txt'), snap), null)
})

test('dropping over any row of another changelist moves there what is not already in it', () => {
  const paths = ['src/a.ts', 'local.cfg']
  assert.deepEqual(dropTarget(rows, k('local.cfg'), paths, snap), {
    changelistId: 'nosubir', highlight: groupKey('nosubir'), paths: ['src/a.ts']
  })
  assert.deepEqual(dropTarget(rows, groupKey('vacia'), paths, snap)?.paths, ['src/a.ts', 'local.cfg'])
})

test('no drop on Unversioned Files, outside the rows, or where nothing would move', () => {
  assert.equal(dropTarget(rows, k('nuevo.txt'), ['src/a.ts'], snap), null)
  assert.equal(dropTarget(rows, groupKey(UNVERSIONED), ['src/a.ts'], snap), null)
  assert.equal(dropTarget(rows, undefined, ['src/a.ts'], snap), null)
  assert.equal(dropTarget(rows, k('top.md'), ['src/a.ts', 'src/b.ts'], snap), null)
})
