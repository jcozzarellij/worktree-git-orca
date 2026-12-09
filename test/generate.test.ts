import { afterEach, assert, test } from 'orca/testing'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { setClaudeExecutor, type ClaudeRun } from '../src/claude.ts'
import { cleanupTemps, makeRepo, mountOn } from './helpers.ts'

/** Fake `claude`: records every run and answers with `reply`. */
function fakeClaude(reply: string | ((run: ClaudeRun) => Promise<{ code: number; stdout: string; stderr: string }>) = 'feat: x') {
  const runs: ClaudeRun[] = []
  const restore = setClaudeExecutor(async (run) => {
    runs.push(run)
    return typeof reply === 'string' ? { code: 0, stdout: reply, stderr: '' } : reply(run)
  })
  restores.push(restore)
  return runs
}

const restores: Array<() => void> = []
afterEach(() => {
  while (restores.length) restores.pop()!()
  cleanupTemps()
})

async function call(dir: string, name: string, input: Record<string, unknown> = {}, settings?: Record<string, unknown>): Promise<any> {
  const { worker } = await mountOn(dir, settings)
  try {
    const res: any = await worker.request(name, input as any)
    assert.deepEqual(worker.refusals, [])
    return res
  } finally {
    await worker.deactivate()
  }
}

test('generateMessage sends the default instructions with branch, changelist, status, diff, recent commits, hint and language', async () => {
  const repo = makeRepo({ 'a.txt': 'uno\n' })
  repo.write('b.txt', 'b\n')
  repo.commitAll('feat: segundo commit')
  repo.write('a.txt', 'uno\ndos\n')
  const runs = fakeClaude('fix: algo')

  const res = await call(repo.dir, 'generateMessage', { hint: 'arregla el uno' })

  assert.deepEqual(res, { ok: true, message: 'fix: algo' })
  assert.equal(runs.length, 1)
  const prompt = runs[0].input
  assert.match(prompt, /^Genera SOLO el mensaje de commit/)
  assert.match(prompt, /Rama: main\n/)
  assert.match(prompt, /Changelist: Changes\n/)
  assert.match(prompt, /Archivos: M a\.txt\n/)
  assert.match(prompt, /\+dos\n/)
  assert.match(prompt, /Commits recientes: feat: segundo commit\ninitial\n/)
  assert.match(prompt, /Pista del usuario \(puede estar vacía\): arregla el uno\n/)
  assert.match(prompt, /Conventional Commits en español/)
  assert.ok(!/\{\{/.test(prompt), `unexpected match for /\{\{/`)
  assert.deepEqual(runs[0].args.slice(0, 8), ['-p', '--model', 'haiku', '--effort', 'low', '--tools', '', '--no-session-persistence'])
})

test('claude runs from a neutral temp folder without the repo settings, hooks or MCP servers', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  let seen: { cwd: string; settings: unknown; cwdExisted: boolean } | undefined
  const runs = fakeClaude(async (run) => {
    const file = run.args[run.args.indexOf('--settings') + 1]
    seen = { cwd: run.cwd, settings: JSON.parse(readFileSync(file, 'utf8')), cwdExisted: existsSync(run.cwd) }
    return { code: 0, stdout: 'fix: x', stderr: '' }
  })

  const res = await call(repo.dir, 'generateMessage')

  assert.equal(res.ok, true)
  const args = runs[0].args
  assert.deepEqual(args.slice(0, 8), ['-p', '--model', 'haiku', '--effort', 'low', '--tools', '', '--no-session-persistence'])
  assert.deepEqual(args.slice(args.indexOf('--setting-sources'), args.indexOf('--setting-sources') + 2), ['--setting-sources', 'user'])
  assert.ok(args.includes('--strict-mcp-config'))
  assert.deepEqual(seen!.settings, { disableAllHooks: true })
  assert.equal(seen!.cwdExisted, true)
  const top = realpathSync.native(repo.dir)
  assert.ok(!resolve(seen!.cwd).startsWith(top) && !top.startsWith(resolve(seen!.cwd)), `claude ran in ${seen!.cwd}`)
  // The temp folder is removed afterwards.
  assert.equal(existsSync(seen!.cwd), false)
})

test('generateMessage sends only the checked files, including the content of checked unversioned files', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', 'secreto.env': 'TOKEN=1\n' })
  repo.write('a.txt', 'a cambiado\n')
  repo.write('secreto.env', 'TOKEN=no-subir\n')
  repo.write('nueva carpeta/ñandú.txt', 'contenido nuevo\n')
  repo.write('otro sin marcar.txt', 'nada\n')
  await call(repo.dir, 'setChecked', { paths: ['secreto.env'], checked: false })
  await call(repo.dir, 'setChecked', { paths: ['nueva carpeta/ñandú.txt'], checked: true })
  const runs = fakeClaude()

  const res = await call(repo.dir, 'generateMessage')

  assert.equal(res.ok, true)
  const prompt = runs[0].input
  assert.match(prompt, /Archivos: M a\.txt\n\? nueva carpeta\/ñandú\.txt\n/)
  assert.match(prompt, /Changelist: Changes, Unversioned Files\n/)
  assert.match(prompt, /\+a cambiado\n/)
  assert.match(prompt, /\+contenido nuevo\n/)
  assert.ok(!/secreto|no-subir|otro sin marcar|nada/.test(prompt), `unexpected match for /secreto|no-subir|otro sin marcar|nada/`)
})

