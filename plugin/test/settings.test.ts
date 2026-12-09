import { afterEach, assert, test } from 'orca/testing'
import { DEFAULT_TEMPLATE } from '../src/shared/commit-instructions.ts'
import { cleanupTemps, makeRepo, mountOn } from './helpers.ts'

afterEach(() => cleanupTemps())

test('settings.get without saved settings gives the defaults: español, haiku, low and the default template', async () => {
  const repo = makeRepo()
  const { worker } = await mountOn(repo.dir)
  try {
    const res: any = await worker.request('settings.get')

    assert.deepEqual(res, {
      ok: true,
      settings: { language: 'es', model: 'haiku', effort: 'low', template: DEFAULT_TEMPLATE },
      defaultTemplate: DEFAULT_TEMPLATE,
      repoInstructions: false
    })
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('settings.set saves language, model, effort and template, and settings.get reads them back', async () => {
  const repo = makeRepo()
  const { worker } = await mountOn(repo.dir)
  try {
    const saved: any = await worker.request('settings.set', {
      language: 'repo',
      model: 'sonnet',
      effort: 'high',
      template: 'Mensaje para {{branch}}'
    })
    const res: any = await worker.request('settings.get')

    const expected = { language: 'repo', model: 'sonnet', effort: 'high', template: 'Mensaje para {{branch}}' }
    assert.deepEqual(saved, { ok: true, settings: expected })
    assert.deepEqual(res.settings, expected)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('saving the default template ("Restaurar por defecto") goes back to the default', async () => {
  const repo = makeRepo()
  const { worker } = await mountOn(repo.dir, { template: 'Mi plantilla {{diff}}' })
  try {
    await worker.request('settings.set', { template: DEFAULT_TEMPLATE })
    const res: any = await worker.request('settings.get')

    assert.equal(res.settings.template, DEFAULT_TEMPLATE)
  } finally {
    await worker.deactivate()
  }
})

test('settings.set refuses an unknown language or a model or effort that is not a plain word, and saves nothing', async () => {
  const repo = makeRepo()
  const { worker } = await mountOn(repo.dir)
  try {
    const badLanguage: any = await worker.request('settings.set', { language: 'fr', model: 'opus' })
    const badModel: any = await worker.request('settings.set', { model: 'haiku --dangerously-skip-permissions' })
    const badEffort: any = await worker.request('settings.set', { effort: '' })
    const res: any = await worker.request('settings.get')

    assert.equal(badLanguage.ok, false)
    assert.match(badLanguage.error, /idioma/i)
    assert.equal(badModel.ok, false)
    assert.match(badModel.error, /modelo/i)
    assert.equal(badEffort.ok, false)
    assert.match(badEffort.error, /effort/i)
    assert.deepEqual(res.settings, { language: 'es', model: 'haiku', effort: 'low', template: DEFAULT_TEMPLATE })
  } finally {
    await worker.deactivate()
  }
})

test('settings.get tells when the repo has its own .orca/commit-instructions.md', async () => {
  const repo = makeRepo({ '.orca/commit-instructions.md': 'Del repo {{diff}}\n' })
  const { worker } = await mountOn(repo.dir, { template: 'Global {{diff}}' })
  try {
    const res: any = await worker.request('settings.get')

    assert.equal(res.repoInstructions, true)
    // The view edits the global template, never the repo's.
    assert.equal(res.settings.template, 'Global {{diff}}')
  } finally {
    await worker.deactivate()
  }
})
