// `diff` and `openDifftool` handlers: one changed file's unified diff against
// HEAD (index and working tree together), parsed into lines for the panel's
// diff view, and the user's configured git difftool on that file.
import { formatGitCommand, git, GitError, runGit, startGit } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { parseUnifiedDiff } from './shared/diff.ts'
import type { DiffInput, DiffResult, FileChange, OpenDifftoolResult } from './shared/protocol.ts'
import { EMPTY_TREE, readStatus } from './status.ts'

/** Repository root of the request's workspace: status paths are relative to it. */
export async function repoTop(ctx: HandlerContext): Promise<string> {
  const { path } = await ctx.workspace()
  return (await git(path, ['rev-parse', '--show-toplevel'], ctx.signal)).trim()
}

/** The changed file `path` names, or null when it has no local changes. */
export async function findChange(top: string, path: string, signal?: AbortSignal): Promise<{ file: FileChange; hasHead: boolean } | null> {
  const status = await readStatus(top, signal)
  const file = status.files.find((f) => f.path === path)
  return file ? { file, hasHead: Boolean(status.branch?.oid) } : null
}

/** `git diff` text of one change against HEAD (or the empty tree before the first commit). */
async function diffText(top: string, file: FileChange, hasHead: boolean, signal?: AbortSignal): Promise<string> {
  const common = ['--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-textconv']
  if (file.status === '?') {
    // Unversioned: against nothing. --no-index exits 1 when the files differ.
    const args = [...common, '--no-index', '--', '/dev/null', file.path]
    const res = await runGit(top, args, signal)
    if (res.code !== 0 && res.code !== 1) throw new GitError(res.stderr.trim() || 'git diff falló', formatGitCommand(args), res.stderr, res.code)
    return res.stdout
  }
  const paths = file.origPath !== undefined ? [file.origPath, file.path] : [file.path]
  return git(top, [...common, '-M', hasHead ? 'HEAD' : EMPTY_TREE, '--', ...paths], signal)
}

/** A git difftool is configured (otherwise `git difftool` falls back to vimdiff). */
export async function difftoolConfigured(top: string, signal?: AbortSignal): Promise<{ gui: boolean } | null> {
  const get = async (key: string) => (await runGit(top, ['config', '--get', key], signal)).stdout.trim()
  if (await get('diff.tool')) return { gui: false }
  if (await get('diff.guitool')) return { gui: true }
  return null
}

/** Opens the configured git difftool on one changed file, without waiting for it to close. */
export async function openDifftoolHandler(input: Partial<DiffInput>, ctx: HandlerContext): Promise<OpenDifftoolResult> {
  if (typeof input.path !== 'string' || !input.path) return { ok: false, error: 'Falta la ruta del archivo.' }
  const top = await repoTop(ctx)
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

export async function diffHandler(input: Partial<DiffInput>, ctx: HandlerContext): Promise<DiffResult> {
  if (typeof input.path !== 'string' || !input.path) return { ok: false, error: 'Falta la ruta del archivo.' }
  const top = await repoTop(ctx)
  const change = await findChange(top, input.path, ctx.signal)
  if (!change) return { ok: false, error: `${input.path} no tiene cambios locales.` }
  const { file, hasHead } = change
  const [text, difftool] = await Promise.all([diffText(top, file, hasHead, ctx.signal), difftoolConfigured(top, ctx.signal)])
  return {
    ok: true,
    path: file.path,
    ...(file.origPath !== undefined ? { origPath: file.origPath } : {}),
    status: file.status,
    ...parseUnifiedDiff(text),
    hasDifftool: difftool !== null
  }
}
