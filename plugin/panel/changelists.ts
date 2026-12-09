// Changelist actions of the panel: the New/Edit/Delete/Move dialogs and the
// requests behind them. The worker enforces the rules (unique names, active
// not deletable, unversioned files do not move); its message is shown in the
// dialog, or as a toast for actions without one.
import type { Changelist, ChangelistCreateResult, ChangelistWriteResult, Failure, StatusSnapshot } from '../src/shared/protocol.ts'
import { failureText, plural, type PanelBridge, type RequestInput } from './bridge.ts'
import { confirmDialog, openDialog } from './dialog.ts'

export type ChangelistDeps = PanelBridge & {
  snapshot: () => StatusSnapshot | null
}

type Write = ChangelistWriteResult | Failure

const NEW = '~new'

export function changelistActions(deps: ChangelistDeps) {
  const call = async <T extends Write>(name: string, input: RequestInput): Promise<T | Failure> => {
    try {
      return await deps.request<T | Failure>(name, { ...deps.wsInput(), ...input })
    } catch (err) {
      return { ok: false, error: failureText(err) }
    }
  }
  const nameOf = (id: string) => deps.snapshot()?.changelists.find((c) => c.id === id)?.name ?? id
  const files = (n: number) => plural(n, 'archivo')
  const moved = (n: number, to: string) => `${files(n)} movido${n === 1 ? '' : 's'} a «${nameOf(to)}».`

  /** New Changelist…, optionally moving `paths` into it (Move → Nueva changelist…). */
  async function create(paths: string[] = []): Promise<void> {
    const done = await openDialog({
      title: 'New Changelist',
      message: paths.length ? `Se moverán ${files(paths.length)} a la nueva changelist.` : undefined,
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
    const inList = snap.files.filter((f) => f.changelistId === id).map((f) => f.path)
    const ok = await confirmDialog({
      title: 'Delete Changelist',
      message: `¿Eliminar la changelist «${nameOf(id)}»?` +
        (inList.length ? ` Sus ${files(inList.length)} pasarán a «${nameOf(snap.activeId)}».` : ''),
      list: inList,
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
    deps.toast(res.ok ? moved(paths.length, to) : res.error, res.ok ? 'ok' : 'err')
    await deps.refresh()
  }

  /** Move to Another Changelist… (Alt+Mayús+M): pick the target for versioned `paths`, or create one. */
  async function moveDialog(requested: string[]): Promise<void> {
    const snap = deps.snapshot()
    if (!snap) return
    const byPath = new Map(snap.files.map((f) => [f.path, f]))
    const tracked = requested.flatMap((p) => {
      const f = byPath.get(p)
      return f && f.changelistId !== null ? [f] : []
    })
    if (!tracked.length) return
    const paths = tracked.map((f) => f.path)
    const current = tracked.every((f) => f.changelistId === tracked[0].changelistId) ? tracked[0].changelistId : null
    const targets = snap.changelists.filter((c) => c.id !== current)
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
        deps.toast(moved(paths.length, String(v.to)), 'ok')
      }
    })
    if (toNew) await create(paths)
    else await deps.refresh()
  }

  return { create, edit, setActive, remove, move, moveDialog }
}
