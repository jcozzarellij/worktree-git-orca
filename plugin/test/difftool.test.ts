// openDifftool: the user's configured git difftool on one changed file; status
// says whether one is configured, so the menu can offer it.
import { afterEach, assert, test } from 'orca/testing'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTemps, makeRepo, mountOn, tempDir, type Repo } from './helpers.ts'

afterEach(cleanupTemps)

/** Runs one request on a freshly mounted worker. */
async function call(dir: string, name: string, input: Record<string, unknown> = {}): Promise<any> {
  const { worker } = await mountOn(dir)
  try {
    const res: any = await worker.request(name, input as any)
    assert.deepEqual(worker.refusals, [])
    return res
  } finally {
    await worker.deactivate()
  }
}

/** Runs `fn` with no global git config, so the user's own difftool does not leak in. */
async function withoutGlobalConfig<T>(fn: () => Promise<T>): Promise<T> {
  const empty = join(tempDir('cfg'), 'gitconfig')
  writeFileSync(empty, '')
  const saved = process.env.GIT_CONFIG_GLOBAL
  process.env.GIT_CONFIG_GLOBAL = empty
  try {
    return await fn()
  } finally {
    if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL
    else process.env.GIT_CONFIG_GLOBAL = saved
  }
}

/** A difftool named "fake" that copies the new side of the file to difftool-out.txt. */
function configureFakeDifftool(repo: Repo): void {
  repo.git('config', 'diff.tool', 'fake')
  repo.git('config', 'difftool.fake.cmd', 'cat "$REMOTE" > difftool-out.txt')
}

/** What the fake difftool wrote; it runs detached, so wait for it (up to 10 s). */
async function difftoolOutput(repo: Repo): Promise<string> {
  const out = join(repo.dir, 'difftool-out.txt')
  for (let i = 0; i < 100; i++) {
    const text = existsSync(out) ? readFileSync(out, 'utf8') : ''
    if (text) return text
    await new Promise((r) => setTimeout(r, 100))
  }
  return ''
}

test('without a configured difftool, status says so and openDifftool refuses', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')

  await withoutGlobalConfig(async () => {
    assert.equal((await call(repo.dir, 'status')).difftool, false)
    const res = await call(repo.dir, 'openDifftool', { path: 'a.txt' })
    assert.equal(res.ok, false)
    assert.match(res.error, /difftool/)
  })
})

test('with a configured difftool, status reports it and openDifftool opens it on the file', async () => {
  const repo = makeRepo({ 'mi carpeta/señal.txt': 'a\n' })
  repo.write('mi carpeta/señal.txt', 'nuevo\n')
  configureFakeDifftool(repo)

  assert.equal((await call(repo.dir, 'status')).difftool, true)
  const res = await call(repo.dir, 'openDifftool', { path: 'mi carpeta/señal.txt' })

  assert.equal(res.ok, true)
  assert.equal(await difftoolOutput(repo), 'nuevo\n')
})

test('openDifftool also opens an unversioned file (against nothing)', async () => {
  const repo = makeRepo()
  repo.write('sin versionar.txt', 'hola\n')
  configureFakeDifftool(repo)

  const res = await call(repo.dir, 'openDifftool', { path: 'sin versionar.txt' })

  assert.equal(res.ok, true, res.error)
  assert.equal(await difftoolOutput(repo), 'hola\n')
})
