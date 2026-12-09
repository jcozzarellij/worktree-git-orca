// Changelist handlers (ticket #5): create, update, delete, setActive and
// moveFiles, through the same plugin.request seam the panel uses, on real repos.
import { afterEach, assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTemps, makeRepo, makeWorktree, mountOn, mountWithWorkspaces, type Repo } from './helpers.ts'

afterEach(cleanupTemps)

const stateFile = (repo: Repo) => join(repo.git('rev-parse', '--absolute-git-dir').trim(), 'orca-changelists.json')
const disk = (repo: Repo) => JSON.parse(readFileSync(stateFile(repo), 'utf8'))

/** Runs requests against a worker focused on `repo`; asserts no host refusals. */
async function session(repo: Repo) {
  const { worker } = await mountOn(repo.dir)
  const call = async (name: string, input: Record<string, unknown> = {}): Promise<any> => worker.request(name, input as any)
  return {
    call,
    status: () => call('status'),
    /** Changelist name of each changed versioned file, from the status snapshot. */
    async owners(): Promise<Record<string, string>> {
      const s = await call('status')
      const names = new Map(s.changelists.map((c: any) => [c.id, c.name]))
      return Object.fromEntries(s.files.filter((f: any) => f.changelistId).map((f: any) => [f.path, names.get(f.changelistId)]))
    },
    async close() {
      assert.deepEqual(worker.refusals, [])
      await worker.deactivate()
    }
  }
}

test('creating a changelist adds it to the status and to the git-dir state', async () => {
  const repo = makeRepo()
  const s = await session(repo)
  try {
    const res = await s.call('changelist.create', { name: 'NO SUBIR', description: 'config local' })
    assert.equal(res.ok, true)
    const st = await s.status()
    assert.deepEqual(st.changelists.map((c: any) => [c.name, c.description]), [['Changes', ''], ['NO SUBIR', 'config local']])
    assert.equal(st.changelists[1].id, res.id)
    assert.deepEqual(disk(repo).changelists.map((c: any) => c.name), ['Changes', 'NO SUBIR'])
  } finally {
    await s.close()
  }
})

test('creating a changelist with a taken name fails with a readable notice', async () => {
  const repo = makeRepo()
  const s = await session(repo)
  try {
    const res = await s.call('changelist.create', { name: 'changes' })
    assert.equal(res.ok, false)
    assert.match(res.error, /Ya existe una changelist llamada «changes»/)
    assert.deepEqual((await s.status()).changelists.map((c: any) => c.name), ['Changes'])
  } finally {
    await s.close()
  }
})

test('moving files puts them in another changelist and they stay there across refreshes', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'local.cfg': 'x\n' })
  repo.write('a.txt', 'b\n')
  repo.write('local.cfg', 'y\n')
  const s = await session(repo)
  try {
    const { id } = await s.call('changelist.create', { name: 'NO SUBIR' })
    const res = await s.call('moveFiles', { paths: ['local.cfg'], to: id })
    assert.equal(res.ok, true)
    assert.deepEqual(await s.owners(), { 'a.txt': 'Changes', 'local.cfg': 'NO SUBIR' })
    assert.deepEqual(await s.owners(), { 'a.txt': 'Changes', 'local.cfg': 'NO SUBIR' })
    assert.equal(disk(repo).assignments['local.cfg'], id)
  } finally {
    await s.close()
  }
})

test('a file changed after the last refresh can be moved right away', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  const s = await session(repo)
  try {
    const { id } = await s.call('changelist.create', { name: 'Otra' })
    repo.write('a.txt', 'changed\n')
    const res = await s.call('moveFiles', { paths: ['a.txt'], to: id })
    assert.equal(res.ok, true)
    assert.deepEqual(await s.owners(), { 'a.txt': 'Otra' })
  } finally {
    await s.close()
  }
})

test('unversioned files cannot be moved to a changelist', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  repo.write('nuevo.txt', 'n\n')
  const s = await session(repo)
  try {
    const { id } = await s.call('changelist.create', { name: 'Otra' })
    const res = await s.call('moveFiles', { paths: ['a.txt', 'nuevo.txt'], to: id })
    assert.equal(res.ok, false)
    assert.match(res.error, /sin versionar.*nuevo\.txt/)
    const st = await s.status()
    assert.equal(st.files.find((f: any) => f.path === 'nuevo.txt').changelistId, null)
    assert.deepEqual(await s.owners(), { 'a.txt': 'Changes' }, 'nothing moved')
  } finally {
    await s.close()
  }
})

test('Move to Another Changelist → New changelist creates it with the files in one step', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('a.txt', 'A\n')
  repo.write('b.txt', 'B\n')
  const s = await session(repo)
  try {
    const res = await s.call('changelist.create', { name: 'Bug 42', paths: ['b.txt'] })
    assert.equal(res.ok, true)
    assert.deepEqual(await s.owners(), { 'a.txt': 'Changes', 'b.txt': 'Bug 42' })
  } finally {
    await s.close()
  }
})

