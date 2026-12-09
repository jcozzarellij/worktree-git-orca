import { assert, test } from 'orca/testing'
import { DEFAULT_TEMPLATE, claudeArgs, resolveConfig } from './commit-instructions.ts'

test('instructions come from the repo file, else the global template, else the default', () => {
  assert.equal(resolveConfig('repo {{diff}}', { template: 'global' }).template, 'repo {{diff}}')
  assert.equal(resolveConfig('repo', { template: 'global' }).source, 'repo')
  assert.equal(resolveConfig(null, { template: 'global {{hint}}' }).template, 'global {{hint}}')
  assert.equal(resolveConfig('  \n', { template: 'global' }).source, 'global')
  assert.equal(resolveConfig(null, { template: '' }).template, DEFAULT_TEMPLATE)
  assert.equal(resolveConfig(null).source, 'default')
})

test('language, model and effort default to es, haiku and low and ignore invalid values', () => {
  const d = resolveConfig(null)
  assert.deepEqual([d.language, d.model, d.effort], ['es', 'haiku', 'low'])
  const c = resolveConfig(null, { language: 'repo', model: 'sonnet', effort: 'high' })
  assert.deepEqual([c.language, c.model, c.effort], ['repo', 'sonnet', 'high'])
  const bad = resolveConfig(null, { language: 'fr', model: 'haiku; rm -rf /', effort: 42 })
  assert.deepEqual([bad.language, bad.model, bad.effort], ['es', 'haiku', 'low'])
})

test('claude runs in print mode with the chosen model and effort, no tools and no saved session', () => {
  assert.deepEqual(claudeArgs({ model: 'opus', effort: 'medium' }), [
    '-p', '--model', 'opus', '--effort', 'medium', '--tools', '', '--no-session-persistence'
  ])
})
