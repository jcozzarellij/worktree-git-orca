import { assert, test } from 'orca/testing'
import { initialState } from './changelists.ts'
import { checkState, checkedCount, setChecked, toggledValue } from './selection.ts'

test('a container is on when all its files are checked, off when none, mixed otherwise', () => {
  const checked = new Set(['a.txt', 'b.txt'])
  assert.equal(checkState(['a.txt', 'b.txt'], checked), 'on')
  assert.equal(checkState(['c.txt', 'd.txt'], checked), 'off')
  assert.equal(checkState(['a.txt', 'c.txt'], checked), 'mixed')
})

test('an empty container is off', () => {
  assert.equal(checkState([], new Set(['a.txt'])), 'off')
})

test('clicking a checked row unchecks it; an unchecked or mixed row becomes checked', () => {
  assert.equal(toggledValue('on'), false)
  assert.equal(toggledValue('off'), true)
  assert.equal(toggledValue('mixed'), true)
})

test('checking paths adds them to the commit selection, sorted and without duplicates', () => {
  const s = { ...initialState(), checked: ['b.txt'] }
  const next = setChecked(s, ['c.txt', 'a.txt', 'b.txt'], true)
  assert.deepEqual(next.checked, ['a.txt', 'b.txt', 'c.txt'])
  assert.deepEqual(s.checked, ['b.txt'])
})

test('unchecking paths removes only those paths from the commit selection', () => {
  const s = { ...initialState(), checked: ['a.txt', 'b.txt', 'c.txt'] }
  assert.deepEqual(setChecked(s, ['a.txt', 'c.txt', 'zz.txt'], false).checked, ['b.txt'])
})

test('the counter counts checked changed files out of all changed files', () => {
  const files = [{ path: 'a.txt' }, { path: 'b.txt' }, { path: 'n.txt' }]
  assert.deepEqual(checkedCount(files, ['a.txt', 'n.txt', 'gone.txt']), { checked: 2, total: 3 })
})
