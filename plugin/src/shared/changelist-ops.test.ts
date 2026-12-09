import { assert, test } from 'orca/testing'
import { initialState, type ChangelistState } from './changelists.ts'
import {
  ChangelistError,
  createChangelist,
  deleteChangelist,
  moveFiles,
  setActiveChangelist,
  updateChangelist
} from './changelist-ops.ts'

const isChangelistError = (e: unknown) => e instanceof ChangelistError

/** "Changes" (active) with a.txt and b.txt, plus "NO SUBIR" with local.cfg. */
function sample(): ChangelistState {
  return {
    ...initialState(),
    changelists: [
      { id: 'changes', name: 'Changes', description: '' },
      { id: 'nosubir', name: 'NO SUBIR', description: 'config local' }
    ],
    assignments: { 'a.txt': 'changes', 'b.txt': 'changes', 'local.cfg': 'nosubir' },
    checked: ['a.txt', 'b.txt']
  }
}

test('creating a changelist adds it with its name and description, keeping the active one', () => {
  const { state, id } = createChangelist(sample(), { name: '  Refactor  ', description: 'limpieza' })
  assert.deepEqual(state.changelists.map((c) => c.name), ['Changes', 'NO SUBIR', 'Refactor'])
  assert.deepEqual(state.changelists.find((c) => c.id === id), { id, name: 'Refactor', description: 'limpieza' })
  assert.equal(state.activeId, 'changes')
})

test('each new changelist gets an id no other changelist has', () => {
  const a = createChangelist(initialState(), { name: 'Uno' })
  const b = createChangelist(a.state, { name: 'Dos' })
  const ids = b.state.changelists.map((c) => c.id)
  assert.equal(new Set(ids).size, 3)
})

test('changelist names are unique ignoring case', () => {
  assert.throws(() => createChangelist(sample(), { name: 'no subir' }), isChangelistError)
  assert.throws(() => createChangelist(sample(), { name: 'CHANGES' }), /Ya existe/)
})

test('a changelist can be created as the active one and receive files at once', () => {
  const { state, id } = createChangelist(sample(), { name: 'Bug', active: true, paths: ['b.txt', 'local.cfg'] })
  assert.equal(state.activeId, id)
  assert.deepEqual(state.assignments, { 'a.txt': 'changes', 'b.txt': id, 'local.cfg': id })
})

test('creating with unversioned files to move fails and creates nothing', () => {
  assert.throws(() => createChangelist(sample(), { name: 'Bug', paths: ['nuevo.txt'] }), /sin versionar/)
})

test('a changelist needs a name', () => {
  assert.throws(() => createChangelist(sample(), { name: '   ' }), isChangelistError)
})

test('editing a changelist renames it and changes its description, keeping its files', () => {
  const s = updateChangelist(sample(), { id: 'nosubir', name: 'Local', description: 'nunca' })
  assert.deepEqual(s.changelists[1], { id: 'nosubir', name: 'Local', description: 'nunca' })
  assert.equal(s.assignments['local.cfg'], 'nosubir')
})

test('a changelist can be renamed to a different case of its own name', () => {
  const s = updateChangelist(sample(), { id: 'nosubir', name: 'No Subir' })
  assert.equal(s.changelists[1].name, 'No Subir')
  assert.equal(s.changelists[1].description, 'config local', 'description kept when not given')
})

test('editing cannot take the name of another changelist', () => {
  assert.throws(() => updateChangelist(sample(), { id: 'nosubir', name: 'changes' }), /Ya existe/)
})

test('editing can make the changelist active, and only that one is active', () => {
  const s = updateChangelist(sample(), { id: 'nosubir', name: 'NO SUBIR', active: true })
  assert.equal(s.activeId, 'nosubir')
})

test('unchecking "active" on the active changelist leaves it active (there is always one)', () => {
  const s = updateChangelist(sample(), { id: 'changes', name: 'Changes', active: false })
  assert.equal(s.activeId, 'changes')
})

test('setting the active changelist switches the one that receives new files', () => {
  const s = setActiveChangelist(sample(), 'nosubir')
  assert.equal(s.activeId, 'nosubir')
  assert.deepEqual(s.assignments, sample().assignments, 'existing files stay where they are')
})

test('operations on a changelist that does not exist fail', () => {
  assert.throws(() => setActiveChangelist(sample(), 'nope'), isChangelistError)
  assert.throws(() => updateChangelist(sample(), { id: 'nope', name: 'x' }), isChangelistError)
})

test('operations never modify the state they receive', () => {
  const start = sample()
  const copy = JSON.parse(JSON.stringify(start))
  updateChangelist(start, { id: 'nosubir', name: 'Otro', active: true })
  setActiveChangelist(start, 'nosubir')
  createChangelist(start, { name: 'Nueva' })
  deleteChangelist(start, 'nosubir')
  moveFiles(start, ['a.txt'], 'nosubir')
  assert.deepEqual(start, copy)
})

test('deleting a changelist moves its files to the active one, keeping their checks', () => {
  const start = { ...sample(), checked: ['a.txt', 'local.cfg'] }
  const s = deleteChangelist(start, 'nosubir')
  assert.deepEqual(s.changelists.map((c) => c.id), ['changes'])
  assert.deepEqual(s.assignments, { 'a.txt': 'changes', 'b.txt': 'changes', 'local.cfg': 'changes' })
  assert.deepEqual(s.checked, ['a.txt', 'local.cfg'])
})

test('the active changelist cannot be deleted', () => {
  assert.throws(() => deleteChangelist(sample(), 'changes'), /activa/)
  const s = setActiveChangelist(sample(), 'nosubir')
  const after = deleteChangelist(s, 'changes')
  assert.deepEqual(after.changelists.map((c) => c.name), ['NO SUBIR'], '"Changes" can go once it is not active')
  assert.equal(after.assignments['a.txt'], 'nosubir')
})

test('moving files assigns each one, whole, to the target changelist', () => {
  const s = moveFiles(sample(), ['a.txt', 'local.cfg'], 'nosubir')
  assert.deepEqual(s.assignments, { 'a.txt': 'nosubir', 'b.txt': 'changes', 'local.cfg': 'nosubir' })
  assert.deepEqual(s.checked, ['a.txt', 'b.txt'], 'checks do not change')
})

test('a changelist left empty by a move is kept', () => {
  const s = moveFiles(sample(), ['local.cfg'], 'changes')
  assert.deepEqual(s.changelists.map((c) => c.name), ['Changes', 'NO SUBIR'])
})

test('unversioned files (no changelist) cannot be moved to a changelist', () => {
  assert.throws(() => moveFiles(sample(), ['a.txt', 'nuevo.txt'], 'nosubir'), /sin versionar/)
})

test('moving to a changelist that does not exist fails', () => {
  assert.throws(() => moveFiles(sample(), ['a.txt'], 'nope'), isChangelistError)
})
