// Runs the `claude` CLI for the AI commit message (ticket #10). This is the
// only replaceable piece of the worker: tests swap the executor with
// setClaudeExecutor and never start the real `claude`.
import { execFile, spawn } from 'node:child_process'
import { childEnv, type ProcessResult } from './git.ts'

export type ClaudeRun = {
  /** Arguments after `claude`, e.g. ['-p', '--model', 'haiku', ...]. */
  args: string[]
  /** Written to stdin, then stdin is closed. */
  input: string
  cwd: string
  /** Aborting it terminates the process (and its children). */
  signal: AbortSignal
}

/** Resolves with the exit code and output; never rejects. */
export type ClaudeExecutor = (run: ClaudeRun) => Promise<ProcessResult>

/** Kills `pid` and every process it started (cmd.exe -> claude on Windows). */
function killTree(pid: number): void {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined)
  } else {
    try {
      process.kill(pid, 'SIGTERM')
    } catch { /* already gone */ }
  }
}

/** cmd.exe quoting for one argument (only used for the claude.cmd fallback). */
function cmdQuote(arg: string): string {
  return /^[\w.\-=:/\\]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`
}

/** The direct spawn failed in a way cmd.exe can fix: not found as .exe, or a .cmd file. */
const needsShell = (err: NodeJS.ErrnoException) => err.code === 'ENOENT' || err.code === 'EINVAL'

type SpawnSpec = { file: string; args: string[]; verbatim?: boolean }

function spawnOnce(spec: SpawnSpec, run: ClaudeRun): Promise<ProcessResult & { notFound?: boolean }> {
  return new Promise((resolve) => {
    if (run.signal.aborted) return resolve({ code: -1, stdout: '', stderr: 'cancelled' })
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(spec.file, spec.args, {
        cwd: run.cwd,
        env: childEnv(),
        windowsHide: true,
        windowsVerbatimArguments: spec.verbatim,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch (err) {
      // Node refuses to spawn .cmd/.bat files directly (EINVAL).
      const e = err as NodeJS.ErrnoException
      return resolve({ code: -1, stdout: '', stderr: e.message, notFound: needsShell(e) })
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const done = (r: ProcessResult & { notFound?: boolean }) => {
      if (settled) return
      settled = true
      run.signal.removeEventListener('abort', onAbort)
      resolve(r)
    }
    const onAbort = () => {
      if (child.pid !== undefined) killTree(child.pid)
    }
    run.signal.addEventListener('abort', onAbort, { once: true })
    child.stdout!.setEncoding('utf8').on('data', (d: string) => (stdout += d))
    child.stderr!.setEncoding('utf8').on('data', (d: string) => (stderr += d))
    child.on('error', (err: NodeJS.ErrnoException) => {
      done({ code: -1, stdout, stderr: stderr || err.message, notFound: needsShell(err) })
    })
    child.on('close', (code) => done({ code: code ?? -1, stdout, stderr }))
    // A process that exits before reading stdin must not crash the worker.
    child.stdin!.on('error', () => undefined)
    child.stdin!.end(run.input, 'utf8')
  })
}

/**
 * Executor that runs `command` (default `claude`). On Windows an npm install
 * only ships `claude.cmd`, which needs cmd.exe: used when the direct spawn
 * finds no .exe or refuses a .cmd.
 */
export function processExecutor(command = 'claude', prefixArgs: string[] = []): ClaudeExecutor {
  return async (run) => {
    const direct = await spawnOnce({ file: command, args: [...prefixArgs, ...run.args] }, run)
    if (!direct.notFound || process.platform !== 'win32') {
      const { notFound: _n, ...res } = direct
      return res
    }
    const line = [command, ...prefixArgs, ...run.args].map(cmdQuote).join(' ')
    const viaShell = await spawnOnce(
      { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true },
      run
    )
    const { notFound: _n, ...res } = viaShell
    return res
  }
}

let current: ClaudeExecutor = processExecutor()

export function runClaude(run: ClaudeRun): Promise<ProcessResult> {
  return current(run)
}

/** Replaces the executor (tests). Returns a function that puts the previous one back. */
export function setClaudeExecutor(executor: ClaudeExecutor): () => void {
  const previous = current
  current = executor
  return () => {
    current = previous
  }
}
