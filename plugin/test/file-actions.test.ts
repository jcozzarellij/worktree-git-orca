// File actions (ticket #7): rollback, deleteFiles, addToVcs and openInEditor,
// through the plugin.request seam, on real repos. They verify the working
// tree, the index and the changelist state, not which git commands ran.
import { afterEach, assert, test } from 'orca/testing'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTemps, makeRepo, mountOn, mountWithWorkspaces, type Repo } from './helpers.ts'

afterEach(cleanupTemps)

/** Runs requests against a worker focused on `repo`; asserts no host refusals. */
async function session(repo: Repo) {
  const { worker, host } = await mountOn(repo.dir)
  const call = async (name: string, input: Record<string, unknown> = {}): Promise<any> => worker.request(name, input as any)
  return {
    call,
    host,
    status: () => call('status'),
    async close() {
      assert.deepEqual(worker.refusals, [])
      await worker.deactivate()
    }
  }
}

/** Runs `body` with a session and always closes it. */
async function withSession(repo: Repo, body: (s: Awaited<ReturnType<typeof session>>) => Promise<void>) {
  const s = await session(repo)
  try {
    await body(s)
  } finally {
    await s.close()
  }
}

const read = (repo: Repo, rel: string) => readFileSync(join(repo.dir, rel), 'utf8')
const exists = (repo: Repo, rel: string) => existsSync(join(repo.dir, rel))
/** Paths in the index (tracked files), sorted. */
const indexed = (repo: Repo) => repo.git('ls-files', '-z').split('\0').filter(Boolean).sort()
/** Paths whose index entry differs from HEAD. */
const staged = (repo: Repo) => repo.git('diff', '--cached', '--name-only', '-z', '--no-renames').split('\0').filter(Boolean).sort()
/** [path, status, changelist name] of every changed file in the status snapshot. */
async function changes(s: { status: () => Promise<any> }) {
  const st = await s.status()
  const names = new Map(st.changelists.map((c: any) => [c.id, c.name]))
  return st.files.map((f: any) => [f.path, f.status, f.changelistId ? names.get(f.changelistId) : null])
}

// ── Rollback ──

test('rollback restores a modified file to HEAD, in the working tree and the index', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('a.txt', 'a staged\n')
  repo.git('add', 'a.txt')
  repo.write('a.txt', 'a worktree\n')
  repo.write('b.txt', 'b2\n')
  await withSession(repo, async (s) => {
    const res = await s.call('rollback', { paths: ['a.txt'] })
    assert.equal(res.ok, true)
    assert.equal(read(repo, 'a.txt'), 'a\n')
    assert.deepEqual(staged(repo), [])
    assert.deepEqual(await changes(s), [['b.txt', 'M', 'Changes']])
  })
})

test('rollback brings back a deleted file, whether the deletion was staged or not', async () => {
  const repo = makeRepo({ 'gone.txt': 'g\n', 'rm.txt': 'r\n' })
  repo.remove('gone.txt')
  repo.git('rm', '-q', 'rm.txt')
  await withSession(repo, async (s) => {
    const res = await s.call('rollback', { paths: ['gone.txt', 'rm.txt'] })
    assert.deepEqual(res, { ok: true, paths: ['gone.txt', 'rm.txt'] })
    assert.equal(read(repo, 'gone.txt'), 'g\n')
    assert.equal(read(repo, 'rm.txt'), 'r\n')
    assert.deepEqual(indexed(repo), ['gone.txt', 'rm.txt'])
    assert.deepEqual(await changes(s), [])
  })
})

test('rollback of a rename restores the old path and removes the new one', async () => {
  const repo = makeRepo({ 'old name.txt': 'same\nline\nline\n' })
  repo.git('mv', 'old name.txt', 'new ñ.txt')
  await withSession(repo, async (s) => {
    assert.deepEqual(await changes(s), [['new ñ.txt', 'R', 'Changes']])
    const res = await s.call('rollback', { paths: ['new ñ.txt'] })
    assert.equal(res.ok, true)
    assert.equal(read(repo, 'old name.txt'), 'same\nline\nline\n')
    assert.equal(exists(repo, 'new ñ.txt'), false)
    assert.deepEqual(indexed(repo), ['old name.txt'])
    assert.deepEqual(await changes(s), [])
  })
})

