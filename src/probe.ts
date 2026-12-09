// Spike helper: proves the worker can spawn `git` and `claude` inside Orca.
// Exposed as the `probe` panel handler and the `changes-panel.probe` command.
import type { OrcaWorkerApi } from 'orca/worker'
import { runGit, runProcess } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { WorkspaceError, resolveWorkspace } from './workspace.ts'
import type { ProbeOutput, ProbeResult } from './shared/protocol.ts'

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? ''
}

async function claudeVersion(cwd: string, signal?: AbortSignal): Promise<ProbeOutput> {
  const direct = await runProcess('claude', ['--version'], { cwd, signal })
  if (direct.code === 0) return { ok: true, output: firstLine(direct.stdout) }
  // npm installs ship claude.cmd, which Node only runs through a shell.
  if (process.platform === 'win32') {
    const viaShell = await runProcess(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'claude --version'], { cwd, signal })
    if (viaShell.code === 0) return { ok: true, output: firstLine(viaShell.stdout) + ' (via cmd.exe)' }
  }
  return { ok: false, output: firstLine(direct.stderr) || `exit code ${direct.code}` }
}

export async function runProbe(cwd: string, signal?: AbortSignal): Promise<ProbeResult> {
  const gitRes = await runGit(cwd, ['--version'], signal)
  const git: ProbeOutput = gitRes.code === 0
    ? { ok: true, output: firstLine(gitRes.stdout) }
    : { ok: false, output: firstLine(gitRes.stderr) || `exit code ${gitRes.code}` }
  return { ok: true, git, claude: await claudeVersion(cwd, signal), node: process.version, cwd }
}

export async function probeHandler(_input: unknown, ctx: HandlerContext): Promise<ProbeResult> {
  return runProbe((await ctx.workspace()).path, ctx.signal)
}

/** Command form: runs in the focused workspace when there is one. */
export async function probeCommand(orca: OrcaWorkerApi, signal?: AbortSignal): Promise<string> {
  let cwd = process.cwd()
  try {
    cwd = (await resolveWorkspace(orca, null, signal)).path
  } catch (err) {
    if (!(err instanceof WorkspaceError)) throw err
  }
  const res = await runProbe(cwd, signal)
  if (!res.ok) return res.error
  const text = `git: ${res.git.output} | claude: ${res.claude.output} | node ${res.node}`
  orca.log(`probe: ${text}`)
  return text
}
