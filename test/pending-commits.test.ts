// pendingCommits: the commits the branch would push (Por subir) and the ones
// the remote has that it lacks (Por bajar), as the panel's section lists them.
import { afterEach, assert, test } from 'orca/testing'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DIFF_KEEP } from '../src/pending.ts'
import { cleanupTemps, cloneRemote, makeBareRemote, makeRepo, makeWorktree, mountOn, mountWithWorkspaces } from './helpers.ts'

afterEach(cleanupTemps)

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

test('a branch with upstream lists its unpushed commits newest first and the fetched remote ones', async () => {
  const repo = makeRepo()
  const remote = makeBareRemote(repo)
  const other = cloneRemote(remote)
  other.write('remoto.txt', 'r\n')
  other.commitAll('feat: remoto ñandú')
  other.git('push', '-q')
  repo.git('fetch', '-q')
  repo.write('a.txt', 'a\n')
  repo.commitAll('feat: primero')
  repo.write('b.txt', 'b\n')
  repo.commitAll('feat: segundo')

  const res = await call(repo.dir, 'pendingCommits')

  assert.equal(res.ok, true)
  assert.equal(res.upstream, 'origin/main')
  assert.deepEqual(res.outgoing.map((c: any) => c.subject), ['feat: segundo', 'feat: primero'])
  assert.deepEqual(res.incoming.map((c: any) => c.subject), ['feat: remoto ñandú'])
  const first = res.outgoing[0]
  assert.equal(first.hash, repo.git('rev-parse', 'HEAD').trim())
  assert.equal(first.short, repo.git('rev-parse', '--short', 'HEAD').trim())
  // Inside a git hook GIT_AUTHOR_NAME overrides user.name: compare with what git recorded.
  assert.equal(first.author, repo.git('log', '-1', '--format=%an').trim())
  assert.ok(!Number.isNaN(Date.parse(first.date)), 'date is ISO 8601')
})

test('a branch without upstream lists the commits that are on no remote branch', async () => {
  const repo = makeRepo()
  makeBareRemote(repo)
  repo.git('switch', '-q', '-c', 'feature')
  repo.write('a.txt', 'a\n')
  repo.commitAll('feat: local')

  const res = await call(repo.dir, 'pendingCommits')

  assert.equal(res.ok, true)
  assert.equal(res.upstream, null)
  assert.deepEqual(res.outgoing.map((c: any) => c.subject), ['feat: local'])
  assert.deepEqual(res.incoming, [])
})

test('a repository without remotes has nothing to push anywhere, so nothing is pending', async () => {
  const repo = makeRepo()
  repo.write('a.txt', 'a\n')
  repo.commitAll('feat: local')

  const res = await call(repo.dir, 'pendingCommits')

  assert.deepEqual(res, { ok: true, upstream: null, outgoing: [], incoming: [] })
})

test('a repository without commits has nothing pending', async () => {
  const repo = makeRepo()
  repo.git('checkout', '-q', '--orphan', 'vacia')
  repo.git('rm', '-rfq', '.')

  const res = await call(repo.dir, 'pendingCommits')

  assert.deepEqual(res, { ok: true, upstream: null, outgoing: [], incoming: [] })
})

test('commitFiles lists what a commit changed against its parent, renames with their old path', async () => {
  const repo = makeRepo({ 'viejo.txt': 'uno\ndos\ntres\ncuatro\n', 'borrar.txt': 'x\n', 'cambia.txt': 'a\n' })
  repo.remove('viejo.txt')
  repo.write('carpeta ñ/nuevo.txt', 'uno\ndos\ntres\ncuatro\n')
  repo.remove('borrar.txt')
  repo.write('cambia.txt', 'b\n')
  repo.write('añadido.txt', 'n\n')
  repo.commitAll('feat: varios')

  const res = await call(repo.dir, 'commitFiles', { hash: repo.git('rev-parse', 'HEAD').trim() })

  assert.equal(res.ok, true)
  assert.deepEqual(res.files, [
    { path: 'añadido.txt', status: 'A' },
    { path: 'borrar.txt', status: 'D' },
    { path: 'cambia.txt', status: 'M' },
    { path: 'carpeta ñ/nuevo.txt', origPath: 'viejo.txt', status: 'R' }
  ])
})

test('commitFiles of the first commit lists every file it added', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b/c.txt': 'c\n' })

  const res = await call(repo.dir, 'commitFiles', { hash: repo.git('rev-parse', 'HEAD').trim() })

  assert.deepEqual(res.files, [{ path: 'a.txt', status: 'A' }, { path: 'b/c.txt', status: 'A' }])
})

/** The .commitdiff document openCommitDiff wrote for `path` in HEAD of `repo` (a main worktree). */
async function diffDocument(repo: { dir: string; git: (...a: string[]) => string }, path: string): Promise<any> {
  const { res, opened } = await openCommitDiff(repo.dir, { hash: repo.git('rev-parse', 'HEAD').trim(), path })
  assert.equal(res.ok, true)
  return JSON.parse(readFileSync(join(repo.dir, opened[0].path), 'utf8'))
}

