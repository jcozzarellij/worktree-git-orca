// The panel <-> worker seam. Each handler gets its input and a context that
// resolves the workspace lazily; it returns a JSON result. Expected failures
// (git errors, no workspace) become `{ ok: false, error, command }` results so
// the panel can show them as notices; anything else is a bug and is rethrown.
import type { OrcaWorkerApi } from 'orca/worker'
import { GitError, repoTop } from './git.ts'
import { BehindRemoteError } from './remote.ts'
import { WorkspaceError, resolveWorkspace } from './workspace.ts'
import { ChangelistError } from './shared/changelist-ops.ts'
import type { Failure, PushBehindFailure, WorkspaceInfo } from './shared/protocol.ts'

export type HandlerContext = {
  orca: OrcaWorkerApi
  signal: AbortSignal
  /** The workspace the request is about (focused one unless input.workspaceId). */
  workspace: () => Promise<WorkspaceInfo>
  /** Root of the workspace's repository: where every git command of the request runs. */
  repoTop: () => Promise<string>
}

export type Handler = (input: any, ctx: HandlerContext) => unknown | Promise<unknown>

export function toFailure(err: unknown): Failure | PushBehindFailure | null {
  if (err instanceof BehindRemoteError) {
    return { ok: false, error: err.message, command: err.command, incoming: err.incoming, branch: err.branch }
  }
  if (err instanceof GitError) {
    return { ok: false, error: err.message, command: err.command, detail: err.stderr }
  }
  if (err instanceof WorkspaceError) return { ok: false, error: err.message }
  if (err instanceof ChangelistError) return { ok: false, error: err.message }
  return null
}

export function registerHandlers(orca: OrcaWorkerApi, handlers: Record<string, Handler>): void {
  for (const [name, handler] of Object.entries(handlers)) {
    orca.panels.handle(name, async (input, { signal }) => {
      const data = (input ?? {}) as Record<string, unknown>
      let workspace: Promise<WorkspaceInfo> | undefined
      let top: Promise<string> | undefined
      const ctx: HandlerContext = {
        orca,
        signal,
        workspace: () => (workspace ??= resolveWorkspace(orca, data.workspaceId as string | undefined, signal)),
        repoTop: () => (top ??= ctx.workspace().then((w) => repoTop(w.path, signal)))
      }
      try {
        return (await handler(data, ctx)) as any
      } catch (err) {
        const failure = toFailure(err)
        if (failure) return failure
        orca.log(`handler ${name} failed: ${(err as Error)?.stack ?? err}`)
        throw err
      }
    })
  }
}
