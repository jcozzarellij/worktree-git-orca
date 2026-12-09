import { afterEach, assert, test } from 'orca/testing'
import { cleanupTemps, makeRepo, mountOn } from './helpers.ts'

afterEach(cleanupTemps)

// `probe` exists for the live spike: it proves the worker can spawn git and claude.
test('probe reports the git and claude versions the worker can run', async () => {
  const repo = makeRepo()
  const { worker } = await mountOn(repo.dir)
  try {
    const res: any = await worker.request('probe', {})
    assert.equal(res.ok, true)
    assert.equal(res.git.ok, true)
    assert.match(res.git.output, /^git version /)
    // claude may be missing on a machine; the probe must still answer.
    assert.equal(typeof res.claude.ok, 'boolean')
    assert.equal(typeof res.claude.output, 'string')
    assert.equal(res.cwd, repo.dir)
  } finally {
    await worker.deactivate()
  }
})

test('probe runs the git command from the command id too', async () => {
  const repo = makeRepo()
  const { worker } = await mountOn(repo.dir)
  try {
    const out = await worker.command('changes-panel.probe')
    assert.match(String(out), /git version/)
  } finally {
    await worker.deactivate()
  }
})
