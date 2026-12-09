// `openDiff` and `openDifftool` handlers: one changed file's diff in Orca's
// own diff tab (through the orca CLI), and the user's configured git difftool.
import { difftoolConfigured, formatCommand, formatGitCommand, GitError, runGit, startGit, type ProcessResult } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { outsideWorkspace, workspacePath } from './editor.ts'
import { orcaCli } from './orca-cli.ts'
import type { DiffInput, FileChange, OpenDiffResult, OpenDifftoolResult } from './shared/protocol.ts'
import { EMPTY_TREE, readStatus } from './status.ts'

/** The changed file `path` names, or null when it has no local changes. */
export async function findChange(top: string, path: string, signal?: AbortSignal): Promise<{ file: FileChange; hasHead: boolean } | null> {
  const status = await readStatus(top, signal)
  const file = status.files.find((f) => f.path === path)
  return file ? { file, hasHead: Boolean(status.branch?.oid) } : null
}

/** Opens the configured git difftool on one changed file, without waiting for it to close. */
export async function openDifftoolHandler(input: Partial<DiffInput>, ctx: HandlerContext): Promise<OpenDifftoolResult> {
  if (typeof input.path !== 'string' || !input.path) return { ok: false, error: 'Falta la ruta del archivo.' }
  const top = await ctx.repoTop()
  const tool = await difftoolConfigured(top, ctx.signal)
  if (!tool) return { ok: false, error: 'No hay ningún difftool configurado en git (diff.tool).' }
  const change = await findChange(top, input.path, ctx.signal)
  if (!change) return { ok: false, error: `${input.path} no tiene cambios locales.` }
  const { file, hasHead } = change
  const base = ['--literal-pathspecs', 'difftool', '--no-prompt', ...(tool.gui ? ['--gui'] : [])]
  const args = file.status === '?'
    ? [...base, '--no-index', '--', '/dev/null', file.path]
    : [...base, '-M', hasHead ? 'HEAD' : EMPTY_TREE, '--', ...(file.origPath !== undefined ? [file.origPath] : []), file.path]
  const res = await startGit(top, args)
  // --no-index exits 1 when the files differ, like git diff.
  if (res && res.code !== 0 && !(res.code === 1 && file.status === '?')) {
    const first = res.stderr.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
    return { ok: false, error: first || `git difftool terminó con código ${res.code}`, command: formatGitCommand(args), detail: res.stderr }
  }
  return { ok: true }
}

/**
 * The working tree differs from the index for `path`. When it does not, every
 * change is in the index and only Orca's staged diff shows it.
 */
async function hasUnstagedChanges(top: string, path: string, signal?: AbortSignal): Promise<boolean> {
  const args = ['--literal-pathspecs', 'diff', '--quiet', '--no-ext-diff', '--', path]
  const res = await runGit(top, args, signal)
  if (res.code !== 0 && res.code !== 1) throw new GitError(res.stderr.trim() || 'git diff falló', formatGitCommand(args), res.stderr, res.code)
  return res.code === 1
}

/**
 * Opens one changed file's diff in Orca's own diff tab (`orca file diff`), as
 * its Source Control does, and brings the user to it.
 */
export async function openDiffHandler(input: Partial<DiffInput>, ctx: HandlerContext): Promise<OpenDiffResult> {
  if (typeof input.path !== 'string' || !input.path) return { ok: false, error: 'Falta la ruta del archivo.' }
  const top = await ctx.repoTop()
  const change = await findChange(top, input.path, ctx.signal)
  if (!change) return { ok: false, error: `${input.path} no tiene cambios locales.` }
  const rel = await workspacePath(ctx, input.path)
  if (rel === null) return { ok: false, error: outsideWorkspace(input.path) }
  const workspace = await ctx.workspace()
  const staged = change.file.status !== '?' && !(await hasUnstagedChanges(top, input.path, ctx.signal))
  const args = ['file', 'diff', rel, ...(staged ? ['--staged'] : []), '--worktree', `path:${workspace.path}`, '--focus', '--json']
  const res = await orcaCli()('orca', args, { signal: ctx.signal })
  const refusal = cliRefusal(res)
  if (refusal === null) return { ok: true }
  const command = formatCommand('orca', args)
  return { ok: false, error: `Orca no pudo abrir el diff: ${refusal}`, command, detail: res.stderr }
}

/** Why the orca CLI did not do it (non-zero exit or `ok: false` in its JSON), or null when it did. */
function cliRefusal(res: ProcessResult): string | null {
  let answer: { ok?: unknown; error?: { message?: unknown } } | null = null
  try {
    answer = JSON.parse(res.stdout)
  } catch {
    // Not JSON: the exit code decides.
  }
  if (res.code === 0 && answer?.ok !== false) return null
  if (typeof answer?.error?.message === 'string') return answer.error.message
  // Spawn failed, or cmd.exe could not find it.
  if (/ENOENT|not recognized|no se reconoce/i.test(res.stderr)) {
    return 'no se encontró el CLI de Orca (orca.cmd en resources\\bin de Orca, u `orca` en el PATH).'
  }
  return (res.stderr || res.stdout).trim().split(/\r?\n/)[0] || `exit code ${res.code}`
}
