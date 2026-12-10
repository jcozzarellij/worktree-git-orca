// Fetch and Pull from the toolbar (ticket #9): progress on the button, the
// header's ↑/↓ updated from the branch the worker returns and flashed, so a
// success needs no toast (#14 follow-up); failures, and a branch without
// upstream, still get one. Pull changes the
// working tree, so it waits behind pending checkbox writes. Pull con rebase
// is the same request with `rebase`: offered when Pull
// fails on a diverged branch and when a push finds remote commits.
import type { BranchStatus, RemoteResult } from '../src/shared/protocol.ts'
import { failureMessage, failureText, type PanelBridge } from './bridge.ts'
import type { Activity, WriteQueue } from './work.ts'

export type RemoteSyncDeps = PanelBridge & {
  writes: WriteQueue
  activity: Activity
  applyBranch: (branch: BranchStatus) => void
  /** Briefly highlights the header's ↑/↓: where a Fetch or Pull shows its result. */
  flashSync: () => void
}


export function remoteSync(deps: RemoteSyncDeps) {
  const fetchBtn = document.getElementById('fetch') as HTMLButtonElement
  const pullBtn = document.getElementById('pull') as HTMLButtonElement

  function render(): void {
    fetchBtn.disabled = pullBtn.disabled = deps.activity.remoteBusy()
    fetchBtn.classList.toggle('busy', deps.activity.syncing() === 'fetch')
    pullBtn.classList.toggle('busy', deps.activity.syncing() === 'pull')
  }

  async function sync(kind: 'fetch' | 'pull', rebase = false): Promise<void> {
    if (deps.activity.remoteBusy()) return
    deps.activity.set({ syncing: kind })
    try {
      const run = () => deps.request<RemoteResult>(kind, { ...deps.wsInput(), ...(rebase ? { rebase: true } : {}) })
      const res = kind === 'pull' ? await deps.writes.enqueue(run) : await run()
      if (res.ok) {
        deps.applyBranch(res.branch)
        if (rebase) deps.toast(`Pull con rebase hecho: tus commits quedan encima de los de ${res.branch.upstream ?? 'origin'}. Ya puedes hacer Push.`, 'ok')
        else if (res.branch.upstream) deps.flashSync()
        else deps.toast(`${kind === 'pull' ? 'Pull' : 'Fetch'} hecho; la rama no tiene upstream, no hay ↑/↓ que mostrar.`)
      } else if ('diverged' in res) {
        deps.toast(failureMessage(res), 'err', { label: 'Pull con rebase', run: () => void sync('pull', true) })
      } else {
        deps.toast(failureMessage(res), 'err')
      }
    } catch (err) {
      deps.toast(failureText(err), 'err')
    } finally {
      deps.activity.set({ syncing: null })
      void deps.refresh()
    }
  }

  fetchBtn.addEventListener('click', () => void sync('fetch'))
  pullBtn.addEventListener('click', () => void sync('pull'))
  deps.activity.onChange(render)
  render()
  return { pull: () => sync('pull'), pullRebase: () => sync('pull', true) }
}
