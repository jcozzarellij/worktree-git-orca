// File actions of the panel (ticket #7): Rollback and Delete (both confirmed
// with the list of files), Add to VCS, Jump to Source, and the diff (#14):
// Show Diff opens Orca's own diff tab, Open in Difftool the git difftool. The worker does the
// work and decides what each file needs; the panel asks, reports and refreshes.
import type { Failure, FileActionResult, OpenDiffResult, OpenDifftoolResult, OpenInEditorResult } from '../src/shared/protocol.ts'
import { failureMessage, failureText, plural as count, type PanelBridge } from './bridge.ts'
import { confirmDialog } from './dialog.ts'

const plural = (n: number) => count(n, 'archivo')

export function fileActions(deps: PanelBridge) {
  async function call<T extends { ok: true }>(name: string, paths: string[]): Promise<T | Failure> {
    try {
      return await deps.request<T | Failure>(name, { ...deps.wsInput(), paths })
    } catch (err) {
      return { ok: false, error: failureText(err) }
    }
  }

  /** Runs a write action, reports it and refreshes the tree. */
  async function write(name: string, paths: string[], done: (n: number) => string): Promise<void> {
    const res = await call<Extract<FileActionResult, { ok: true }>>(name, paths)
    if (res.ok) deps.toast(done(res.paths.length), 'ok')
    else deps.toast(failureMessage(res), 'err')
    await deps.refresh()
  }

  /** Rollback (Ctrl+Alt+Z), after confirming the files. */
  async function rollback(paths: string[]): Promise<void> {
    if (!paths.length) return
    const ok = await confirmDialog({
      title: 'Rollback Changes',
      message: `Se descartarán los cambios locales de ${plural(paths.length)}. Los archivos añadidos volverán a Unversioned Files sin borrarse.`,
      list: paths,
      okLabel: 'Rollback',
      danger: true
    })
    if (ok) await write('rollback', paths, (n) => `Rollback de ${plural(n)}.`)
  }

  /** Delete (Supr), after confirming the files. */
  async function remove(paths: string[]): Promise<void> {
    if (!paths.length) return
    const ok = await confirmDialog({
      title: 'Delete',
      message: `Se borrarán del disco ${plural(paths.length)}. Los versionados quedarán como borrados en su changelist.`,
      list: paths,
      okLabel: 'Borrar',
      danger: true
    })
    if (ok) await write('deleteFiles', paths, (n) => `${plural(n)} borrado${n === 1 ? '' : 's'}.`)
  }

  /** Add to VCS (Alt+Mayús+A; Ctrl+Alt+A is Orca's): no confirmation, like PyCharm. */
  async function addToVcs(paths: string[]): Promise<void> {
    if (paths.length) await write('addToVcs', paths, (n) => `${plural(n)} añadido${n === 1 ? '' : 's'} a git.`)
  }

  /** Jump to Source (F4): opens the files in Orca's editor. */
  async function jumpToSource(paths: string[]): Promise<void> {
    if (!paths.length) return
    const res = await call<Extract<OpenInEditorResult, { ok: true }>>('openInEditor', paths)
    if (!res.ok) deps.toast(res.error, 'err')
  }

  /** A request about one file that only reports a failure. */
  async function single(name: string, path: string): Promise<void> {
    try {
      const res = await deps.request<OpenDiffResult | OpenDifftoolResult>(name, { ...deps.wsInput(), path })
      if (!res.ok) deps.toast(failureMessage(res), 'err')
    } catch (err) {
      deps.toast(failureText(err), 'err')
    }
  }

  /** Show Diff (double-click, Enter, Ctrl+D): the file's diff in Orca's own diff tab. */
  const showDiff = (path: string) => single('openDiff', path)

  /** Open in Difftool: the git difftool the user configured. */
  const openDifftool = (path: string) => single('openDifftool', path)

  return { rollback, remove, addToVcs, jumpToSource, showDiff, openDifftool }
}

export type FileActions = ReturnType<typeof fileActions>
