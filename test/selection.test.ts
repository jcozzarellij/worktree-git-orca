import { afterEach, assert, test } from 'orca/testing'
import { join } from 'node:path'
import { cleanupTemps, makeRepo, mountOn, mountWithWorkspaces } from './helpers.ts'

afterEach(cleanupTemps)

/** Runs one request on a freshly mounted worker (a fresh worker = Orca restarted). */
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

test('unchecking and checking files is remembered across restarts', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('b.txt', 'b2\n')
  repo.write('nuevo ñ.txt', 'n\n')
  assert.deepEqual((await call(repo.dir, 'status')).checked, ['a.txt', 'b.txt'])

  const res = await call(repo.dir, 'setChecked', { paths: ['a.txt'], checked: false })
  assert.equal(res.ok, true)
  assert.deepEqual(res.checked, ['b.txt'])
  await call(repo.dir, 'setChecked', { paths: ['nuevo ñ.txt'], checked: true })

  assert.deepEqual((await call(repo.dir, 'status')).checked, ['b.txt', 'nuevo ñ.txt'])
})

test('checking a path that has no changes does not add it to the selection', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'clean.txt': 'c\n' })
  repo.write('a.txt', 'a2\n')

  const res = await call(repo.dir, 'setChecked', { paths: ['clean.txt', 'missing.txt'], checked: true })

  assert.deepEqual(res.checked, ['a.txt'])
  assert.deepEqual((await call(repo.dir, 'status')).checked, ['a.txt'])
})

test('setChecked rejects input without a list of paths', async () => {
  const repo = makeRepo()
  const res = await call(repo.dir, 'setChecked', { paths: 'a.txt', checked: true })
  assert.equal(res.ok, false)
})

test('files that stop changing leave the selection', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
  repo.write('a.txt', 'a2\n')
  repo.write('b.txt', 'b2\n')
  await call(repo.dir, 'status')

  repo.write('a.txt', 'a\n')

  assert.deepEqual((await call(repo.dir, 'status')).checked, ['b.txt'])
  repo.write('a.txt', 'a3\n')
  // Changing again later counts as a new change: it comes back checked.
  assert.deepEqual((await call(repo.dir, 'status')).checked, ['a.txt', 'b.txt'])
})

test('a folder workspace inside the repo checks and moves files by their repo-relative paths', async () => {
  const repo = makeRepo({ 'pkg/a.ts': 'a\n', 'other/b.ts': 'b\n' })
  repo.write('pkg/a.ts', 'a2\n')
  repo.write('other/b.ts', 'b2\n')
  const { worker } = await mountWithWorkspaces([{ id: 'folder:pkg', kind: 'folder', path: join(repo.dir, 'pkg') }], 'folder:pkg')
  try {
    const unchecked: any = await worker.request('setChecked', { paths: ['other/b.ts'], checked: false })
    assert.deepEqual(unchecked.checked, ['pkg/a.ts'])
    const created: any = await worker.request('changelist.create', { name: 'Otra', paths: ['other/b.ts'] })
    assert.equal(created.ok, true)

    const st: any = await worker.request('status')
    assert.deepEqual(st.files.map((f: any) => [f.path, f.changelistId]), [['other/b.ts', created.id], ['pkg/a.ts', 'changes']])
    assert.deepEqual(st.checked, ['pkg/a.ts'])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})
