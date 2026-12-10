import { afterEach, assert, test } from 'orca/testing'
import { cleanupTemps, cloneRemote, makeBareRemote, makeRepo, mountOn } from './helpers.ts'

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

test('fetch brings new remote commits and returns the branch with ↓ updated', async () => {
  const repo = makeRepo()
  const remote = makeBareRemote(repo)
  const other = cloneRemote(remote)
  other.write('remoto.txt', 'r\n')
  other.commitAll('feat: remote')
  other.git('push', '-q')

  const res = await call(repo.dir, 'fetch')

  assert.equal(res.ok, true)
  assert.deepEqual(res.branch, { name: 'main', upstream: 'origin/main', ahead: 0, behind: 1 })
})

/** `repo` with a bare origin that already has one commit `repo` lacks. */
function repoBehindRemote() {
  const repo = makeRepo()
  const remote = makeBareRemote(repo)
  const other = cloneRemote(remote)
  other.write('remoto.txt', 'r\n')
  other.commitAll('feat: remote')
  other.git('push', '-q')
  return { repo, remote, other }
}

test('pull fast-forwards to the remote and returns ↓ back to 0', async () => {
  const { repo } = repoBehindRemote()

  const res = await call(repo.dir, 'pull')

  assert.equal(res.ok, true)
  assert.deepEqual(res.branch, { name: 'main', upstream: 'origin/main', ahead: 0, behind: 0 })
  assert.equal(repo.git('log', '-1', '--format=%s').trim(), 'feat: remote')
})

test('pull on a diverged branch fails with a clear notice and merges nothing', async () => {
  const { repo } = repoBehindRemote()
  repo.write('local.txt', 'l\n')
  repo.commitAll('feat: local')
  const head = repo.git('rev-parse', 'HEAD')

  const res = await call(repo.dir, 'pull')

  assert.equal(res.ok, false)
  assert.match(res.error, /divergi/i)
  assert.match(res.command, /pull --ff-only/)
  assert.equal(repo.git('rev-parse', 'HEAD'), head)
  assert.equal(repo.git('status', '--porcelain'), '')
})

test('push of a branch without upstream creates it on origin and tracks it', async () => {
  const repo = makeRepo()
  const remote = makeBareRemote(repo)
  repo.git('switch', '-q', '-c', 'feature/ñandú')
  repo.write('a.txt', 'a\n')
  repo.commitAll('feat: a')

  const res = await call(repo.dir, 'push')

  assert.equal(res.ok, true)
  assert.deepEqual(res.branch, { name: 'feature/ñandú', upstream: 'origin/feature/ñandú', ahead: 0, behind: 0 })
  const other = cloneRemote(remote)
  assert.equal(other.git('log', '-1', '--format=%s', 'origin/feature/ñandú').trim(), 'feat: a')
})

test('push of a branch with upstream sends the new commits and ↑ goes back to 0', async () => {
  const repo = makeRepo()
  const remote = makeBareRemote(repo)
  repo.write('a.txt', 'a\n')
  repo.commitAll('feat: a')

  const res = await call(repo.dir, 'push')

  assert.equal(res.ok, true)
  assert.deepEqual(res.branch, { name: 'main', upstream: 'origin/main', ahead: 0, behind: 0 })
  assert.equal(cloneRemote(remote).git('log', '-1', '--format=%s').trim(), 'feat: a')
})

test('push fetches first and, when the remote has commits the branch lacks, pushes nothing and says how many', async () => {
  const { repo, remote } = repoBehindRemote()
  repo.write('local.txt', 'l\n')
  repo.commitAll('feat: local')

  const res = await call(repo.dir, 'push')

  assert.equal(res.ok, false)
  assert.equal(res.incoming, 1)
  assert.match(res.error, /Pull/)
  assert.deepEqual(res.branch, { name: 'main', upstream: 'origin/main', ahead: 1, behind: 1 })
  assert.equal(cloneRemote(remote).git('log', '-1', '--format=%s').trim(), 'feat: remote')
})

test('push fetches the remote of the branch upstream, not always origin', async () => {
  const repo = makeRepo()
  const remote = makeBareRemote(repo)
  repo.git('remote', 'rename', 'origin', 'gitlab')
  const other = cloneRemote(remote)
  other.write('remoto.txt', 'r\n')
  other.commitAll('feat: remote')
  other.git('push', '-q')
  repo.write('local.txt', 'l\n')
  repo.commitAll('feat: local')

  const res = await call(repo.dir, 'push')

  assert.equal(res.ok, false)
  assert.equal(res.incoming, 1)
  assert.equal(res.branch.upstream, 'gitlab/main')
})