test('a large diff is cut to about 60 KB and followed by a --stat summary of every checked file', async () => {
  const repo = makeRepo({ 'big.txt': 'x\n', 'small.txt': 's\n' })
  const line = 'una línea bastante larga para inflar el diff de este archivo ñ\n'
  repo.write('big.txt', line.repeat(3000)) // ~190 KB of added lines
  repo.write('small.txt', 's2\n')
  repo.write('nuevo.txt', 'n\n')
  await call(repo.dir, 'setChecked', { paths: ['nuevo.txt'], checked: true })
  const runs = fakeClaude()

  await call(repo.dir, 'generateMessage')

  const prompt = runs[0].input
  const diff = prompt.slice(prompt.indexOf('Diff: '), prompt.indexOf('Commits recientes: '))
  const bytes = new TextEncoder().encode(diff).length
  assert.ok(bytes > 55 * 1024 && bytes < 64 * 1024, `diff section is ${bytes} bytes`)
  assert.match(diff, /diff recortado/)
  assert.match(diff, /--stat/)
  assert.match(diff, / big\.txt +\| 3001 \++-/)
  assert.match(diff, / small\.txt +\| +2 \+-/)
  assert.match(diff, / nuevo\.txt \(sin versionar\) \| 1 \+/)
})

test('a small diff is sent whole, followed by the --stat summary of the checked files', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  repo.write('nuevo.txt', 'n\n')
  await call(repo.dir, 'setChecked', { paths: ['nuevo.txt'], checked: true })
  const runs = fakeClaude()

  await call(repo.dir, 'generateMessage')

  const prompt = runs[0].input
  const diff = prompt.slice(prompt.indexOf('Diff: '), prompt.indexOf('Commits recientes: '))
  assert.ok(!/diff recortado/.test(diff), `unexpected match for /diff recortado/`)
  assert.match(diff, /-a\n\+b\n/)
  assert.match(diff, /\+n\n/)
  assert.match(diff, /Resumen \(--stat\) de todos los archivos marcados:\n a\.txt +\| 2 \+-\n.*\n? nuevo\.txt \(sin versionar\) \| 1 \+/)
})

test('the reply comes back as the message, trimmed', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  fakeClaude('\n  feat(a): cambia a\n\nPorque sí.\n\n')

  const res = await call(repo.dir, 'generateMessage')

  assert.deepEqual(res, { ok: true, message: 'feat(a): cambia a\n\nPorque sí.' })
})

test('a reply wrapped in quotes or a code fence comes back without them', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  fakeClaude('```\nfix: algo\n```')
  assert.equal((await call(repo.dir, 'generateMessage')).message, 'fix: algo')
  fakeClaude('"fix: otro"')
  assert.equal((await call(repo.dir, 'generateMessage')).message, 'fix: otro')
})

test('the repo instructions file wins, and variables it does not use are neither computed nor sent', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', '.orca/commit-instructions.md': 'Solo rama: {{branch}} / {{ hint }} / {{desconocida}}\n' })
  repo.write('a.txt', 'contenido-del-diff\n')
  const runs = fakeClaude()

  const res = await call(repo.dir, 'generateMessage', { hint: 'pista' })

  assert.equal(res.ok, true)
  assert.equal(runs[0].input, 'Solo rama: main / pista / {{desconocida}}\n')
})

test('the generation uses the configured model, effort and language', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  const runs = fakeClaude()

  await call(repo.dir, 'generateMessage', {}, { language: 'en', model: 'sonnet', effort: 'high' })

  assert.deepEqual(runs[0].args.slice(0, 8), ['-p', '--model', 'sonnet', '--effort', 'high', '--tools', '', '--no-session-persistence'])
  assert.match(runs[0].input, /Conventional Commits en inglés/)
})

