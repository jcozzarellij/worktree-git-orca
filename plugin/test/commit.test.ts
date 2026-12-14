import { afterEach, assert, test } from 'orca/testing'
import { cleanupTemps, cloneRemote, makeBareRemote, makeRepo, mountOn, type Repo } from './helpers.ts'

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

/** Files changed by the last commit, sorted. */
const lastCommitFiles = (repo: Repo) =>
  repo.git('-c', 'core.quotepath=false', 'show', '--name-only', '--no-renames', '--format=', 'HEAD').split('\n').filter(Boolean).sort()

const lastMessage = (repo: Repo) => repo.git('log', '-1', '--format=%B').trim()

/** Paths in the index that differ from HEAD. */
const staged = (repo: Repo) =>
  repo.git('-c', 'core.quotepath=false', 'diff', '--cached', '--name-only').split('\n').filter(Boolean).sort()

test('commit includes exactly the checked files, not other files staged from the terminal', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('b.txt', 'b2\n')
  repo.write('c.txt', 'c2\n')
  await call(repo.dir, 'setChecked', { paths: ['b.txt'], checked: false })
  await call(repo.dir, 'setChecked', { paths: ['c.txt'], checked: false })
  repo.git('add', 'b.txt')

  const res = await call(repo.dir, 'commit', { message: 'feat: only a' })

  assert.equal(res.ok, true)
  assert.deepEqual(lastCommitFiles(repo), ['a.txt'])
  assert.equal(lastMessage(repo), 'feat: only a')
  assert.deepEqual(res.files, ['a.txt'])
  assert.match(res.hash, /^[0-9a-f]{7,}$/)
  // What was staged from the terminal is still staged, untouched.
  assert.deepEqual(staged(repo), ['b.txt'])
  const status = await call(repo.dir, 'status')
  assert.deepEqual(status.files.map((f: any) => f.path).sort(), ['b.txt', 'c.txt'])
  assert.deepEqual(status.checked, [])
})

test('commit without checked files fails with a clear notice and commits nothing', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('nuevo.txt', 'n\n')
  repo.git('add', 'nuevo.txt')
  await call(repo.dir, 'setChecked', { paths: ['a.txt', 'nuevo.txt'], checked: false })
  const head = repo.git('rev-parse', 'HEAD')

  const res = await call(repo.dir, 'commit', { message: 'feat: nothing' })

  assert.equal(res.ok, false)
  assert.match(res.error, /no hay archivos marcados/i)
  assert.equal(repo.git('rev-parse', 'HEAD'), head)
})

test('commit without a message fails with a clear notice and commits nothing', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'a2\n')
  const head = repo.git('rev-parse', 'HEAD')

  const res = await call(repo.dir, 'commit', { message: '  \n ' })

  assert.equal(res.ok, false)
  assert.match(res.error, /mensaje/i)
  assert.equal(repo.git('rev-parse', 'HEAD'), head)
  assert.deepEqual((await call(repo.dir, 'status')).checked, ['a.txt'])
})

test('commit keeps a multi-line message', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'a2\n')

  await call(repo.dir, 'commit', { message: 'fix: título\n\nCuerpo con "comillas" y ñ.\n' })

  assert.equal(lastMessage(repo), 'fix: título\n\nCuerpo con "comillas" y ñ.')
})

test('a failing commit hook is reported as a notice and keeps the selection', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('.git/hooks/pre-commit', '#!/bin/sh\necho "hook dice no" >&2\nexit 1\n')

  const res = await call(repo.dir, 'commit', { message: 'feat: x' })

  assert.equal(res.ok, false)
  assert.match(res.error, /hook dice no/)
  assert.match(res.command, /commit --only/)
  assert.deepEqual((await call(repo.dir, 'status')).checked, ['a.txt'])
})

test('a failed commit puts checked unversioned files back in Unversioned Files (ADR-0001)', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('nuevo ñ.txt', 'n\n')
  repo.write('.git/hooks/pre-commit', '#!/bin/sh\necho "hook dice no" >&2\nexit 1\n')
  await call(repo.dir, 'setChecked', { paths: ['nuevo ñ.txt'], checked: true })

  const res = await call(repo.dir, 'commit', { message: 'feat: x' })

  assert.equal(res.ok, false)
  assert.match(res.error, /hook dice no/)
  assert.deepEqual(staged(repo), [])
  const status = await call(repo.dir, 'status')
  assert.deepEqual(status.files.map((f: any) => [f.path, f.status]), [['a.txt', 'M'], ['nuevo ñ.txt', '?']])
  assert.deepEqual(status.checked, ['a.txt', 'nuevo ñ.txt'])
})

