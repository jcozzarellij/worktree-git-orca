// Jump to Source (F4): opens files in Orca's editor. `editor.open` is a
// worker-only host method (needs workspace:write) that takes paths relative
// to the workspace root, which is not always the repository root (a folder
// workspace may sit inside a repo). `openInEditor` is also what the diff
// view (#8) uses.
import { realpathSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { HandlerContext } from './handlers.ts'
import { repoRoot } from './status.ts'
import type { OpenInEditorInput, OpenInEditorResult } from './shared/protocol.ts'

/** Real absolute form of a folder, so short (8.3) names and links compare equal. */
function real(dir: string): string {
  try {
    return realpathSync.native(dir)
  } catch {
    return dir
  }
}

/** Opens repo-relative `paths` of the request's workspace in Orca's editor, in order. */
export async function openInEditor(ctx: HandlerContext, paths: string[]): Promise<OpenInEditorResult> {
  const workspace = await ctx.workspace()
  const root = real(workspace.path)
  const top = await repoRoot(workspace.path, ctx.signal)
  const opened: string[] = []
  for (const path of paths) {
    const rel = relative(root, join(top, path))
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      return { ok: false, error: `${path} está fuera de la carpeta del workspace; Orca no puede abrirlo.` }
    }
    try {
      await ctx.orca.host.call('editor.open', { workspaceId: workspace.id, path: rel.split(sep).join('/') }, { signal: ctx.signal })
    } catch (err: any) {
      return { ok: false, error: `No se pudo abrir ${path} en el editor: ${err?.message ?? err}` }
    }
    opened.push(path)
  }
  return { ok: true, opened }
}

export async function openInEditorHandler(input: Partial<OpenInEditorInput>, ctx: HandlerContext): Promise<OpenInEditorResult> {
  const paths = Array.isArray(input.paths)
    ? input.paths.filter((p): p is string => typeof p === 'string')
    : typeof input.path === 'string' ? [input.path] : []
  if (!paths.length) return { ok: false, error: 'No hay archivos que abrir.' }
  return openInEditor(ctx, paths)
}
