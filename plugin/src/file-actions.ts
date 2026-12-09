// File actions of the context menu (ticket #7): rollback, deleteFiles and
// addToVcs. Each one reads the current status first so it acts on what the
// files are now (not on a stale poll), ignores paths without changes, and
// leaves the changelist state reconciled in the worktree's git-dir.
// Paths are repo-relative (as in the status snapshot), so git runs from the
// repository root.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './git.ts'
import { gitWithPaths } from './commit.ts'
import type { HandlerContext } from './handlers.ts'
import { updateReconciled } from './selection.ts'
import { readStatus } from './status.ts'
import type { FileChange, FileActionInput, FileActionResult } from './shared/protocol.ts'
import { setChecked } from './shared/selection.ts'

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === 'string')

/** Repository root of the workspace and its changed files named in `paths`. */
async function target(input: Partial<FileActionInput>, ctx: HandlerContext) {
  const { path } = await ctx.workspace()
  const top = (await git(path, ['rev-parse', '--show-toplevel'], ctx.signal)).trim()
  const wanted = new Set(isStringArray(input.paths) ? input.paths : [])
  const status = await readStatus(top, ctx.signal)
  const files = status.files.filter((f) => wanted.has(f.path))
  return { top, files, hasHead: status.branch?.oid != null }
}

const pathsOf = (files: FileChange[]) => files.map((f) => f.path).sort()

/**
 * Rollback: modified and deleted files go back to HEAD (index and working
 * tree); a rename restores its old path and removes the new one; added files
 * leave the index and become unversioned, kept on disk and unchecked.
 * Unversioned files are not touched.
 */
export async function rollbackHandler(input: Partial<FileActionInput>, ctx: HandlerContext): Promise<FileActionResult> {
  const { top, files, hasHead } = await target(input, ctx)
  const { gitDir } = await updateReconciled(top, undefined, ctx.signal)
  // Added files that were then deleted from disk ('D' without a HEAD version) restore fine too.
  const added = files.filter((f) => f.status === 'A')
  const restored = files.filter((f) => f.status === 'M' || f.status === 'D' || f.status === 'R')
  if (added.length) await gitWithPaths(top, gitDir, ['rm', '--cached', '-f', '-q'], pathsOf(added), ctx.signal)
  if (restored.length) {
    if (!hasHead) return { ok: false, error: 'El repositorio no tiene commits: no hay HEAD al que volver.' }
    const paths = restored.flatMap((f) => (f.origPath !== undefined ? [f.path, f.origPath] : [f.path]))
    await gitWithPaths(top, gitDir, ['restore', '--source=HEAD', '--staged', '--worktree'], paths, ctx.signal)
  }
  const unversioned = pathsOf(added)
  await updateReconciled(top, (s) => setChecked(s, unversioned, false), ctx.signal)
  return { ok: true, paths: pathsOf([...added, ...restored]) }
}

/**
 * Delete: removes the files from disk. Unversioned and just-added files
 * disappear from the panel (added ones also leave the index); versioned ones
 * stay as deleted in their changelist. A deleted rename leaves its old path
 * deleted, in the rename's changelist. Already deleted files are skipped.
 */
export async function deleteFilesHandler(input: Partial<FileActionInput>, ctx: HandlerContext): Promise<FileActionResult> {
  const { top, files } = await target(input, ctx)
  const { gitDir, state } = await updateReconciled(top, undefined, ctx.signal)
  const doomed = files.filter((f) => f.status !== 'D')
  const unstaged = doomed.filter((f) => f.status === 'A' || f.status === 'R')
  if (unstaged.length) await gitWithPaths(top, gitDir, ['rm', '--cached', '-f', '-q'], pathsOf(unstaged), ctx.signal)
  for (const f of doomed) rmSync(join(top, f.path), { force: true })
  // The old path of a rename now shows as deleted: keep it where the rename was.
  const inherited = doomed.flatMap((f) =>
    f.origPath !== undefined && state.assignments[f.path] ? [[f.origPath, state.assignments[f.path]] as const] : []
  )
  await updateReconciled(
    top,
    (s) => ({ ...s, assignments: { ...s.assignments, ...Object.fromEntries(inherited) } }),
    ctx.signal
  )
  return { ok: true, paths: pathsOf(doomed) }
}

/** Add to VCS: `git add` of the unversioned files; they join the active changelist, checked. */
export async function addToVcsHandler(input: Partial<FileActionInput>, ctx: HandlerContext): Promise<FileActionResult> {
  const { top, files } = await target(input, ctx)
  const { gitDir } = await updateReconciled(top, undefined, ctx.signal)
  const added = pathsOf(files.filter((f) => f.status === '?'))
  if (added.length) await gitWithPaths(top, gitDir, ['add'], added, ctx.signal)
  await updateReconciled(
    top,
    (s) => setChecked({ ...s, assignments: { ...s.assignments, ...Object.fromEntries(added.map((p) => [p, s.activeId])) } }, added, true),
    ctx.signal
  )
  return { ok: true, paths: added }
}

export const fileActionHandlers = {
  rollback: rollbackHandler,
  deleteFiles: deleteFilesHandler,
  addToVcs: addToVcsHandler
}