test('commit adds checked unversioned files and leaves unchecked ones unversioned', async () => {
  const repo = makeRepo()
  repo.write('carpeta nueva/señal ñandú.txt', 'n\n')
  repo.write('otro.txt', 'o\n')
  await call(repo.dir, 'setChecked', { paths: ['carpeta nueva/señal ñandú.txt'], checked: true })

  const res = await call(repo.dir, 'commit', { message: 'feat: add señal' })

  assert.equal(res.ok, true)
  assert.deepEqual(lastCommitFiles(repo), ['carpeta nueva/señal ñandú.txt'])
  const status = await call(repo.dir, 'status')
  assert.deepEqual(status.files.map((f: any) => [f.path, f.status]), [['otro.txt', '?']])
})

const commitCount = (repo: Repo) => Number(repo.git('rev-list', '--count', 'HEAD').trim())

test('amend with a message rewrites the last commit with the checked files and the new message', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('b.txt', 'b\n')
  repo.commitAll('feat: b')
  repo.write('a.txt', 'a2\n')

  const res = await call(repo.dir, 'commit', { message: 'feat: a y b', amend: true })

  assert.equal(res.ok, true)
  assert.equal(commitCount(repo), 2)
  assert.deepEqual(lastCommitFiles(repo), ['a.txt', 'b.txt'])
  assert.equal(lastMessage(repo), 'feat: a y b')
  assert.deepEqual((await call(repo.dir, 'status')).files, [])
})

test('amend with an empty message keeps the previous message', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('b.txt', 'b\n')
  repo.commitAll('feat: b\n\ncuerpo ñ')
  repo.write('a.txt', 'a2\n')

  const res = await call(repo.dir, 'commit', { message: '', amend: true })

  assert.equal(res.ok, true)
  assert.equal(commitCount(repo), 2)
  assert.deepEqual(lastCommitFiles(repo), ['a.txt', 'b.txt'])
  assert.equal(lastMessage(repo), 'feat: b\n\ncuerpo ñ')
})

test('amend without checked files only changes the message, leaving the index alone', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('c.txt', 'c\n')
  repo.commitAll('feat: c')
  repo.write('a.txt', 'a2\n')
  repo.write('b.txt', 'b2\n')
  repo.git('add', 'b.txt')
  await call(repo.dir, 'setChecked', { paths: ['a.txt', 'b.txt'], checked: false })

  const res = await call(repo.dir, 'commit', { message: 'feat: c renombrado', amend: true })

  assert.equal(res.ok, true)
  assert.equal(commitCount(repo), 2)
  assert.deepEqual(lastCommitFiles(repo), ['c.txt'])
  assert.equal(lastMessage(repo), 'feat: c renombrado')
  assert.deepEqual(res.files, [])
  assert.deepEqual(staged(repo), ['b.txt'])
})

test('amend without checked files and without a message fails and changes nothing', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  const head = repo.git('rev-parse', 'HEAD')

  const res = await call(repo.dir, 'commit', { message: '', amend: true })

  assert.equal(res.ok, false)
  assert.equal(repo.git('rev-parse', 'HEAD'), head)
})

test('commit returns the branch with ↑ updated', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  makeBareRemote(repo)
  repo.write('a.txt', 'a2\n')

  const res = await call(repo.dir, 'commit', { message: 'feat: a' })

  assert.equal(res.ok, true)
  assert.deepEqual(res.branch, { name: 'main', upstream: 'origin/main', ahead: 1, behind: 0 })
})

test('commit and push on a branch without upstream commits, creates the upstream and pushes', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  const remote = makeBareRemote(repo)
  repo.git('switch', '-q', '-c', 'feature')
  repo.write('a.txt', 'a2\n')

  const res = await call(repo.dir, 'commit', { message: 'feat: a', push: true })

  assert.equal(res.ok, true)
  assert.deepEqual(res.branch, { name: 'feature', upstream: 'origin/feature', ahead: 0, behind: 0 })
  assert.equal(cloneRemote(remote).git('log', '-1', '--format=%s', 'origin/feature').trim(), 'feat: a')
})

