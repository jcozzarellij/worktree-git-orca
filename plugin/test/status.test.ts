import { afterEach, assert, test } from 'orca/testing'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTemps, cloneRemote, makeBareRemote, makeRepo, makeWorktree, mountOn, mountWithWorkspaces, tempDir } from './helpers.ts'

afterEach(cleanupTemps)

/** Path, status and rename origin only, sorted by path. */
const brief = (files: any[]) => [...files]
  .map(({ path, origPath, status }) => (origPath === undefined ? { path, status } : { path, origPath, status }))
  .sort((a, b) => a.path.localeCompare(b.path))
const byPath = brief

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

  assert.deepEqual(brief(res.files),[{ path: 'kept.txt', status: '?' }])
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
    assert.deepEqual(brief(a.files),[{ path: 'only-in-worktree.txt', status: '?' }])
    const b: any = await second.worker.request('status', {})
    assert.equal(b.workspace.id, 'main')
    assert.deepEqual(brief(b.files),[{ path: 'only-in-main.txt', status: '?' }])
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
    assert.deepEqual(brief(res.files),[{ path: 'x.txt', status: '?' }])
  } finally {
    await worker.deactivate()
  }
})

test('status outside a git repo fails with a readable notice and the command', async () => {
  const dir = tempDir('plain')

  const res = await statusOf(dir)

  assert.equal(res.ok, false)
  assert.match(res.error, /not a git repository/i)
  // Every git command of a workspace starts by finding its repository root.
  assert.match(res.command, /^git .*rev-parse --show-toplevel/)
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
    assert.deepEqual(brief(res.files),[])
    assert.equal(res.workspace.path, repo.dir)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

// ── Line counts, branch and changelists (ticket #3) ──

const stateFile = (repo: { git: (...a: string[]) => string }) =>
  join(repo.git('rev-parse', '--absolute-git-dir').trim(), 'orca-changelists.json')

test('status reports added and deleted lines of each versioned file', async () => {
  const repo = makeRepo({ 'a.txt': '1\n2\n3\n', 'gone.txt': 'x\ny\n', 'old.txt': 'same content\nline 2\nline 3\nline 4\n' })
  repo.write('a.txt', '1\nchanged\n3\nnew\n')
  repo.remove('gone.txt')
  repo.write('added.txt', 'n1\nn2\n')
  repo.git('add', 'added.txt')
  repo.git('mv', 'old.txt', 'moved.txt')
  repo.write('moved.txt', 'same content\nline 2\nline 3\nline 4\nline 5\n')
  repo.write('untracked.txt', 'u\n')

  const res = await statusOf(repo.dir)

  const counts = Object.fromEntries(res.files.map((f: any) => [f.path, [f.additions, f.deletions]]))
  assert.deepEqual(counts, {
    'a.txt': [2, 1],
    'gone.txt': [0, 2],
    'added.txt': [2, 0],
    'moved.txt': [1, 0],
    'untracked.txt': [null, null]
  })
})

test('status reports binary files with unknown line counts', async () => {
  const repo = makeRepo()
  repo.write('img.bin', 'a\0b\0c')
  repo.git('add', 'img.bin')

  const res = await statusOf(repo.dir)

  assert.deepEqual(res.files.map((f: any) => [f.path, f.additions, f.deletions]), [['img.bin', null, null]])
})

test('status reports the branch and how far it is from its upstream', async () => {
  const repo = makeRepo()
  const remote = makeBareRemote(repo)
  repo.write('local.txt', 'l\n')
  repo.commitAll('local')
  const other = cloneRemote(remote)
  other.write('remote.txt', 'r\n')
  other.commitAll('remote')
  other.git('push', '-q', 'origin', 'main')
  repo.git('fetch', '-q', 'origin')

  const res = await statusOf(repo.dir)

  assert.deepEqual(res.branch, { name: 'main', upstream: 'origin/main', ahead: 1, behind: 1 })
})

test('status without an upstream reports the branch with nothing ahead or behind', async () => {
  const repo = makeRepo()
  const res = await statusOf(repo.dir)
  assert.deepEqual(res.branch, { name: 'main', upstream: null, ahead: 0, behind: 0 })
})

test('first status creates the changelist state in the git-dir with "Changes" active', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  repo.write('n.txt', 'n\n')

  const res = await statusOf(repo.dir)

  assert.equal(res.ok, true)
  assert.deepEqual(res.changelists.map((c: any) => c.name), ['Changes'])
  assert.equal(res.activeId, res.changelists[0].id)
  const byFile = Object.fromEntries(res.files.map((f: any) => [f.path, f.changelistId]))
  assert.deepEqual(byFile, { 'a.txt': res.activeId, 'n.txt': null })
  assert.deepEqual(res.checked, ['a.txt'])

  assert.ok(existsSync(stateFile(repo)), 'state file in the git-dir')
  const disk = JSON.parse(readFileSync(stateFile(repo), 'utf8'))
  assert.equal(disk.version, 1)
  assert.equal(disk.activeId, res.activeId)
  assert.deepEqual(disk.assignments, { 'a.txt': res.activeId })
  assert.deepEqual(disk.checked, ['a.txt'])
})

test('the changelist state never shows up as a change of the repo', async () => {
  const repo = makeRepo()
  await statusOf(repo.dir)
  const again = await statusOf(repo.dir)
  assert.deepEqual(again.files, [])
  assert.equal(repo.git('status', '--porcelain'), '')
})

test('status keeps the changelists saved in the git-dir across calls', async () => {
  const repo = makeRepo({ 'local.cfg': 'x\n', 'a.txt': 'a\n' })
  writeFileSync(stateFile(repo), JSON.stringify({
    version: 1,
    activeId: 'changes',
    changelists: [
      { id: 'changes', name: 'Changes', description: '' },
      { id: 'nosubir', name: 'NO SUBIR', description: 'config local' },
      { id: 'vacia', name: 'Vacía', description: '' }
    ],
    assignments: { 'local.cfg': 'nosubir', 'clean.txt': 'changes' },
    checked: ['clean.txt']
  }))
  repo.write('local.cfg', 'y\n')
  repo.write('a.txt', 'b\n')

  const res = await statusOf(repo.dir)

  assert.deepEqual(res.changelists.map((c: any) => c.name), ['Changes', 'NO SUBIR', 'Vacía'])
  const byFile = Object.fromEntries(res.files.map((f: any) => [f.path, f.changelistId]))
  assert.deepEqual(byFile, { 'a.txt': 'changes', 'local.cfg': 'nosubir' })
  assert.deepEqual(res.checked, ['a.txt'])
  const disk = JSON.parse(readFileSync(stateFile(repo), 'utf8'))
  assert.deepEqual(disk.assignments, { 'a.txt': 'changes', 'local.cfg': 'nosubir' })
})

test('a corrupt changelist state is set aside and recreated', async () => {
  const repo = makeRepo()
  writeFileSync(stateFile(repo), '{ not json')

  const res = await statusOf(repo.dir)

  assert.equal(res.ok, true)
  assert.deepEqual(res.changelists.map((c: any) => c.name), ['Changes'])
  assert.equal(readFileSync(stateFile(repo) + '.bak', 'utf8'), '{ not json')
})

test('each worktree of a repo keeps its own changelist state', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  const wt = makeWorktree(repo, 'feature')
  wt.write('a.txt', 'changed in worktree\n')

  const res = await statusOf(wt.dir)

  assert.equal(res.ok, true)
  assert.notEqual(stateFile(wt), stateFile(repo))
  assert.ok(existsSync(stateFile(wt)), 'state in the worktree git-dir')
  assert.ok(!existsSync(stateFile(repo)), 'main checkout untouched')
  assert.deepEqual(JSON.parse(readFileSync(stateFile(wt), 'utf8')).assignments, { 'a.txt': 'changes' })
})
