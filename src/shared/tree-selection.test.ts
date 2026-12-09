import { assert, test } from 'orca/testing'
import type { FileEntry, FileStatus } from './protocol.ts'
import { UNVERSIONED, buildRows, groupKey, type Row } from './tree.ts'
import { clickSelect, emptySelection, navigate, pruneSelection, type TreeSelection } from './tree-selection.ts'

const CHANGES = { id: 'changes', name: 'Changes', description: '' }
const NOSUBIR = { id: 'nosubir', name: 'NO SUBIR', description: '' }

function file(path: string, status: FileStatus = 'M', changelistId: string | null = 'changes'): FileEntry {
  return { path, status, additions: null, deletions: null, changelistId: status === '?' ? null : changelistId }
}

const snap = {
  files: [file('src/a.ts'), file('src/b.ts'), file('top.md'), file('local.cfg', 'M', 'nosubir'), file('nuevo.txt', '?')],
  changelists: [CHANGES, NOSUBIR],
  activeId: 'changes'
}
// Rows (all open):
//   g:changes, d:src, f:src/a.ts, f:src/b.ts, f:top.md,
//   g:nosubir, f:local.cfg, g:unversioned, f:nuevo.txt
const rows: Row[] = buildRows(snap, { groupByDir: true, collapsed: new Set() })
const k = (path: string) => rows.find((r) => r.kind === 'file' && r.file.path === path)!.key
const src = rows.find((r) => r.kind === 'dir')!.key

const plain = { ctrl: false, shift: false }
const ctrl = { ctrl: true, shift: false }
const shift = { ctrl: false, shift: true }

test('a plain click selects only that row', () => {
  const s = clickSelect(emptySelection(), rows, k('src/a.ts'), plain)
  const t = clickSelect(s, rows, k('top.md'), plain)
  assert.deepEqual(t.keys, [k('top.md')])
  assert.equal(t.lead, k('top.md'))
})

test('Ctrl+click adds a row to the selection or takes it out', () => {
  let s: TreeSelection = clickSelect(emptySelection(), rows, k('src/a.ts'), plain)
  s = clickSelect(s, rows, k('local.cfg'), ctrl)
  assert.deepEqual(s.keys, [k('src/a.ts'), k('local.cfg')])
  s = clickSelect(s, rows, k('src/a.ts'), ctrl)
  assert.deepEqual(s.keys, [k('local.cfg')])
})

test('Shift+click selects the visible range from the anchor, in tree order', () => {
  let s = clickSelect(emptySelection(), rows, k('top.md'), plain)
  s = clickSelect(s, rows, src, shift)
  assert.deepEqual(s.keys, [src, k('src/a.ts'), k('src/b.ts'), k('top.md')])
  // A second Shift+click re-ranges from the same anchor.
  s = clickSelect(s, rows, k('local.cfg'), shift)
  assert.deepEqual(s.keys, [k('top.md'), groupKey('nosubir'), k('local.cfg')])
})

test('↓/↑ move the selection to the next/previous visible row, stopping at the ends', () => {
  let s = navigate(emptySelection(), rows, 'down', false).selection
  assert.deepEqual(s.keys, [groupKey('changes')], 'with nothing selected, the first row')
  s = navigate(s, rows, 'down', false).selection
  assert.deepEqual(s.keys, [src])
  s = navigate(s, rows, 'up', false).selection
  s = navigate(s, rows, 'up', false).selection
  assert.deepEqual(s.keys, [groupKey('changes')])
  s = clickSelect(s, rows, k('nuevo.txt'), plain)
  s = navigate(s, rows, 'down', false).selection
  assert.deepEqual(s.keys, [k('nuevo.txt')])
})

test('Shift+↓/↑ extend the selection from the anchor and can shrink it back', () => {
  let s = clickSelect(emptySelection(), rows, k('src/b.ts'), plain)
  s = navigate(s, rows, 'down', true).selection
  s = navigate(s, rows, 'down', true).selection
  assert.deepEqual(s.keys, [k('src/b.ts'), k('top.md'), groupKey('nosubir')])
  assert.equal(s.lead, groupKey('nosubir'))
  s = navigate(s, rows, 'up', true).selection
  s = navigate(s, rows, 'up', true).selection
  s = navigate(s, rows, 'up', true).selection
  assert.deepEqual(s.keys, [k('src/a.ts'), k('src/b.ts')])
})

test('→ opens a closed folder, or steps into an open one; on a file it does nothing', () => {
  const closed = buildRows(snap, { groupByDir: true, collapsed: new Set([src]) })
  const onSrc = clickSelect(emptySelection(), closed, src, plain)
  assert.deepEqual(navigate(onSrc, closed, 'right', false).setOpen, { key: src, open: true })
  const into = navigate(clickSelect(emptySelection(), rows, src, plain), rows, 'right', false)
  assert.equal(into.setOpen, undefined)
  assert.deepEqual(into.selection.keys, [k('src/a.ts')])
  const onFile = clickSelect(emptySelection(), rows, k('top.md'), plain)
  assert.deepEqual(navigate(onFile, rows, 'right', false).selection.keys, [k('top.md')])
})

test('← collapses an open folder, otherwise goes up to the parent', () => {
  const onSrc = clickSelect(emptySelection(), rows, src, plain)
  assert.deepEqual(navigate(onSrc, rows, 'left', false).setOpen, { key: src, open: false })
  const onFile = clickSelect(emptySelection(), rows, k('src/b.ts'), plain)
  assert.deepEqual(navigate(onFile, rows, 'left', false).selection.keys, [src])
  const onTop = clickSelect(emptySelection(), rows, k('top.md'), plain)
  assert.deepEqual(navigate(onTop, rows, 'left', false).selection.keys, [groupKey('changes')])
})

test('rows that disappear (committed, or hidden by a collapse) leave the selection', () => {
  let s = clickSelect(emptySelection(), rows, k('src/a.ts'), plain)
  s = clickSelect(s, rows, k('top.md'), ctrl)
  const collapsed = buildRows(snap, { groupByDir: true, collapsed: new Set([src]) })
  const p = pruneSelection(s, collapsed)
  assert.deepEqual(p.keys, [k('top.md')])
  assert.equal(p.lead, k('top.md'))
  const gone = pruneSelection(clickSelect(emptySelection(), rows, k('src/a.ts'), plain), collapsed)
  assert.deepEqual(gone, emptySelection())
})

test('Shift+click with no anchor behaves like a plain click', () => {
  const s = clickSelect(emptySelection(), rows, k('nuevo.txt'), shift)
  assert.deepEqual(s.keys, [k('nuevo.txt')])
  assert.ok(rows.some((r) => r.key === groupKey(UNVERSIONED)))
})