test('commit and push behind the remote keeps the commit, pushes nothing and reports the incoming commits', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  const remote = makeBareRemote(repo)
  const other = cloneRemote(remote)
  other.write('r.txt', 'r\n')
  other.commitAll('feat: remote')
  other.git('push', '-q')
  repo.write('a.txt', 'a2\n')

  const res = await call(repo.dir, 'commit', { message: 'feat: local', push: true })

  assert.equal(res.ok, false)
  assert.match(res.error, /commit .*creado/i)
  assert.match(res.error, /Pull/)
  assert.equal(res.incoming, 1)
  // The panel needs to know the commit exists: it clears the message and offers a push-only retry.
  assert.match(res.pushFailed.hash, /^[0-9a-f]{7,}$/)
  assert.deepEqual(res.pushFailed.files, ['a.txt'])
  assert.deepEqual(res.pushFailed.branch, { name: 'main', upstream: 'origin/main', ahead: 1, behind: 1 })
  assert.equal(lastMessage(repo), 'feat: local')
  assert.deepEqual((await call(repo.dir, 'status')).files, [])
  assert.equal(cloneRemote(remote).git('log', '-1', '--format=%s').trim(), 'feat: remote')
})

test('commit handles deleted and renamed files and paths with glob characters', async () => {
  // As a glob, "[x].txt" would also match "x.txt", which is not checked.
  const repo = makeRepo({ 'gone.txt': 'g\n', 'old name.txt': 'same\nline\nline\n', '[x].txt': '1\n', 'x.txt': '2\n' })
  repo.remove('gone.txt')
  repo.git('mv', 'old name.txt', 'new name.txt')
  repo.write('[x].txt', '1b\n')
  repo.write('x.txt', '2b\n')
  await call(repo.dir, 'setChecked', { paths: ['x.txt'], checked: false })

  const res = await call(repo.dir, 'commit', { message: 'chore: tidy' })

  assert.equal(res.ok, true)
  assert.deepEqual(lastCommitFiles(repo), ['[x].txt', 'gone.txt', 'new name.txt', 'old name.txt'])
  const tree = repo.git('ls-tree', '--name-only', 'HEAD').split('\n').filter(Boolean).sort()
  assert.deepEqual(tree, ['[x].txt', 'new name.txt', 'x.txt'])
  const status = await call(repo.dir, 'status')
  assert.deepEqual(status.files.map((f: any) => f.path), ['x.txt'])
})

test('lastCommitMessage gives the full message of the last commit, for Amend to prefill', async () => {
  const repo = makeRepo()
  repo.write('a.txt', 'a\n')
  repo.git('add', 'a.txt')
  repo.git('commit', '-q', '-m', 'feat: añade a', '-m', 'Cuerpo con detalle.')

  const res = await call(repo.dir, 'lastCommitMessage')

  assert.deepEqual(res, { ok: true, message: 'feat: añade a\n\nCuerpo con detalle.' })
})

test('lastCommitMessage in a repo without commits gives null', async () => {
  const repo = makeRepo()
  repo.git('checkout', '-q', '--orphan', 'vacia')

  assert.deepEqual(await call(repo.dir, 'lastCommitMessage'), { ok: true, message: null })
})

test('recentCommitMessages gives full messages, newest first, without merges or repeats', async () => {
  const repo = makeRepo()
  repo.git('commit', '-q', '--allow-empty', '-m', 'feat: a', '-m', 'Cuerpo con detalle.')
  repo.git('checkout', '-q', '-b', 'lado')
  repo.commitAll('fix: repetido')
  repo.git('checkout', '-q', 'main')
  repo.git('merge', '-q', '--no-ff', '-m', 'Merge lado', 'lado')
  repo.commitAll('fix: repetido')

  const res = await call(repo.dir, 'recentCommitMessages')

  assert.deepEqual(res, { ok: true, messages: ['fix: repetido', 'feat: a\n\nCuerpo con detalle.', 'initial'] })
})

test('recentCommitMessages stops at ten', async () => {
  const repo = makeRepo()
  for (let i = 1; i <= 11; i++) repo.commitAll(`chore: ${i}`)

  const res = await call(repo.dir, 'recentCommitMessages')

  assert.deepEqual(res.messages, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((i) => `chore: ${i}`))
})

test('recentCommitMessages in a repo without commits gives an empty list', async () => {
  const repo = makeRepo()
  repo.git('checkout', '-q', '--orphan', 'vacia')

  assert.deepEqual(await call(repo.dir, 'recentCommitMessages'), { ok: true, messages: [] })
})
