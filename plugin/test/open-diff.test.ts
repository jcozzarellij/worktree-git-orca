// openDiff: opens a changed file's diff in Orca's own diff tab through the
// orca CLI (`orca file diff`). The CLI is the only fake here.
import { afterEach, assert, test } from 'orca/testing'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { orcaCliRunner, setOrcaCliRunner, type Runner } from '../src/orca-cli.ts'
import { cleanupTemps, makeRepo, mountWithWorkspaces, tempDir, type WorkspaceRow } from './helpers.ts'

let restore: (() => void) | null = null
afterEach(() => {
  restore?.()
  restore = null
  cleanupTemps()
})

const OPENED = JSON.stringify({ ok: true, result: { opened: true } })

/** Records every orca CLI call and answers each with `answer`. */
function fakeCli(answer: { code: number; stdout: string; stderr: string } = { code: 0, stdout: OPENED, stderr: '' }) {
  const calls: string[][] = []
  const run: Runner = async (_file, args) => {
    calls.push(args)
    return answer
  }
  restore = setOrcaCliRunner(run)
  return calls
}

async function openDiff(workspaces: WorkspaceRow[], path: string): Promise<any> {
  const { worker } = await mountWithWorkspaces(workspaces)
  try {
    const res: any = await worker.request('openDiff', { path })
    assert.deepEqual(worker.refusals, [])
    return res
  } finally {
    await worker.deactivate()
  }
}

test('a modified file opens its unstaged diff in Orca and brings the user to it', async () => {
  const repo = makeRepo({ 'src/a b/ñ.ts': 'uno\n' })
  repo.write('src/a b/ñ.ts', 'dos\n')
  const calls = fakeCli()

  const res = await openDiff([{ id: 'wt-1', path: repo.dir }], 'src/a b/ñ.ts')

  assert.deepEqual(res, { ok: true })
  assert.deepEqual(calls, [['file', 'diff', 'src/a b/ñ.ts', '--worktree', `path:${repo.dir}`, '--focus', '--json']])
})

test('a file whose changes are all in the index opens the staged diff, so the tab is not empty', async () => {
  const repo = makeRepo({ 'a.txt': 'uno\n' })
  repo.write('a.txt', 'dos\n')
  repo.git('add', 'a.txt')
  repo.write('nuevo.txt', 'x\n')
  repo.git('add', 'nuevo.txt')
  const calls = fakeCli()

  assert.deepEqual(await openDiff([{ id: 'wt-1', path: repo.dir }], 'a.txt'), { ok: true })
  assert.deepEqual(await openDiff([{ id: 'wt-1', path: repo.dir }], 'nuevo.txt'), { ok: true })

  assert.deepEqual(calls.map((args) => args.includes('--staged')), [true, true])
})

test('a file with changes both in the index and the working tree opens the unstaged diff', async () => {
  const repo = makeRepo({ 'a.txt': 'uno\n' })
  repo.write('a.txt', 'dos\n')
  repo.git('add', 'a.txt')
  repo.write('a.txt', 'tres\n')
  const calls = fakeCli()

  await openDiff([{ id: 'wt-1', path: repo.dir }], 'a.txt')

  assert.equal(calls[0].includes('--staged'), false)
})

test('a file in Unversioned Files opens its diff in Orca too', async () => {
  const repo = makeRepo()
  repo.write('notas de diseño/año 1.txt', 'hola\n')
  const calls = fakeCli()

  const res = await openDiff([{ id: 'wt-1', path: repo.dir }], 'notas de diseño/año 1.txt')

  assert.deepEqual(res, { ok: true })
  assert.deepEqual(calls, [['file', 'diff', 'notas de diseño/año 1.txt', '--worktree', `path:${repo.dir}`, '--focus', '--json']])
})

test('in a folder workspace inside the repo the path is relative to the workspace, and files outside it fail', async () => {
  const repo = makeRepo({ 'pkg/sub/a.ts': 'x\n', 'top.txt': 't\n' })
  repo.write('pkg/sub/a.ts', 'y\n')
  repo.write('top.txt', 'u\n')
  const pkg = join(repo.dir, 'pkg')
  const calls = fakeCli()
  const ws: WorkspaceRow[] = [{ id: 'folder:pkg', kind: 'folder', path: pkg }]

  assert.deepEqual(await openDiff(ws, 'pkg/sub/a.ts'), { ok: true })
  const outside = await openDiff(ws, 'top.txt')

  assert.deepEqual(calls, [['file', 'diff', 'sub/a.ts', '--worktree', `path:${pkg}`, '--focus', '--json']])
  assert.equal(outside.ok, false)
  assert.match(outside.error, /fuera/i)
})

test('a file without local changes fails with a clear notice and starts no CLI', async () => {
  const repo = makeRepo({ 'a.txt': 'uno\n' })
  const calls = fakeCli()

  const res = await openDiff([{ id: 'wt-1', path: repo.dir }], 'a.txt')

  assert.equal(res.ok, false)
  assert.match(res.error, /no tiene cambios/)
  assert.deepEqual(calls, [])
})

test('when the orca CLI fails the notice says why and names the command', async () => {
  const repo = makeRepo({ 'a.txt': 'uno\n' })
  repo.write('a.txt', 'dos\n')
  fakeCli({ code: 1, stdout: '', stderr: 'Error: Orca is not running\nmore detail\n' })

  const res = await openDiff([{ id: 'wt-1', path: repo.dir }], 'a.txt')

  assert.equal(res.ok, false)
  assert.match(res.error, /Orca is not running/)
  assert.match(res.command, /^orca file diff a\.txt/)
})

test('the real runner starts the orca CLI (a .cmd on Windows) and its answer opens the diff', async () => {
  const repo = makeRepo({ 'a.txt': 'uno\n' })
  repo.write('a.txt', 'dos\n')
  const bin = tempDir('bin')
  const windows = process.platform === 'win32'
  const cli = join(bin, windows ? 'orca.cmd' : 'orca')
  writeFileSync(cli, windows ? `@echo off\r\necho ${OPENED}\r\n` : `#!/bin/sh\necho '${OPENED}'\n`)
  if (!windows) chmodSync(cli, 0o755)
  restore = setOrcaCliRunner(orcaCliRunner(cli))

  const res = await openDiff([{ id: 'wt-1', path: repo.dir }], 'a.txt')

  assert.deepEqual(res, { ok: true })
})

test('when the orca CLI cannot be found the notice says so', async () => {
  const repo = makeRepo({ 'a.txt': 'uno\n' })
  repo.write('a.txt', 'dos\n')
  fakeCli({ code: -1, stdout: '', stderr: 'spawn orca ENOENT' })

  const res = await openDiff([{ id: 'wt-1', path: repo.dir }], 'a.txt')

  assert.equal(res.ok, false)
  assert.match(res.error, /no se encontró el CLI de Orca/i)
})
