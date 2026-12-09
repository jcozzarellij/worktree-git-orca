import { assert, test } from 'orca/testing'
import { initialState, normalizeState, reconcile } from './changelists.ts'
import type { FileChange } from './protocol.ts'

const M = (path: string): FileChange => ({ path, status: 'M' })
const U = (path: string): FileChange => ({ path, status: '?' })

test('the initial state has one active changelist called "Changes" and nothing else', () => {
  const s = initialState()
  assert.equal(s.version, 1)
  assert.equal(s.changelists.length, 1)
  assert.equal(s.changelists[0].name, 'Changes')
  assert.equal(s.activeId, s.changelists[0].id)
  assert.deepEqual(s.assignments, {})
  assert.deepEqual(s.checked, [])
})

test('a changed versioned file without a changelist goes to the active one, checked', () => {
  const s = reconcile(initialState(), [M('a.txt'), { path: 'b.txt', status: 'A' }])
  assert.deepEqual(s.assignments, { 'a.txt': 'changes', 'b.txt': 'changes' })
  assert.deepEqual(s.checked, ['a.txt', 'b.txt'])
})

test('unversioned files get no changelist and are not checked by default', () => {
  const s = reconcile(initialState(), [U('n.txt')])
  assert.deepEqual(s.assignments, {})
  assert.deepEqual(s.checked, [])
})

test('files that are no longer changed lose their changelist and their check', () => {
  const start = {
    ...initialState(),
    changelists: [
      { id: 'changes', name: 'Changes', description: '' },
      { id: 'nosubir', name: 'NO SUBIR', description: 'local' }
    ],
    assignments: { 'a.txt': 'changes', 'gone.txt': 'nosubir' },
    checked: ['a.txt', 'gone.txt', 'gone-unversioned.txt']
  }
  const s = reconcile(start, [M('a.txt')])
  assert.deepEqual(s.assignments, { 'a.txt': 'changes' })
  assert.deepEqual(s.checked, ['a.txt'])
  // Empty changelists are kept.
  assert.deepEqual(s.changelists.map((c) => c.name), ['Changes', 'NO SUBIR'])
})

test('a file keeps its changelist and its unchecked state while it stays changed', () => {
  const start = {
    ...initialState(),
    changelists: [
      { id: 'changes', name: 'Changes', description: '' },
      { id: 'nosubir', name: 'NO SUBIR', description: '' }
    ],
    assignments: { 'local.cfg': 'nosubir' },
    checked: []
  }
  const s = reconcile(start, [M('local.cfg')])
  assert.deepEqual(s.assignments, { 'local.cfg': 'nosubir' })
  assert.deepEqual(s.checked, [])
})

test('a rename keeps the changelist and check of the old path', () => {
  const start = {
    ...initialState(),
    changelists: [
      { id: 'changes', name: 'Changes', description: '' },
      { id: 'other', name: 'Other', description: '' }
    ],
    assignments: { 'old.txt': 'other' },
    checked: []
  }
  const s = reconcile(start, [{ path: 'new.txt', origPath: 'old.txt', status: 'R' }])
  assert.deepEqual(s.assignments, { 'new.txt': 'other' })
  assert.deepEqual(s.checked, [])
})

test('a checked unversioned file stays checked', () => {
  const start = { ...initialState(), checked: ['n.txt'] }
  const s = reconcile(start, [U('n.txt')])
  assert.deepEqual(s.checked, ['n.txt'])
})

test('a file assigned to a changelist that no longer exists goes to the active one', () => {
  const start = { ...initialState(), assignments: { 'a.txt': 'ghost' }, checked: [] }
  const s = reconcile(start, [M('a.txt')])
  assert.deepEqual(s.assignments, { 'a.txt': 'changes' })
})

test('a state read from disk is kept when valid', () => {
  const disk = {
    version: 1,
    activeId: 'b',
    changelists: [{ id: 'a', name: 'A', description: '' }, { id: 'b', name: 'B', description: 'd' }],
    assignments: { 'x.txt': 'a' },
    checked: ['x.txt']
  }
  assert.deepEqual(normalizeState(disk), disk)
})

test('a state read from disk is repaired: missing active, bad entries, duplicated checks', () => {
  const s = normalizeState({
    version: 1,
    activeId: 'gone',
    changelists: [{ id: 'a', name: 'A' }, { id: 'a', name: 'dup' }, 'junk'],
    assignments: { 'x.txt': 'a', 'y.txt': 7 },
    checked: ['x.txt', 'x.txt', 3]
  })
  assert.deepEqual(s, {
    version: 1,
    activeId: 'a',
    changelists: [{ id: 'a', name: 'A', description: '' }],
    assignments: { 'x.txt': 'a' },
    checked: ['x.txt']
  })
})

test('something that is not a changelist state is rejected', () => {
  assert.equal(normalizeState(null), null)
  assert.equal(normalizeState({ version: 2, changelists: [] }), null)
  assert.equal(normalizeState([1, 2]), null)
})

test('reconcile does not modify its input', () => {
  const start = initialState()
  reconcile(start, [M('a.txt')])
  assert.deepEqual(start.assignments, {})
  assert.deepEqual(start.checked, [])
})