test('rollback of an added file unstages it and keeps it on disk as unversioned and unchecked', async () => {
  const repo = makeRepo()
  repo.write('nuevo ñ.txt', 'n\n')
  repo.git('add', 'nuevo ñ.txt')
  repo.write('nuevo ñ.txt', 'n editado\n')
  await withSession(repo, async (s) => {
    assert.deepEqual((await s.status()).checked, ['nuevo ñ.txt'])
    const res = await s.call('rollback', { paths: ['nuevo ñ.txt'] })
    assert.deepEqual(res, { ok: true, paths: ['nuevo ñ.txt'] })
    assert.equal(read(repo, 'nuevo ñ.txt'), 'n editado\n')
    assert.deepEqual(indexed(repo), ['README.md'])
    assert.deepEqual(await changes(s), [['nuevo ñ.txt', '?', null]])
    assert.deepEqual((await s.status()).checked, [])
  })
})

test('rollback leaves unversioned and unselected files alone and keeps empty changelists', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('b.txt', 'b2\n')
  repo.write('suelto.txt', 's\n')
  await withSession(repo, async (s) => {
    const created = await s.call('changelist.create', { name: 'NO SUBIR', paths: ['a.txt'] })
    const res = await s.call('rollback', { paths: ['a.txt', 'suelto.txt', 'no-existe.txt'] })
    assert.deepEqual(res, { ok: true, paths: ['a.txt'] })
    assert.equal(read(repo, 'suelto.txt'), 's\n')
    assert.equal(read(repo, 'b.txt'), 'b2\n')
    const st = await s.status()
    assert.ok(st.changelists.some((c: any) => c.id === created.id), 'the emptied changelist still exists')
    assert.deepEqual(await changes(s), [['b.txt', 'M', 'Changes'], ['suelto.txt', '?', null]])
  })
})

test('rollback of a file with glob characters only touches that file', async () => {
  const repo = makeRepo({ '[x].txt': '1\n', 'x.txt': '2\n' })
  repo.write('[x].txt', '1b\n')
  repo.write('x.txt', '2b\n')
  await withSession(repo, async (s) => {
    await s.call('rollback', { paths: ['[x].txt'] })
    assert.equal(read(repo, '[x].txt'), '1\n')
    assert.equal(read(repo, 'x.txt'), '2b\n')
  })
})

// ── Delete ──

test('delete removes unversioned and just-added files from disk and from the panel', async () => {
  const repo = makeRepo()
  repo.write('suelto ñ.txt', 's\n')
  repo.write('añadido.txt', 'a\n')
  repo.git('add', 'añadido.txt')
  await withSession(repo, async (s) => {
    await s.call('setChecked', { paths: ['suelto ñ.txt'], checked: true })
    const res = await s.call('deleteFiles', { paths: ['suelto ñ.txt', 'añadido.txt'] })
    assert.deepEqual(res, { ok: true, paths: ['añadido.txt', 'suelto ñ.txt'] })
    assert.equal(exists(repo, 'suelto ñ.txt'), false)
    assert.equal(exists(repo, 'añadido.txt'), false)
    assert.deepEqual(indexed(repo), ['README.md'])
    assert.deepEqual(await changes(s), [])
    assert.deepEqual((await s.status()).checked, [])
  })
})

test('delete of versioned files leaves them as deleted in their changelist', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('b.txt', 'b2\n')
  await withSession(repo, async (s) => {
    await s.call('changelist.create', { name: 'NO SUBIR', paths: ['a.txt'] })
    const res = await s.call('deleteFiles', { paths: ['a.txt', 'b.txt'] })
    assert.deepEqual(res, { ok: true, paths: ['a.txt', 'b.txt'] })
    assert.equal(exists(repo, 'a.txt'), false)
    assert.equal(exists(repo, 'b.txt'), false)
    assert.deepEqual(await changes(s), [['a.txt', 'D', 'NO SUBIR'], ['b.txt', 'D', 'Changes']])
  })
})

test('delete of a renamed file leaves its old path deleted in the same changelist', async () => {
  const repo = makeRepo({ 'old.txt': 'same\nline\nline\n' })
  repo.git('mv', 'old.txt', 'new.txt')
  await withSession(repo, async (s) => {
    await s.call('changelist.create', { name: 'NO SUBIR', paths: ['new.txt'] })
    const res = await s.call('deleteFiles', { paths: ['new.txt'] })
    assert.equal(res.ok, true)
    assert.equal(exists(repo, 'new.txt'), false)
    assert.equal(exists(repo, 'old.txt'), false)
    assert.deepEqual(await changes(s), [['old.txt', 'D', 'NO SUBIR']])
  })
})

