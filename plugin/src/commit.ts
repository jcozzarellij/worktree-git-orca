// `commit` handler (ADR-0001): commits exactly the commit selection, whatever
// is in git's index. Checked unversioned files are added first, then
// `git commit --only` takes the checked paths from the working tree and leaves
// every other index entry as it was.
// Amend and push (ticket #9) will extend CommitInput with options.
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import type { CommitInput, CommitResult } from './shared/protocol.ts'
import { updateReconciled } from './selection.ts'

/**
 * Runs `git <args> --pathspec-from-file=<file> --pathspec-file-nul` with
 * `paths` taken literally: no command-line length limit, no glob magic.
 */
export async function gitWithPaths(cwd: string, gitDir: string, args: string[], paths: string[], signal?: AbortSignal): Promise<string> {
  const file = join(gitDir, `orca-pathspec.${process.pid}.tmp`)
  writeFileSync(file, paths.join('\0') + '\0')
  try {
    return await git(cwd, ['--literal-pathspecs', ...args, `--pathspec-from-file=${file}`, '--pathspec-file-nul'], signal)
  } finally {
    rmSync(file, { force: true })
  }
}

export async function commitHandler(input: Partial<CommitInput>, ctx: HandlerContext): Promise<CommitResult> {
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  const { path } = await ctx.workspace()
  // Status paths are relative to the repository root: run everything from there.
  const top = (await git(path, ['rev-parse', '--show-toplevel'], ctx.signal)).trim()
  const { gitDir, status, state } = await updateReconciled(top, undefined, ctx.signal)

  const checked = new Set(state.checked)
  const files = status.files.filter((f) => checked.has(f.path))

  if (!files.length) return { ok: false, error: 'No hay archivos marcados para commit.' }
  if (!message) return { ok: false, error: 'Escribe un mensaje de commit.' }

  const paths = files.map((f) => f.path)
  const unversioned = files.filter((f) => f.status === '?').map((f) => f.path)
  if (unversioned.length) await gitWithPaths(top, gitDir, ['add'], unversioned, ctx.signal)
  // A rename is committed whole: the old path's deletion goes with it.
  const pathspec = [...paths, ...files.flatMap((f) => (f.origPath !== undefined ? [f.origPath] : []))]
  await gitWithPaths(top, gitDir, ['commit', '--only', '-m', message], pathspec, ctx.signal)
  const hash = (await git(top, ['rev-parse', '--short', 'HEAD'], ctx.signal)).trim()
  // Committed files no longer have changes: drop them from the selection now.
  await updateReconciled(top, undefined, ctx.signal)
  return { ok: true, hash, files: paths.sort() }
}