test('editing a changelist (F2) renames it, changes its description and can make it active', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  const s = await session(repo)
  try {
    const { id } = await s.call('changelist.create', { name: 'Tmp', paths: ['a.txt'] })
    const res = await s.call('changelist.update', { id, name: 'Refactor', description: 'limpieza', active: true })
    assert.equal(res.ok, true)
    const st = await s.status()
    assert.deepEqual(st.changelists.find((c: any) => c.id === id), { id, name: 'Refactor', description: 'limpieza' })
    assert.equal(st.activeId, id)
    assert.deepEqual(await s.owners(), { 'a.txt': 'Refactor' })
  } finally {
    await s.close()
  }
})

test('editing to a name another changelist has (ignoring case) fails', async () => {
  const repo = makeRepo()
  const s = await session(repo)
  try {
    const { id } = await s.call('changelist.create', { name: 'Tmp' })
    const res = await s.call('changelist.update', { id, name: 'CHANGES' })
    assert.equal(res.ok, false)
    assert.match(res.error, /Ya existe/)
  } finally {
    await s.close()
  }
})

test('new changes fall into the active changelist, checked; earlier files stay put', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('a.txt', 'A\n')
  const s = await session(repo)
  try {
    const { id } = await s.call('changelist.create', { name: 'Trabajo' })
    const res = await s.call('changelist.setActive', { id })
    assert.equal(res.ok, true)
    assert.equal(res.activeId, id)
    repo.write('b.txt', 'B\n')
    const st = await s.status()
    assert.equal(st.activeId, id)
    assert.deepEqual(await s.owners(), { 'a.txt': 'Changes', 'b.txt': 'Trabajo' })
    assert.deepEqual(st.checked, ['a.txt', 'b.txt'])
  } finally {
    await s.close()
  }
})

test('deleting a changelist moves its files to the active one', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'local.cfg': 'x\n' })
  repo.write('a.txt', 'A\n')
  repo.write('local.cfg', 'y\n')
  const s = await session(repo)
  try {
    const { id } = await s.call('changelist.create', { name: 'NO SUBIR', paths: ['local.cfg'] })
    const res = await s.call('changelist.delete', { id })
    assert.equal(res.ok, true)
    const st = await s.status()
    assert.deepEqual(st.changelists.map((c: any) => c.name), ['Changes'])
    assert.deepEqual(await s.owners(), { 'a.txt': 'Changes', 'local.cfg': 'Changes' })
  } finally {
    await s.close()
  }
})

test('the active changelist cannot be deleted', async () => {
  const repo = makeRepo()
  const s = await session(repo)
  try {
    const st = await s.status()
    const res = await s.call('changelist.delete', { id: st.activeId })
    assert.equal(res.ok, false)
    assert.match(res.error, /activa/)
    assert.deepEqual((await s.status()).changelists.map((c: any) => c.name), ['Changes'])
  } finally {
    await s.close()
  }
})

test('a changelist left empty after its files are committed is kept', async () => {
  const repo = makeRepo({ 'local.cfg': 'x\n' })
  repo.write('local.cfg', 'y\n')
  const s = await session(repo)
  try {
    await s.call('changelist.create', { name: 'NO SUBIR', paths: ['local.cfg'] })
    repo.commitAll('commit local.cfg')
    const st = await s.status()
    assert.deepEqual(st.files, [])
    assert.deepEqual(st.changelists.map((c: any) => c.name), ['Changes', 'NO SUBIR'])
    assert.deepEqual(disk(repo).assignments, {}, 'clean file purged')
  } finally {
    await s.close()
  }
})

test('a renamed file keeps the changelist of its old path', async () => {
  const repo = makeRepo({ 'old.txt': 'same content\nline 2\nline 3\n' })
  repo.write('old.txt', 'same content\nline 2\nline 3\nmore\n')
  const s = await session(repo)
  try {
    await s.call('changelist.create', { name: 'NO SUBIR', paths: ['old.txt'] })
    repo.git('mv', 'old.txt', 'new.txt')
    assert.deepEqual(await s.owners(), { 'new.txt': 'NO SUBIR' })
  } finally {
    await s.close()
  }
})

test('two worktrees of the same repo do not share changelists', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  const wt = makeWorktree(repo, 'feature')
  repo.write('a.txt', 'main\n')
  wt.write('a.txt', 'worktree\n')
  const { worker } = await mountWithWorkspaces([{ id: 'main', path: repo.dir }, { id: 'wt', path: wt.dir }], 'main')
  try {
    const created: any = await worker.request('changelist.create', { workspaceId: 'wt', name: 'Solo worktree', paths: ['a.txt'] })
    assert.equal(created.ok, true)
    const inWt: any = await worker.request('status', { workspaceId: 'wt' })
    const inMain: any = await worker.request('status', { workspaceId: 'main' })
    assert.deepEqual(inWt.changelists.map((c: any) => c.name), ['Changes', 'Solo worktree'])
    assert.deepEqual(inMain.changelists.map((c: any) => c.name), ['Changes'])
    assert.equal(inMain.files[0].changelistId, inMain.activeId)
    assert.deepEqual(disk(repo).changelists.map((c: any) => c.name), ['Changes'])
    assert.deepEqual(disk(wt).changelists.map((c: any) => c.name), ['Changes', 'Solo worktree'])
  } finally {
    await worker.deactivate()
  }
})
