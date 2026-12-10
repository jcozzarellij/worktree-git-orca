// pendingCommits: the commits the branch would push (Por subir) and the ones
// the remote has that it lacks (Por bajar), as the panel's section lists them.
import { afterEach, assert, test } from 'orca/testing'
import { cleanupTemps, cloneRemote, makeBareRemote, makeRepo, mountOn } from './helpers.ts'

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

test('commitDiff returns one file\'s unified diff in that commit', async () => {
  const repo = makeRepo({ 'a b.txt': 'uno\ndos\n', 'otro.txt': 'o\n' })
  repo.write('a b.txt', 'uno\nDOS\n')
  repo.write('otro.txt', 'p\n')
  repo.commitAll('fix: dos')

  const res = await call(repo.dir, 'commitDiff', { hash: repo.git('rev-parse', 'HEAD').trim(), path: 'a b.txt' })

  assert.equal(res.ok, true)
  assert.equal(res.binary, false)
  assert.match(res.patch, /^@@ -1,2 \+1,2 @@\n uno\n-dos\n\+DOS\n$/m)
  assert.ok(!res.patch.includes('otro'), 'only the file asked for')
})

test('commitDiff of a binary file says so instead of a patch', async () => {
  const repo = makeRepo()
  repo.write('img.bin', 'a\0b\0c')
  repo.commitAll('feat: binario')

  const res = await call(repo.dir, 'commitDiff', { hash: repo.git('rev-parse', 'HEAD').trim(), path: 'img.bin' })

  assert.equal(res.ok, true)
  assert.equal(res.binary, true)
})

test('commitFiles of an unknown commit is a readable failure', async () => {
  const repo = makeRepo()

  const res = await call(repo.dir, 'commitFiles', { hash: 'deadbeef' })

  assert.equal(res.ok, false)
  assert.ok(res.error)
})
