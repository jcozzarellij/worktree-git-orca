import { afterEach, assert, test } from 'orca/testing'
import { cleanupTemps, makeRepo, mountOn } from './helpers.ts'

afterEach(cleanupTemps)

/** Runs one request on a freshly mounted worker (a fresh worker = Orca restarted). */
async function call(dir: string, name: string, input: Record<string, unknown> = {}): Promise<any> {
  const { worker } = await mountOn(dir)
  try {
    const res: any = await worker.request(name, input)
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
