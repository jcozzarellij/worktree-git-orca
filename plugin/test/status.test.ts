import { afterEach, assert, test } from 'orca/testing'
import { cleanupTemps, makeBareRemote, makeRepo, makeWorktree, mountOn, mountWithWorkspaces, tempDir } from './helpers.ts'

afterEach(cleanupTemps)

const byPath = (files: any[]) => [...files].sort((a, b) => a.path.localeCompare(b.path))

async function statusOf(dir: string): Promise<any> {
  const { worker } = await mountOn(dir)
  try {
    const res: any = await worker.request('status', {})
    assert.deepEqual(worker.refusals, [])
    return res
  } finally {
    await worker.deactivate()
  }
}

test('status lists added, modified, deleted, renamed and unversioned files', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'old.txt': 'same content\nline 2\nline 3\n' })
  repo.write('a.txt', 'a changed\n')
  repo.remove('b.txt')
  repo.write('new.txt', 'nuevo\n')
  repo.git('add', 'new.txt')
  repo.git('mv', 'old.txt', 'moved.txt')
  repo.write('src/deep/untracked.txt', 'u\n')

  const res = await statusOf(repo.dir)

  assert.equal(res.ok, true)
  assert.deepEqual(byPath(res.files), [
    { path: 'a.txt', status: 'M' },
    { path: 'b.txt', status: 'D' },
    { path: 'moved.txt', origPath: 'old.txt', status: 'R' },
    { path: 'new.txt', status: 'A' },
    { path: 'src/deep/untracked.txt', status: '?' }
  ])
})

test('status keeps paths with spaces, accents and ñ intact', async () => {
  const repo = makeRepo({ 'carpeta con espacios/canción.txt': 'la\n' })
  repo.write('carpeta con espacios/canción.txt', 'la la\n')
  repo.write('año nuevo/señal ñandú.md', 'x\n')
  repo.write('~tilde~ & (Ñ) ÁÉÍÓÚ.txt', 'q\n')

  const res = await statusOf(repo.dir)

  assert.equal(res.ok, true)
  assert.deepEqual(byPath(res.files), byPath([
    { path: 'carpeta con espacios/canción.txt', status: 'M' },
    { path: 'año nuevo/señal ñandú.md', status: '?' },
    { path: '~tilde~ & (Ñ) ÁÉÍÓÚ.txt', status: '?' }
  ]))
})

test('status does not list files ignored by git', async () => {
  const repo = makeRepo({ '.gitignore': '*.log\n' })
  repo.write('debug.log', 'x\n')
  repo.write('kept.txt', 'x\n')

  const res = await statusOf(repo.dir)

  assert.deepEqual(res.files, [{ path: 'kept.txt', status: '?' }])
})

test('status reads the focused workspace and follows focus changes', async () => {
  const repo = makeRepo()
  makeBareRemote(repo)
  const wt = makeWorktree(repo, 'feature')
  repo.write('only-in-main.txt', 'm\n')
  wt.write('only-in-worktree.txt', 'w\n')
  const workspaces = [{ id: 'main', path: repo.dir }, { id: 'wt', path: wt.dir }]

  const first = await mountWithWorkspaces(workspaces, 'wt')
  const second = await mountWithWorkspaces(workspaces, 'main')
  try {
    const a: any = await first.worker.request('status', {})
    assert.equal(a.workspace.id, 'wt')
    assert.deepEqual(a.files, [{ path: 'only-in-worktree.txt', status: '?' }])
    const b: any = await second.worker.request('status', {})
    assert.equal(b.workspace.id, 'main')
    assert.deepEqual(b.files, [{ path: 'only-in-main.txt', status: '?' }])
  } finally {
    await first.worker.deactivate()
    await second.worker.deactivate()
  }
})

test('status uses the workspace named by the panel over the focused one', async () => {
  const repo = makeRepo()
  const other = makeRepo()
  other.write('x.txt', 'x\n')
  const { worker } = await mountWithWorkspaces([{ id: 'a', path: repo.dir }, { id: 'b', path: other.dir }], 'a')
  try {
    const res: any = await worker.request('status', { workspaceId: 'b' })
    assert.equal(res.workspace.path, other.dir)
    assert.deepEqual(res.files, [{ path: 'x.txt', status: '?' }])
  } finally {
    await worker.deactivate()
  }
})

test('status outside a git repo fails with a readable notice and the command', async () => {
  const dir = tempDir('plain')

  const res = await statusOf(dir)

  assert.equal(res.ok, false)
  assert.match(res.error, /not a git repository/i)
  assert.match(res.command, /^git .*status --porcelain=v2 -z --untracked-files=all$/)
})

test('status without a focused workspace fails with a readable notice', async () => {
  const { worker } = await mountWithWorkspaces([], null)
  try {
    const res: any = await worker.request('status', {})
    assert.equal(res.ok, false)
    assert.match(res.error, /workspace/i)
  } finally {
    await worker.deactivate()
  }
})

test('status refuses remote (WSL/SSH) workspaces', async () => {
  const { worker } = await mountWithWorkspaces([{ id: 'r', path: '/home/me/repo', hostId: 'ssh-box' }], 'r')
  try {
    const res: any = await worker.request('status', {})
    assert.equal(res.ok, false)
    assert.match(res.error, /remoto/)
  } finally {
    await worker.deactivate()
  }
})

test('status of a clean repo is ok with no files', async () => {
  const repo = makeRepo()
  const { worker } = await mountOn(repo.dir)
  try {
    const res: any = await worker.request('status', {})
    assert.equal(res.ok, true)
    assert.deepEqual(res.files, [])
    assert.equal(res.workspace.path, repo.dir)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})
