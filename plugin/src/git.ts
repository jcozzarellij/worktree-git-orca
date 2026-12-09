// Runs git (and other CLIs) as child processes. Every git call goes through
// runGit so quoting, prompts and errors behave the same in tests and in Orca.
import { execFile, spawn } from 'node:child_process'

export type ProcessResult = { code: number; stdout: string; stderr: string }

export class GitError extends Error {
  constructor(
    message: string,
    readonly command: string,
    readonly stderr: string,
    readonly exitCode: number
  ) {
    super(message)
    this.name = 'GitError'
  }
}

/** Options shared by every git invocation: real paths and never prompt. */
const GIT_PREFIX = ['-c', 'core.quotepath=false']

/** Runs a program and resolves with its exit code and output. Never rejects. */
export function runProcess(
  file: string,
  args: string[],
  options: { cwd?: string; signal?: AbortSignal; env?: Record<string, string> } = {}
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
        signal: options.signal,
        env: { ...process.env, ...options.env }
      },
      (err, stdout, stderr) => {
        if (!err) return resolve({ code: 0, stdout, stderr })
        const e = err as NodeJS.ErrnoException & { code?: unknown }
        const code = typeof e.code === 'number' ? e.code : -1
        // Spawn failures (ENOENT, aborted) have no stderr: surface the message.
        resolve({ code, stdout: stdout ?? '', stderr: stderr || e.message })
      }
    )
  })
}

/** Human-readable form of a git command line, for error notices. */
export function formatGitCommand(args: string[]): string {
  return ['git', ...GIT_PREFIX, ...args].map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ')
}

/** Runs git in `cwd`; resolves with the raw result, never rejects. */
export function runGit(cwd: string, args: string[], signal?: AbortSignal): Promise<ProcessResult> {
  return runProcess('git', [...GIT_PREFIX, ...args], {
    cwd,
    signal,
    env: { GIT_TERMINAL_PROMPT: '0' }
  })
}

/**
 * Starts git for a command that may keep running (an external GUI tool) and
 * does not wait for it: resolves with its result if it ends within `graceMs`
 * (so quick failures are still reported), otherwise with null and lets it run.
 */
export function startGit(cwd: string, args: string[], graceMs = 1500): Promise<ProcessResult | null> {
  return new Promise((resolve) => {
    const child = spawn('git', [...GIT_PREFIX, ...args], {
      cwd,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    })
    let stderr = ''
    child.stderr!.setEncoding('utf8').on('data', (d: string) => { stderr = (stderr + d).slice(-8192) })
    const timer = setTimeout(() => {
      child.stderr!.destroy()
      child.unref()
      resolve(null)
    }, graceMs)
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stdout: '', stderr: err.message }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout: '', stderr }) })
  })
}

/** Runs git and returns stdout, or throws a GitError with a readable message. */
export async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
  const res = await runGit(cwd, args, signal)
  if (res.code !== 0) {
    const first = res.stderr.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
    throw new GitError(first || `git exited with code ${res.code}`, formatGitCommand(args), res.stderr, res.code)
  }
  return res.stdout
}
