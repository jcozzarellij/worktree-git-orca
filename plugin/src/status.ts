// `status` handler: the snapshot of local changes of a workspace.
import { git } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { parsePorcelainV2, type PorcelainStatus } from './shared/porcelain.ts'
import type { StatusResult } from './shared/protocol.ts'

export const STATUS_ARGS = ['status', '--porcelain=v2', '-z', '--untracked-files=all']

/** Reads and parses `git status` for the repository containing `cwd`. */
export async function readStatus(cwd: string, signal?: AbortSignal): Promise<PorcelainStatus> {
  return parsePorcelainV2(await git(cwd, STATUS_ARGS, signal))
}

export async function statusHandler(_input: unknown, ctx: HandlerContext): Promise<StatusResult> {
  const workspace = await ctx.workspace()
  const { files } = await readStatus(workspace.path, ctx.signal)
  return { ok: true, workspace, files }
}
