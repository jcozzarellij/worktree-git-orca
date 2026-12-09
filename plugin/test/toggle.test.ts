// The command that replaces Orca's Source Control toggle. The orca CLI is a
// fake process runner here: tests never open a real panel.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { orcaCliCandidates, orcaCliRunner, pickOrcaCli } from '../src/orca-cli.ts'
import { registerPanelToggle, type Runner } from '../src/toggle.ts'
import type { ProcessResult } from '../src/git.ts'

const COMMAND = 'changes-panel.toggle'

function pluginList(plugins: Array<{ pluginKey: string; status?: string; panels?: string[] }>): string {
  return JSON.stringify({
    ok: true,
    result: {
      plugins: plugins.map((p) => ({
        pluginKey: p.pluginKey,
        status: p.status ?? 'running',
        panels: (p.panels ?? ['changes']).map((id) => ({ id }))
      }))
    }
  })
}

/** Fake `orca` CLI: answers `plugin list` with `list`, everything else with exit 0. */
function fakeOrca(list = pluginList([{ pluginKey: 'local.changes-panel' }]), answers: Partial<Record<string, ProcessResult>> = {}) {
  const calls: string[][] = []
  const run: Runner = async (file, args) => {
    calls.push([file, ...args])
    const sub = args.slice(0, 2).join(' ')
    if (answers[sub]) return answers[sub]!
    if (sub === 'plugin list') return { code: 0, stdout: list, stderr: '' }
    return { code: 0, stdout: '{"ok":true}', stderr: '' }
  }
  return { run, calls, opens: () => calls.filter((c) => c[1] === 'plugin' && c[2] === 'open') }
}

/** `promise`, or a rejection if it takes over `ms`. */
function within<T>(promise: Promise<T>, ms = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`still pending after ${ms} ms`)), ms) })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

async function mount(run: Runner, holdMs = 50) {
  const host = mockHost({ results: { 'commands.run': { ran: true } } })
  const worker = await mountWorker({ default: (orca: any) => registerPanelToggle(orca, { run, holdMs }) }, { host })
  return { host, worker }
}

test('the toggle command shows the Changes panel when it is not shown', async () => {
  const orcaCli = fakeOrca()
  const { host, worker } = await mount(orcaCli.run)
  try {
    await worker.command(COMMAND)
    assert.deepEqual(orcaCli.opens(), [['orca', 'plugin', 'open', 'local.changes-panel', '--panel', 'changes', '--json']])
    assert.deepEqual(host.callsOf('commands.run'), [])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('the toggle command hides the right sidebar while the Changes panel is shown', async () => {
  const orcaCli = fakeOrca()
  const { host, worker } = await mount(orcaCli.run, 200)
  try {
    const presence = worker.request('panel.presence', {}, { panel: 'changes' })
    await worker.command(COMMAND)
    assert.deepEqual(host.callsOf('commands.run'), [{ action: 'sidebar.right.toggle' }])
    assert.deepEqual(orcaCli.opens(), [])

    // Once the panel's page is gone the same command shows it again.
    await presence
    await worker.command(COMMAND)
    assert.equal(orcaCli.opens().length, 1)
    assert.equal(host.callsOf('commands.run').length, 1)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('a panel that reports itself hidden no longer counts as shown, so the command shows it', async () => {
  // E.g. Orca's own Source Control tab took the sidebar while the page lives on.
  const orcaCli = fakeOrca()
  const { host, worker } = await mount(orcaCli.run, 60_000)
  try {
    const presence = worker.request('panel.presence', {}, { panel: 'changes' })
    assert.deepEqual(await within(worker.request('panel.presence', { visible: false }, { panel: 'changes' })), { ok: true })
    // The held request ends right away instead of after the hold.
    assert.deepEqual(await within(presence), { ok: true })

    await worker.command(COMMAND)

    assert.deepEqual(host.callsOf('commands.run'), [])
    assert.equal(orcaCli.opens().length, 1)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('the toggle command opens the installed copy when that is the one running', async () => {
  const orcaCli = fakeOrca(pluginList([
    { pluginKey: 'local.changes-panel', status: 'disabled' },
    { pluginKey: 'someone.other-plugin' },
    { pluginKey: 'jcozzarellij.changes-panel', status: 'running' }
  ]))
  const { worker } = await mount(orcaCli.run)
  try {
    await worker.command(COMMAND)
    assert.equal(orcaCli.opens()[0]?.[3], 'jcozzarellij.changes-panel')
  } finally {
    await worker.deactivate()
  }
})

test('the plugin key is looked up once and reused', async () => {
  const orcaCli = fakeOrca()
  const { worker } = await mount(orcaCli.run)
  try {
    await worker.command(COMMAND)
    await worker.command(COMMAND)
    assert.equal(orcaCli.calls.filter((c) => c[2] === 'list').length, 1)
    assert.equal(orcaCli.opens().length, 2)
  } finally {
    await worker.deactivate()
  }
})

test('when the orca CLI fails the command fails, so Orca runs its own Source Control', async () => {
  const orcaCli = fakeOrca(undefined, { 'plugin open': { code: 1, stdout: '', stderr: 'no_workspace: open a workspace first' } })
  const { worker } = await mount(orcaCli.run)
  try {
    await assert.rejects(worker.command(COMMAND), /no_workspace/)
    // A failed open forgets the key, in case the plugin was reinstalled under another one.
    await assert.rejects(worker.command(COMMAND))
    assert.equal(orcaCli.calls.filter((c) => c[2] === 'list').length, 2)
  } finally {
    await worker.deactivate()
  }
})

test('when this plugin is not listed the command fails', async () => {
  const orcaCli = fakeOrca(pluginList([{ pluginKey: 'someone.other-plugin' }]))
  const { worker } = await mount(orcaCli.run)
  try {
    await assert.rejects(worker.command(COMMAND), /does not list/)
    assert.deepEqual(orcaCli.opens(), [])
  } finally {
    await worker.deactivate()
  }
})

test('on Windows the orca CLI is looked for as orca.cmd in the app resources before PATH', () => {
  const candidates = orcaCliCandidates('win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'C:\\Apps\\Orca\\Orca.exe')
  assert.equal(candidates[0], 'C:\\Users\\u\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.cmd')
  assert.equal(candidates[1], 'C:\\Apps\\Orca\\resources\\bin\\orca.cmd')
  assert.equal(candidates.at(-1), 'orca')
  assert.equal(pickOrcaCli(candidates, (p) => p === candidates[1]), candidates[1])
  assert.equal(pickOrcaCli(candidates, () => false), 'orca')
  assert.deepEqual(orcaCliCandidates('linux', {}, '/usr/bin/node'), ['orca'])
})

test('the real runner starts a .cmd CLI through cmd.exe and returns its output', async () => {
  if (process.platform !== 'win32') return
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'orca cli ñ '))
  try {
    const cli = join(dir, 'orca.cmd')
    writeFileSync(cli, '@echo off\r\necho args:%*\r\n')
    const res = await orcaCliRunner(cli)('orca', ['plugin', 'list', '--json'], {})
    assert.equal(res.code, 0, res.stderr)
    assert.match(res.stdout, /args:plugin list --json/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
