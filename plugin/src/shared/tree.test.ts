import { assert, test } from 'orca/testing'
import type { FileEntry, FileStatus } from './protocol.ts'
import { UNVERSIONED, buildRows, containerKeys, defaultCollapsed, groupKey, type Row } from './tree.ts'

const CHANGES = { id: 'changes', name: 'Changes', description: '' }
const NOSUBIR = { id: 'nosubir', name: 'NO SUBIR', description: 'local' }

function file(path: string, status: FileStatus = 'M', changelistId: string | null = 'changes', origPath?: string): FileEntry {
  return {
    path,
    status,
    ...(origPath ? { origPath } : {}),
    additions: null,
    deletions: null,
    changelistId: status === '?' ? null : changelistId
  }
}

const input = (files: FileEntry[], changelists = [CHANGES]) => ({ files, changelists, activeId: 'changes' })
const tree = { groupByDir: true, collapsed: new Set<string>() }

/** "  name (count)" outline: indentation = depth, count only on groups and folders. */
function outline(rows: Row[]): string[] {
  return rows.map((r) => '  '.repeat(r.depth) + r.name + (r.kind === 'file' ? '' : ` (${r.count})`))
}

test('changes are grouped by changelist and then by folder, folders before files', () => {
  const rows = buildRows(input([
    file('src/main/b.js'),
    file('README.md'),
    file('src/main/a.js'),
    file('src/util.js'),
    file('docs/x.md')
  ]), tree)

  assert.deepEqual(outline(rows), [
    'Changes (5)',
    '  docs (1)',
    '    x.md',
    '  src (3)',
    '    main (2)',
    '      a.js',
    '      b.js',
    '    util.js',
    '  README.md'
  ])
})

test('chains of folders with a single child are compacted', () => {
  const rows = buildRows(input([
    file('.claude/skills/e2e/SKILL.md'),
    file('.claude/skills/e2e/fixtures/p47.json'),
    file('a/b/c/only.txt')
  ]), tree)

  assert.deepEqual(outline(rows), [
    'Changes (3)',
    '  .claude/skills/e2e (2)',
    '    fixtures (1)',
    '      p47.json',
    '    SKILL.md',
    '  a/b/c (1)',
    '    only.txt'
  ])
})

test('each changelist is its own group, empty ones included; unversioned files go last', () => {
  const rows = buildRows(input([
    file('local.cfg', 'M', 'nosubir'),
    file('a.txt'),
    file('new/n.txt', '?')
  ], [CHANGES, NOSUBIR, { id: 'empty', name: 'Vacía', description: '' }]), tree)

  assert.deepEqual(outline(rows), [
    'Changes (1)',
    '  a.txt',
    'NO SUBIR (1)',
    '  local.cfg',
    'Vacía (0)',
    'Unversioned Files (1)',
    '  new (1)',
    '    n.txt'
  ])
  const groups = rows.filter((r) => r.kind === 'group') as Extract<Row, { kind: 'group' }>[]
  assert.deepEqual(groups.map((g) => [g.groupId, g.active, g.unversioned]), [
    ['changes', true, false],
    ['nosubir', false, false],
    ['empty', false, false],
    [UNVERSIONED, false, true]
  ])
})

test('there is no Unversioned Files group when nothing is unversioned', () => {
  const rows = buildRows(input([file('a.txt')]), tree)
  assert.deepEqual(outline(rows), ['Changes (1)', '  a.txt'])
})

test('Unversioned Files starts collapsed', () => {
  const rows = buildRows(input([file('a.txt'), file('n.txt', '?')]), { groupByDir: true, collapsed: defaultCollapsed() })
  assert.deepEqual(outline(rows), ['Changes (1)', '  a.txt', 'Unversioned Files (1)'])
  assert.equal(rows[2].kind === 'group' && rows[2].open, false)
})

test('a collapsed folder hides its contents but keeps its count', () => {
  const files = [file('src/main/a.js'), file('src/b.js')]
  const dir = buildRows(input(files), tree).find((r) => r.kind === 'dir' && r.name === 'src')!
  const rows = buildRows(input(files), { groupByDir: true, collapsed: new Set([dir.key]) })
  assert.deepEqual(outline(rows), ['Changes (2)', '  src (2)'])
})

test('a renamed file is one "old → new" entry in the new folder', () => {
  const rows = buildRows(input([
    file('src/main/lockdown.js', 'R', 'changes', 'src/main/lock.js'),
    file('lib/moved.js', 'R', 'changes', 'old/moved.js')
  ]), tree)

  assert.deepEqual(outline(rows), [
    'Changes (2)',
    '  lib (1)',
    '    moved.js → moved.js',
    '  src/main (1)',
    '    lock.js → lockdown.js'
  ])
  const hints = rows.filter((r) => r.kind === 'file').map((r) => (r as any).hint)
  assert.deepEqual(hints, ['← old/moved.js', ''])
})

test('the flat list puts files right under their group with the folder as a hint', () => {
  const rows = buildRows(input([file('src/main/b.js'), file('a.txt'), file('src/c.js')]), { groupByDir: false, collapsed: new Set() })

  assert.deepEqual(outline(rows), ['Changes (3)', '  a.txt', '  b.js', '  c.js'])
  assert.deepEqual(rows.slice(1).map((r) => (r as any).hint), ['', 'src/main', 'src'])
})

test('groups and folders list the files they contain', () => {
  const rows = buildRows(input([file('src/a.js'), file('src/deep/b.js'), file('c.txt')]), tree)
  const byName = Object.fromEntries(rows.filter((r) => r.kind !== 'file').map((r) => [r.name, (r as any).paths]))
  assert.deepEqual(byName, {
    Changes: ['c.txt', 'src/a.js', 'src/deep/b.js'],
    src: ['src/a.js', 'src/deep/b.js'],
    deep: ['src/deep/b.js']
  })
})

test('keys are stable and unique per group, so the same folder in two changelists differs', () => {
  const rows = buildRows(input([file('src/a.js'), file('src/b.js', 'M', 'nosubir')], [CHANGES, NOSUBIR]), tree)
  const keys = rows.map((r) => r.key)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(rows[0].key, groupKey('changes'))
})

test('collapse all collects every group and folder, including hidden ones', () => {
  const data = input([file('src/main/a.js'), file('src/b.js'), file('n/x.txt', '?')])
  const collapsed = new Set(containerKeys(data, tree))
  const all = buildRows(data, tree).filter((r) => r.kind !== 'file').map((r) => r.key)
  assert.deepEqual([...collapsed].sort(), [...all].sort())
  assert.deepEqual(outline(buildRows(data, { groupByDir: true, collapsed })), ['Changes (2)', 'Unversioned Files (1)'])
})

test('names sort naturally and ignoring case and accents', () => {
  const rows = buildRows(input([file('b10.txt'), file('B2.txt'), file('ábaco.txt'), file('Zeta.txt')]), tree)
  assert.deepEqual(outline(rows).slice(1), ['  ábaco.txt', '  B2.txt', '  b10.txt', '  Zeta.txt'])
})
