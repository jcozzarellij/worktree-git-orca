// Changelist handlers: create, update, delete, setActive and moveFiles. Each
// one reconciles the saved state with the current `git status` first (so a
// file changed since the last poll can be moved, and a stale path cannot), then
// applies a pure operation from shared/changelist-ops.ts and saves the result
// in the worktree's git-dir (ADR-0002). The panel refreshes `status` afterwards.
import { gitDirOf, updateChangelistState } from './changelist-store.ts'
import type { Handler, HandlerContext } from './handlers.ts'
import { readStatus } from './status.ts'
import {
  createChangelist,
  deleteChangelist,
  moveFiles,
  setActiveChangelist,
  updateChangelist
} from './shared/changelist-ops.ts'
import { reconcile, type ChangelistState } from './shared/changelists.ts'
import type {
  ChangelistCreateInput,
  ChangelistCreateResult,
  ChangelistDeleteInput,
  ChangelistSetActiveInput,
  ChangelistUpdateInput,
  ChangelistWriteResult,
  MoveFilesInput
} from './shared/protocol.ts'

/** Reconciles the state with the workspace's changes, then applies `op` and saves. */
async function withState(ctx: HandlerContext, op: (state: ChangelistState) => ChangelistState): Promise<ChangelistState> {
  const { path: cwd } = await ctx.workspace()
  const [status, gitDir] = await Promise.all([readStatus(cwd, ctx.signal), gitDirOf(cwd, ctx.signal)])
  return updateChangelistState(gitDir, (s) => op(reconcile(s, status.files)))
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [])
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

const written = (state: ChangelistState): ChangelistWriteResult => ({
  ok: true,
  changelists: state.changelists,
  activeId: state.activeId
})

const create: Handler = async (input: ChangelistCreateInput, ctx): Promise<ChangelistCreateResult> => {
  let id = ''
  const state = await withState(ctx, (s) => {
    const res = createChangelist(s, {
      name: text(input.name) ?? '',
      description: text(input.description),
      active: input.active === true,
      paths: strings(input.paths)
    })
    id = res.id
    return res.state
  })
  return { ...written(state), id }
}

const update: Handler = async (input: ChangelistUpdateInput, ctx) =>
  written(await withState(ctx, (s) => updateChangelist(s, {
    id: String(input.id),
    name: text(input.name),
    description: text(input.description),
    active: input.active === true ? true : undefined
  })))

const remove: Handler = async (input: ChangelistDeleteInput, ctx) =>
  written(await withState(ctx, (s) => deleteChangelist(s, String(input.id))))

const setActive: Handler = async (input: ChangelistSetActiveInput, ctx) =>
  written(await withState(ctx, (s) => setActiveChangelist(s, String(input.id))))

const move: Handler = async (input: MoveFilesInput, ctx) =>
  written(await withState(ctx, (s) => moveFiles(s, strings(input.paths), String(input.to))))

export const changelistHandlers: Record<string, Handler> = {
  'changelist.create': create,
  'changelist.update': update,
  'changelist.delete': remove,
  'changelist.setActive': setActive,
  moveFiles: move
}
