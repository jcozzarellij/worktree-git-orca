// Resolves the workspace a request is about to an absolute folder on this
// machine. The worker asks Orca itself: panels may not see the workspace id.
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkspaceInfo } from './shared/protocol.ts'

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceError'
  }
}

type ListRow = { id: string; name?: string; path?: string; hostId?: string | null }

const REMOTE_PATH = /^(\\\\wsl(\.localhost|\$)\\|\/\/wsl(\.localhost|\$)\/)/i

/**
 * The focused workspace, or `workspaceId` when the panel names one.
 * Throws WorkspaceError with a readable message when it cannot be used.
 */
export async function resolveWorkspace(
  orca: OrcaWorkerApi,
  workspaceId?: string | null,
  signal?: AbortSignal
): Promise<WorkspaceInfo> {
  let id = workspaceId ?? null
  if (!id) {
    const ctx = (await orca.host.call('workspace.readContext', {}, { signal })) as { workspaceId?: string } | null
    id = ctx?.workspaceId ?? null
  }
  if (!id) throw new WorkspaceError('No hay ningún workspace enfocado en Orca.')

  const list = (await orca.host.call('workspace.list', {}, { signal })) as { workspaces: ListRow[] }
  const row = list.workspaces.find((w) => w.id === id)
  if (!row || !row.path) throw new WorkspaceError('No se encontró la carpeta del workspace enfocado.')
  if ((row.hostId && row.hostId !== 'local') || REMOTE_PATH.test(row.path)) {
    throw new WorkspaceError('El workspace es remoto (SSH o WSL); el panel solo funciona con carpetas locales.')
  }
  return { id: row.id, name: row.name ?? row.id, path: row.path }
}