test('the diff document holds only the file asked for', async () => {
  const repo = makeRepo({ 'a b.txt': 'uno\ndos\n', 'otro.txt': 'o\n' })
  repo.write('a b.txt', 'uno\nDOS\n')
  repo.write('otro.txt', 'p\n')
  repo.commitAll('fix: dos')

  const doc = await diffDocument(repo, 'a b.txt')

  assert.match(doc.patch, /^@@ -1,2 \+1,2 @@\n uno\n-dos\n\+DOS\n$/)
  assert.ok(!doc.patch.includes('otro'), 'only the file asked for')
})

test('the diff document of a binary file says so instead of a patch', async () => {
  const repo = makeRepo()
  repo.write('img.bin', 'a\0b\0c')
  repo.commitAll('feat: binario')

  const doc = await diffDocument(repo, 'img.bin')

  assert.equal(doc.binary, true)
  assert.equal(doc.patch, '')
})

test('commitFiles of an unknown commit is a readable failure', async () => {
  const repo = makeRepo()

  const res = await call(repo.dir, 'commitFiles', { hash: 'deadbeef' })

  assert.equal(res.ok, false)
  assert.ok(res.error)
})

// ── openCommitDiff: the diff in an Orca editor tab (custom editor for .commitdiff) ──

/** Runs openCommitDiff on `dir` (workspace `id`) with editor.open answered; returns the result and the calls. */
async function openCommitDiff(dir: string, input: Record<string, unknown>, kind: 'worktree' | 'folder' = 'worktree') {
  const { worker, host } = await mountWithWorkspaces([{ id: 'wt-1', path: dir, kind }], 'wt-1')
  try {
    host.respond('editor.open', { opened: true })
    const res: any = await worker.request('openCommitDiff', input as any)
    assert.deepEqual(worker.refusals, [])
    return { res, opened: host.callsOf('editor.open') as any[] }
  } finally {
    await worker.deactivate()
  }
}

test('openCommitDiff writes the diff under .git/orca-diffs and opens it in an Orca tab', async () => {
  const repo = makeRepo({ 'src/a b.txt': 'uno\ndos\n' })
  repo.write('src/a b.txt', 'uno\nDOS\n')
  repo.commitAll('fix: dos')
  const hash = repo.git('rev-parse', 'HEAD').trim()
  const short = repo.git('rev-parse', '--short', 'HEAD').trim()

  const { res, opened } = await openCommitDiff(repo.dir, { hash, path: 'src/a b.txt' })

  assert.equal(res.ok, true)
  const rel = `.git/orca-diffs/src/${short} a b.txt.commitdiff`
  assert.deepEqual(opened, [{ workspaceId: 'wt-1', path: rel }])
  const doc = JSON.parse(readFileSync(join(repo.dir, rel), 'utf8'))
  assert.equal(doc.hash, hash)
  assert.equal(doc.short, short)
  assert.equal(doc.subject, 'fix: dos')
  assert.equal(doc.path, 'src/a b.txt')
  assert.equal(doc.binary, false)
  assert.match(doc.patch, /^@@ -1,2 \+1,2 @@\n uno\n-dos\n\+DOS\n$/)
  assert.equal(repo.git('status', '--porcelain'), '', 'nothing new for git')
})

test('in a linked worktree the diff goes to an excluded .orca-diffs folder, unseen by git', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  const wt = makeWorktree(repo)
  wt.write('a.txt', 'b\n')
  wt.commitAll('fix: b')
  const hash = wt.git('rev-parse', 'HEAD').trim()
  const short = wt.git('rev-parse', '--short', 'HEAD').trim()

  const { res, opened } = await openCommitDiff(wt.dir, { hash, path: 'a.txt' })

  assert.equal(res.ok, true)
  assert.deepEqual(opened.map((c) => c.path), [`.orca-diffs/${short} a.txt.commitdiff`])
  assert.ok(existsSync(join(wt.dir, '.orca-diffs', `${short} a.txt.commitdiff`)))
  assert.equal(wt.git('status', '--porcelain'), '', 'the folder is excluded')
  assert.equal(repo.git('status', '--porcelain'), '', 'the main worktree is untouched')
})

test('openCommitDiff keeps only the latest diffs it wrote', async () => {
  const files: Record<string, string> = {}
  for (let i = 0; i < DIFF_KEEP + 2; i++) files[`f${String(i).padStart(2, '0')}.txt`] = 'x\n'
  const repo = makeRepo(files)
  const hash = repo.git('rev-parse', 'HEAD').trim()

  for (const path of Object.keys(files)) {
    const { res } = await openCommitDiff(repo.dir, { hash, path })
    assert.equal(res.ok, true)
  }

  const left = readdirSync(join(repo.dir, '.git', 'orca-diffs'))
  assert.equal(left.length, DIFF_KEEP)
  assert.ok(left.some((n) => n.endsWith(`f${String(DIFF_KEEP + 1).padStart(2, '0')}.txt.commitdiff`)), 'the newest stays')
})