// ── Copy Path ──

test('status gives the absolute repository root, also for a folder workspace inside the repo', async () => {
  const repo = makeRepo({ 'pkg/a.ts': 'x\n' })
  const { worker } = await mountWithWorkspaces([{ id: 'folder:pkg', kind: 'folder', path: join(repo.dir, 'pkg') }], 'folder:pkg')
  try {
    const st: any = await worker.request('status')
    assert.equal(st.root, realpathSync.native(repo.dir))
  } finally {
    await worker.deactivate()
  }
})

// ── Jump to Source ──

test('openInEditor opens each file in Orca, with paths relative to the workspace root', async () => {
  const repo = makeRepo({ 'src/a b/ñ.ts': 'x\n' })
  const { worker, host } = await mountWithWorkspaces([{ id: 'wt-1', path: repo.dir }], 'wt-1')
  try {
    host.respond('editor.open', { opened: true })
    const res: any = await worker.request('openInEditor', { paths: ['src/a b/ñ.ts', 'README.md'] })
    assert.deepEqual(res, { ok: true, opened: ['src/a b/ñ.ts', 'README.md'] })
    assert.deepEqual(host.callsOf('editor.open'), [
      { workspaceId: 'wt-1', path: 'src/a b/ñ.ts' },
      { workspaceId: 'wt-1', path: 'README.md' }
    ])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('openInEditor maps repo paths into a folder workspace that sits inside the repo', async () => {
  const repo = makeRepo({ 'pkg/sub/a.ts': 'x\n', 'top.txt': 't\n' })
  const { worker, host } = await mountWithWorkspaces([{ id: 'folder:pkg', kind: 'folder', path: join(repo.dir, 'pkg') }], 'folder:pkg')
  try {
    host.respond('editor.open', { opened: true })
    const res: any = await worker.request('openInEditor', { paths: ['pkg/sub/a.ts'] })
    assert.equal(res.ok, true)
    assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'folder:pkg', path: 'sub/a.ts' }])
    const outside: any = await worker.request('openInEditor', { paths: ['top.txt'] })
    assert.equal(outside.ok, false)
    assert.match(outside.error, /fuera/i)
    assert.equal(host.callsOf('editor.open').length, 1)
  } finally {
    await worker.deactivate()
  }
})

test('openInEditor also takes a single path, as the diff view sends it', async () => {
  const repo = makeRepo()
  const { worker, host } = await mountWithWorkspaces([{ id: 'wt-1', path: repo.dir }], 'wt-1')
  try {
    host.respond('editor.open', { opened: true })
    const res: any = await worker.request('openInEditor', { path: 'README.md' })
    assert.deepEqual(res, { ok: true, opened: ['README.md'] })
    assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'wt-1', path: 'README.md' }])
  } finally {
    await worker.deactivate()
  }
})

test('openInEditor reports a host failure as a notice', async () => {
  const repo = makeRepo()
  const { worker } = await mountWithWorkspaces([{ id: 'wt-1', path: repo.dir }], 'wt-1')
  try {
    // No editor.open result configured: the mock host answers `unavailable`.
    const res: any = await worker.request('openInEditor', { paths: ['README.md'] })
    assert.equal(res.ok, false)
    assert.match(res.error, /README\.md/)
  } finally {
    await worker.deactivate()
  }
})

// ── Add to VCS ──

test('add to VCS stages unversioned files into the active changelist, checked', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('carpeta nueva/señal ñ.txt', 'n\n')
  repo.write('otro.txt', 'o\n')
  await withSession(repo, async (s) => {
    const nosubir = await s.call('changelist.create', { name: 'NO SUBIR', active: true })
    await s.call('setChecked', { paths: ['a.txt'], checked: false })
    const res = await s.call('addToVcs', { paths: ['carpeta nueva/señal ñ.txt', 'a.txt'] })
    assert.deepEqual(res, { ok: true, paths: ['carpeta nueva/señal ñ.txt'] })
    assert.deepEqual(staged(repo), ['carpeta nueva/señal ñ.txt'])
    assert.deepEqual(await changes(s), [
      ['a.txt', 'M', 'Changes'],
      ['carpeta nueva/señal ñ.txt', 'A', 'NO SUBIR'],
      ['otro.txt', '?', null]
    ])
    const st = await s.status()
    assert.equal(st.activeId, nosubir.id)
    assert.deepEqual(st.checked, ['carpeta nueva/señal ñ.txt'])
  })
})
