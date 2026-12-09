// The real claude executor, run against a Node script standing in for
// `claude` (the real CLI is never started in tests).
import { afterEach, assert, test } from 'orca/testing'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { processExecutor } from '../src/claude.ts'
import { cleanupTemps, tempDir } from './helpers.ts'

afterEach(cleanupTemps)

/** Fake claude: echoes its args and stdin, or (with --hang) writes its pid and waits forever. */
function fakeCli(dir: string): string {
  const file = join(dir, 'fake-claude.mjs')
  writeFileSync(
    file,
    `import { writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--hang')) {
  writeFileSync(${JSON.stringify(join(dir, 'pid'))}, String(process.pid))
  setInterval(() => {}, 1000)
} else {
  let input = ''
  process.stdin.setEncoding('utf8').on('data', (d) => (input += d)).on('end', () => {
    process.stdout.write(JSON.stringify({ args, input }))
  })
}
`
  )
  return file
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const until = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 25))
  }
}

test('the executor passes the prompt on stdin and returns stdout', async () => {
  const dir = tempDir('claude')
  const run = processExecutor(process.execPath, [fakeCli(dir)])

  const res = await run({ args: ['-p', '--tools', ''], input: 'Rama: ñandú\n', cwd: dir, signal: new AbortController().signal })

  assert.equal(res.code, 0)
  assert.deepEqual(JSON.parse(res.stdout), { args: ['-p', '--tools', ''], input: 'Rama: ñandú\n' })
})

test('aborting the run terminates the process', async () => {
  const dir = tempDir('claude')
  const run = processExecutor(process.execPath, [fakeCli(dir)])
  const controller = new AbortController()
  const pending = run({ args: ['--hang'], input: '', cwd: dir, signal: controller.signal })
  const pidFile = join(dir, 'pid')
  await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '')
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.equal(isAlive(pid), true)

  controller.abort()
  const res = await pending

  assert.notEqual(res.code, 0)
  await until(() => !isAlive(pid))
})

test('on Windows a claude.cmd (npm install) runs through cmd.exe with the same args and stdin', async () => {
  if (process.platform !== 'win32') return
  const dir = tempDir('claude')
  fakeCli(dir)
  const cmd = join(dir, 'fakeclaude.cmd')
  // Like npm's shim: the script is found next to the .cmd (%~dp0), not by a literal path.
  writeFileSync(cmd, `@"${process.execPath}" "%~dp0fake-claude.mjs" %*\r\n`)
  const run = processExecutor(cmd)

  const res = await run({
    args: ['-p', '--model', 'haiku', '--tools', '', '--no-session-persistence'],
    input: 'línea "con comillas" & ñ\n',
    cwd: dir,
    signal: new AbortController().signal
  })

  assert.equal(res.code, 0, res.stderr)
  assert.deepEqual(JSON.parse(res.stdout), {
    args: ['-p', '--model', 'haiku', '--tools', '', '--no-session-persistence'],
    input: 'línea "con comillas" & ñ\n'
  })
})

test('a missing command resolves with an error instead of throwing', async () => {
  const dir = tempDir('claude')
  const run = processExecutor('no-existe-este-comando-orca')

  const res = await run({ args: ['-p'], input: 'x', cwd: dir, signal: new AbortController().signal })

  assert.notEqual(res.code, 0)
  assert.ok(res.stderr.length > 0)
})
