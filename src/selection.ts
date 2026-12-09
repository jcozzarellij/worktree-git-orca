// `setChecked` handler: checks or unchecks files of the commit selection
// (ADR-0001). The selection lives in the changelist state of the worktree's
// git-dir, so it survives restarts; it is reconciled against git status so
// it only ever holds paths that have changes.
import { gitDirOf, updateChangelistState } from './changelist-store.ts'
import type { HandlerContext } from './handlers.ts'
import { reconcile, type ChangelistState } from './shared/changelists.ts'
import type { PorcelainStatus } from './shared/porcelain.ts'
import type { SetCheckedResult } from './shared/protocol.ts'
import { setChecked } from './shared/selection.ts'
import { readStatus } from './status.ts'

export type Reconciled = { cwd: string; gitDir: string; status: PorcelainStatus; state: ChangelistState }

/**
 * Reads git status of `cwd` and updates its changelist state: reconciled
 * against the current changes, then `transform`ed, then reconciled again so
 * the transform cannot leave paths without changes behind.
 */
export async function updateReconciled(
  cwd: string,
  transform: (state: ChangelistState) => ChangelistState = (s) => s,
  signal?: AbortSignal
): Promise<Reconciled> {
  const [status, gitDir] = await Promise.all([readStatus(cwd, signal), gitDirOf(cwd, signal)])
  const state = updateChangelistState(gitDir, (s) => reconcile(transform(reconcile(s, status.files)), status.files))
  return { cwd, gitDir, status, state }
}

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === 'string')

export async function setCheckedHandler(
  input: { paths?: unknown; checked?: unknown },
  ctx: HandlerContext
): Promise<SetCheckedResult> {
  if (!isStringArray(input.paths) || typeof input.checked !== 'boolean') {
    return { ok: false, error: 'setChecked necesita { paths: string[], checked: boolean }.' }
  }
  const paths = input.paths
  const value = input.checked
  const { path } = await ctx.workspace()
  const { state } = await updateReconciled(path, (s) => setChecked(s, paths, value), ctx.signal)
  return { ok: true, checked: state.checked }
}
