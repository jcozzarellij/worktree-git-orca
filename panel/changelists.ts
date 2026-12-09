// Changelist actions of the panel: the New/Edit/Delete/Move dialogs and the
// requests behind them. The worker enforces the rules (unique names, active
// not deletable, unversioned files do not move); its message is shown in the
// dialog, or as a toast for actions without one.
import type { Changelist, ChangelistCreateResult, ChangelistWriteResult, Failure, FileEntry, StatusSnapshot } from '../src/shared/protocol.ts'
import { confirmDialog, openDialog } from './dialog.ts'

export type ChangelistDeps = {
  snapshot: () => StatusSnapshot | null
  request: <T>(name: string, input?: Record<string, unknown>) => Promise<T>
  /** Workspace the panel shows, added to every request. */
  wsInput: () => Record<string, unknown>
  refresh: () => Promise<void>
  toast: (text: string, kind?: '' | 'ok' | 'err') => void
}

type Write = ChangelistWriteResult | Failure

const NEW = '~new'

export function changelistActions(deps: ChangelistDeps) {
  const call = async <T extends Write>(name: string, input: Record<string, unknown>): Promise<T | Failure> => {
    try {
      return await deps.request<T | Failure>(name, { ...deps.wsInput(), ...input })
    } catch (err: any) {
      return { ok: false, error: `El worker no respondió (${err?.code ?? 'error'}): ${err?.message ?? err}` }
    }
  }
  const nameOf = (id: string) => deps.snapshot()?.changelists.find((c) => c.id === id)?.name ?? id
  const plural = (n: number) => `${n} archivo${n === 1 ? '' : 's'}`

  /** New Changelist…, optionally moving `paths` into it (Move → Nueva changelist…). */
  async function create(paths: string[] = []): Promise<void> {
    const done = await openDialog({
      title: 'New Changelist',
      message: paths.length ? `Se moverán ${plural(paths.length)} a la nueva changelist.` : undefined,
      fields: [
        { kind: 'text', name: 'name', label: 'Nombre', required: true },
        { kind: 'textarea', name: 'description', label: 'Descripción' },
        { kind: 'checkbox', name: 'active', label: 'Establecer como changelist activa' }
      ],
      okLabel: 'Crear',
      onSubmit: async (v) => {
        const res = await call<ChangelistCreateResult>('changelist.create', {
          name: v.name, description: v.description, active: v.active, paths
        })
        if (!res.ok) return res.error
      }
    })
    if (done) {
      deps.toast(`Changelist «${String(done.name).trim()}» creada.`, 'ok')
      await deps.refresh()
    }
  }

  /** Edit Changelist… (F2): name, description, make active. */
  async function edit(cl: Changelist): Promise<void> {
    const isActive = deps.snapshot()?.activeId === cl.id
    const done = await openDialog({
      title: 'Edit Changelist',
      fields: [
        { kind: 'text', name: 'name', label: 'Nombre', value: cl.name, required: true },
        { kind: 'textarea', name: 'description', label: 'Descripción', value: cl.description },
        { kind: 'checkbox', name: 'active', label: 'Establecer como changelist activa', checked: isActive, disabled: isActive }
      ],
      okLabel: 'Guardar',
      onSubmit: async (v) => {
        const res = await call('changelist.update', { id: cl.id, name: v.name, description: v.description, active: v.active })
        if (!res.ok) return res.error
      }
    })
    if (done) {
      deps.toast(`Changelist «${String(done.name).trim()}» actualizada.`, 'ok')
      await deps.refresh()
    }
  }

  async function setActive(id: string): Promise<void> {
    const res = await call('changelist.setActive', { id })
    deps.toast(res.ok ? `«${nameOf(id)}» es ahora la changelist activa.` : res.error, res.ok ? 'ok' : 'err')
    await deps.refresh()
  }

  /** Delete Changelist…: asks first; its files go to the active changelist. */
  async function remove(id: string): Promise<void> {
    const snap = deps.snapshot()
    if (!snap) return
    const files = snap.files.filter((f) => f.changelistId === id).map((f) => f.path)
    const ok = await confirmDialog({
      title: 'Delete Changelist',
      message: `¿Eliminar la changelist «${nameOf(id)}»?` +
        (files.length ? ` Sus ${plural(files.length)} pasarán a «${nameOf(snap.activeId)}».` : ''),
      list: files,
      okLabel: 'Eliminar',
      danger: true
    })
    if (!ok) return
    const res = await call('changelist.delete', { id })
    deps.toast(res.ok ? `Changelist «${nameOf(id)}» eliminada.` : res.error, res.ok ? 'ok' : 'err')
    await deps.refresh()
  }

  async function move(paths: string[], to: string): Promise<void> {
    if (!paths.length) return
    const res = await call('moveFiles', { paths, to })
    deps.toast(res.ok ? `${plural(paths.length)} movido${paths.length === 1 ? '' : 's'} a «${nameOf(to)}».` : res.error, res.ok ? 'ok' : 'err')
    await deps.refresh()
  }

  /** Move to Another Changelist… (Alt+Mayús+M): pick the target, or create one. */
  async function moveDialog(tracked: FileEntry[]): Promise<void> {
    const snap = deps.snapshot()
    if (!snap || !tracked.length) return
    const current = tracked.every((f) => f.changelistId === tracked[0].changelistId) ? tracked[0].changelistId : null
    const targets = snap.changelists.filter((c) => c.id !== current)
    const paths = tracked.map((f) => f.path)
    let toNew = false
    await openDialog({
      title: 'Move to Another Changelist',
      fields: [{
        kind: 'select',
        name: 'to',
        label: 'Changelist destino',
        options: [
          ...targets.map((c) => ({ value: c.id, label: c.id === snap.activeId ? `${c.name} (activa)` : c.name })),
          { value: NEW, label: 'Nueva changelist…' }
        ]
      }],
      list: paths,
      okLabel: 'Mover',
      onSubmit: async (v) => {
        if (v.to === NEW) { toNew = true; return }
        const res = await call('moveFiles', { paths, to: v.to })
        if (!res.ok) return res.error
        deps.toast(`${plural(paths.length)} movido${paths.length === 1 ? '' : 's'} a «${nameOf(String(v.to))}».`, 'ok')
      }
    })
    if (toNew) await create(paths)
    else await deps.refresh()
  }

  return { create, edit, setActive, remove, move, moveDialog }
}
