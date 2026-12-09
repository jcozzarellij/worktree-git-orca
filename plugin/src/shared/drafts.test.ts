import { assert, test } from 'orca/testing'
import { EMPTY_DRAFT, draftOf, parseDrafts, withDraft } from './drafts.ts'

test('each workspace keeps its own commit message draft and Amend state', () => {
  let drafts = withDraft({}, 'wt-a', { message: 'feat: a' })
  drafts = withDraft(drafts, 'wt-b', { message: 'fix: b', amend: true })
  assert.equal(draftOf(drafts, 'wt-a').message, 'feat: a')
  assert.equal(draftOf(drafts, 'wt-a').amend, false)
  assert.deepEqual(draftOf(drafts, 'wt-b'), { message: 'fix: b', amend: true, amendDraft: null })
  assert.deepEqual(draftOf(drafts, 'wt-c'), EMPTY_DRAFT)
})

test('a result for a workspace not shown goes to its own draft only', () => {
  const drafts = withDraft(withDraft({}, 'wt-a', { message: 'pista' }), 'wt-b', { message: 'otra' })
  const next = withDraft(drafts, 'wt-a', { message: 'feat: generado' })
  assert.equal(draftOf(next, 'wt-a').message, 'feat: generado')
  assert.equal(draftOf(next, 'wt-b').message, 'otra')
})

test('an empty draft is forgotten', () => {
  const drafts = withDraft(withDraft({}, 'wt-a', { message: 'x', amend: true }), 'wt-a', { message: '', amend: false })
  assert.deepEqual(drafts, {})
})

test('stored drafts are read back, junk is dropped', () => {
  const stored = JSON.parse(JSON.stringify(withDraft({}, 'wt-a', { message: 'm', amend: true, amendDraft: { before: '', prefilled: 'm' } })))
  assert.deepEqual(parseDrafts(stored), stored)
  assert.deepEqual(parseDrafts({ x: { message: 3 }, y: 'no', z: { message: 'ok' } }), { z: { message: 'ok', amend: false, amendDraft: null } })
  assert.deepEqual(parseDrafts(null), {})
})
