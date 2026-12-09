import { assert, test } from 'orca/testing'
import { amendOff, amendOn } from './amend.ts'

const LAST = 'feat: último commit\n\nCon cuerpo.'

test('checking Amend with an empty message box fills it with the last commit message', () => {
  const on = amendOn('  \n', LAST)
  assert.equal(on.text, LAST)
  assert.deepEqual(on.draft, { before: '  \n', prefilled: LAST })
})

test('checking Amend keeps a message the user already wrote', () => {
  assert.deepEqual(amendOn('fix: nuevo mensaje', LAST), { text: 'fix: nuevo mensaje', draft: null })
})

test('checking Amend without a last commit leaves the box as it is', () => {
  assert.deepEqual(amendOn('', null), { text: '', draft: null })
})

test('unchecking Amend restores what was there if the prefilled message was not edited', () => {
  const on = amendOn('', LAST)
  assert.equal(amendOff(on.text, on.draft), '')
})

test('unchecking Amend keeps the text when the user edited the prefilled message', () => {
  const on = amendOn('', LAST)
  assert.equal(amendOff(LAST + ' editado', on.draft), LAST + ' editado')
  assert.equal(amendOff('otra cosa', null), 'otra cosa')
})