test('language "repo" asks for the language of the recent commits', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  const runs = fakeClaude()

  await call(repo.dir, 'generateMessage', {}, { language: 'repo' })

  assert.match(runs[0].input, /Conventional Commits en repo \(si es "repo", el idioma de los commits recientes/)
})

test('settings saved with settings.set drive the next generation', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  const runs = fakeClaude()
  const { worker } = await mountOn(repo.dir)
  try {
    await worker.request('settings.set', { language: 'en', model: 'opus', effort: 'medium', template: 'Idioma {{language}} en {{branch}}' })
    await worker.request('generateMessage')
  } finally {
    await worker.deactivate()
  }

  assert.equal(runs[0].input, 'Idioma inglés en main')
  assert.deepEqual(runs[0].args.slice(0, 5), ['-p', '--model', 'opus', '--effort', 'medium'])
})

test('the global template replaces the default, and data whose variable it omits is not sent', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'contenido-secreto-del-diff\n')
  const runs = fakeClaude()

  await call(repo.dir, 'generateMessage', { hint: 'pista-privada' }, { template: 'Global: {{branch}} / {{status}}' })

  assert.equal(runs[0].input, 'Global: main / M a.txt')
  assert.ok(!/contenido-secreto|pista-privada|initial/.test(runs[0].input), `unexpected match for /contenido-secreto|pista-privada|initial/`)
})

test('the repo instructions file wins over the global template', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n', '.orca/commit-instructions.md': 'Del repo: {{branch}}\n' })
  repo.write('a.txt', 'b\n')
  const runs = fakeClaude()

  await call(repo.dir, 'generateMessage', {}, { template: 'Global: {{diff}}', model: 'sonnet' })

  assert.equal(runs[0].input, 'Del repo: main\n')
  // Model, effort and language stay global even with a repo template.
  assert.equal(runs[0].args[2], 'sonnet')
})

test('invalid saved settings fall back to the defaults', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  const runs = fakeClaude()

  await call(repo.dir, 'generateMessage', {}, { language: 'fr', model: 'a b', effort: 42, template: '   ' })

  assert.deepEqual(runs[0].args.slice(0, 5), ['-p', '--model', 'haiku', '--effort', 'low'])
  assert.match(runs[0].input, /^Genera SOLO el mensaje de commit/)
  assert.match(runs[0].input, /Conventional Commits en español/)
})

test('a failing claude is reported as a notice with its error', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  fakeClaude(async () => ({ code: 1, stdout: '', stderr: 'Invalid API key · Please run /login\n' }))

  const res = await call(repo.dir, 'generateMessage')

  assert.equal(res.ok, false)
  assert.match(res.error, /Invalid API key/)
  assert.match(res.command, /^claude -p --model haiku/)
})

test('an empty reply is a notice, not an empty message', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  fakeClaude('   \n')

  const res = await call(repo.dir, 'generateMessage')

  assert.equal(res.ok, false)
  assert.match(res.error, /ningún mensaje/)
})

test('cancelGenerate stops a running generation and aborts the claude process', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  let started!: () => void
  const running = new Promise<void>((r) => (started = r))
  let aborted = false
  fakeClaude((run) => {
    started()
    return new Promise((resolve) => {
      run.signal.addEventListener('abort', () => {
        aborted = true
        resolve({ code: -1, stdout: '', stderr: 'killed' })
      })
    })
  })
  const { worker } = await mountOn(repo.dir)
  try {
    const pending = worker.request('generateMessage', { id: 'g1' }) as Promise<any>
    await running

    const cancel: any = await worker.request('cancelGenerate', { id: 'g1' })

    assert.deepEqual(cancel, { ok: true, cancelled: 1 })
    const res = await pending
    assert.equal(res.ok, false)
    assert.equal(res.cancelled, true)
    assert.equal(aborted, true)
    assert.deepEqual(await worker.request('cancelGenerate', { id: 'g1' }), { ok: true, cancelled: 0 })
  } finally {
    await worker.deactivate()
  }
})

test('generateMessage without checked files gives a clear notice and never runs claude', async () => {
  const repo = makeRepo({ 'a.txt': 'a\n' })
  repo.write('a.txt', 'b\n')
  await call(repo.dir, 'setChecked', { paths: ['a.txt'], checked: false })
  const runs = fakeClaude()

  const res = await call(repo.dir, 'generateMessage', { hint: 'x' })

  assert.equal(res.ok, false)
  assert.match(res.error, /marca al menos un archivo/i)
  assert.equal(runs.length, 0)
})
