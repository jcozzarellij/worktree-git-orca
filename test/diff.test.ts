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

/** [kind, text] of the content lines (hunk headers dropped). */
const body = (res: any) => res.lines.filter((l: any) => l.kind !== 'hunk').map((l: any) => [l.kind, l.text])

test('diff of a modified file against HEAD, staged and unstaged changes together', async () => {
  const repo = makeRepo({ 'src/app.ts': 'uno\ndos\ntres\n' })
  repo.write('src/app.ts', 'uno\nDOS\ntres\n')
  repo.git('add', 'src/app.ts')
  repo.write('src/app.ts', 'uno\nDOS\ntres\ncuatro\n')

  const res = await call(repo.dir, 'diff', { path: 'src/app.ts' })

  assert.equal(res.ok, true)
  assert.equal(res.path, 'src/app.ts')
  assert.equal(res.status, 'M')
  assert.equal(res.binary, false)
  assert.deepEqual(body(res), [['ctx', 'uno'], ['del', 'dos'], ['add', 'DOS'], ['ctx', 'tres'], ['add', 'cuatro']])
  assert.equal(res.additions, 2)
  assert.equal(res.deletions, 1)
})

test('diff of an unversioned file with spaces and accents in its path shows every line as added', async () => {
  const repo = makeRepo()
  repo.write('notas de diseño/año 1.txt', 'hola\nadiós\n')

  const res = await call(repo.dir, 'diff', { path: 'notas de diseño/año 1.txt' })

  assert.equal(res.ok, true)
  assert.equal(res.status, '?')
  assert.deepEqual(body(res), [['add', 'hola'], ['add', 'adiós']])
  assert.deepEqual(res.lines.slice(1).map((l: any) => l.newNo), [1, 2])
})

test('diff of a file added to the index', async () => {
  const repo = makeRepo()
  repo.write('nuevo módulo.py', 'x = 1\n')
  repo.git('add', 'nuevo módulo.py')

  const res = await call(repo.dir, 'diff', { path: 'nuevo módulo.py' })

  assert.equal(res.status, 'A')
  assert.deepEqual(body(res), [['add', 'x = 1']])
})

test('diff of a deleted file shows every line as removed', async () => {
  const repo = makeRepo({ 'viejo archivo.txt': 'a\nb\n' })
  repo.remove('viejo archivo.txt')

  const res = await call(repo.dir, 'diff', { path: 'viejo archivo.txt' })

  assert.equal(res.status, 'D')
  assert.deepEqual(body(res), [['del', 'a'], ['del', 'b']])
  assert.deepEqual(res.lines.slice(1).map((l: any) => l.oldNo), [1, 2])
})

test('diff of a renamed file reports both paths and only the edited lines', async () => {
  const repo = makeRepo({ 'docs/guía vieja.md': 'uno\ndos\ntres\ncuatro\ncinco\n' })
  repo.git('mv', 'docs/guía vieja.md', 'docs/guía nueva.md')
  repo.write('docs/guía nueva.md', 'uno\ndos\ntres\ncuatro\nCINCO\n')
  repo.git('add', 'docs/guía nueva.md')

  const res = await call(repo.dir, 'diff', { path: 'docs/guía nueva.md' })

  assert.equal(res.status, 'R')
  assert.equal(res.path, 'docs/guía nueva.md')
  assert.equal(res.origPath, 'docs/guía vieja.md')
  assert.deepEqual(body(res).filter(([k]: string[]) => k !== 'ctx'), [['del', 'cinco'], ['add', 'CINCO']])
})

test('diff of a binary file says so instead of listing lines', async () => {
  const repo = makeRepo()
  repo.write('img.bin', 'a\u0000b')

  const res = await call(repo.dir, 'diff', { path: 'img.bin' })

  assert.equal(res.ok, true)
  assert.equal(res.binary, true)
  assert.deepEqual(res.lines, [])
})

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

test('without a configured difftool, diff says so and openDifftool refuses', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')

  await withoutGlobalConfig(async () => {
    assert.equal((await call(repo.dir, 'diff', { path: 'a.txt' })).hasDifftool, false)
    const res = await call(repo.dir, 'openDifftool', { path: 'a.txt' })
    assert.equal(res.ok, false)
    assert.match(res.error, /difftool/)
  })
})

test('with a configured difftool, diff reports it and openDifftool opens it on the file', async () => {
  const repo = makeRepo({ 'mi carpeta/señal.txt': 'a\n' })
  repo.write('mi carpeta/señal.txt', 'nuevo\n')
  configureFakeDifftool(repo)

  assert.equal((await call(repo.dir, 'diff', { path: 'mi carpeta/señal.txt' })).hasDifftool, true)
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

test('diff of a file without local changes fails with a notice', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })

  const res = await call(repo.dir, 'diff', { path: 'a.txt' })

  assert.equal(res.ok, false)
  assert.match(res.error, /a\.txt/)
})
