// `status` handler: the snapshot of local changes of a workspace, with the
// changelist state reconciled against it and saved in the worktree's git-dir.
import { gitDirOf, updateChangelistState } from './changelist-store.ts'
import { difftoolConfigured, git } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { reconcile } from './shared/changelists.ts'
import { parseNumstatZ, parsePorcelainV2, type LineCounts, type PorcelainStatus } from './shared/porcelain.ts'
import type { BranchStatus, FileEntry, StatusResult } from './shared/protocol.ts'

export const STATUS_ARGS = ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']

/** Tree object of an empty repository: what "HEAD" means before the first commit. */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/** Reads and parses `git status` for the repository containing `cwd`. */
export async function readStatus(cwd: string, signal?: AbortSignal): Promise<PorcelainStatus> {
  return parsePorcelainV2(await git(cwd, STATUS_ARGS, signal))
}

/** Branch name, upstream and ↑/↓ as the panel header shows them. */
export function branchOf(status: PorcelainStatus): BranchStatus {
  const b = status.branch
  return { name: b?.head ?? null, upstream: b?.upstream ?? null, ahead: b?.ahead ?? 0, behind: b?.behind ?? 0 }
}

/** Added/removed lines of every versioned change (index + worktree) against HEAD. */
async function readLineCounts(cwd: string, base: string, signal?: AbortSignal): Promise<Map<string, LineCounts>> {
  return parseNumstatZ(await git(cwd, ['diff', '--numstat', '-z', '-M', '--no-ext-diff', base, '--'], signal))
}

export async function statusHandler(_input: unknown, ctx: HandlerContext): Promise<StatusResult> {
  const workspace = await ctx.workspace()
  const root = await ctx.repoTop()
  const status = await readStatus(root, ctx.signal)
  const [counts, gitDir, difftool] = await Promise.all([
    readLineCounts(root, status.branch?.oid ? 'HEAD' : EMPTY_TREE, ctx.signal),
    gitDirOf(root, ctx.signal),
    difftoolConfigured(root, ctx.signal)
  ])
  const state = updateChangelistState(gitDir, (s) => reconcile(s, status.files))

  const files: FileEntry[] = status.files.map((f) => {
    const lines = f.status === '?' ? undefined : counts.get(f.path)
    return {
      ...f,
      additions: lines?.additions ?? null,
      deletions: lines?.deletions ?? null,
      changelistId: f.status === '?' ? null : state.assignments[f.path] ?? state.activeId
    }
  })
  return {
    ok: true,
    workspace,
    root,
    branch: branchOf(status),
    files,
    changelists: state.changelists,
    activeId: state.activeId,
    checked: state.checked,
    difftool: difftool !== null
  }
}
