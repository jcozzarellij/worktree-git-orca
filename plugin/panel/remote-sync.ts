// Fetch and Pull from the toolbar (ticket #9): progress on the button, the
// header's ↑/↓ updated from the branch the worker returns. Pull changes the
// working tree, so it waits behind pending checkbox writes.
import type { BranchStatus, RemoteResult } from '../src/shared/protocol.ts'
import { failureMessage, failureText, plural, type PanelBridge } from './bridge.ts'
import type { Activity, WriteQueue } from './work.ts'

export type RemoteSyncDeps = PanelBridge & {
  writes: WriteQueue
  activity: Activity
  applyBranch: (branch: BranchStatus) => void
}

function doneText(kind: 'fetch' | 'pull', { behind, upstream }: BranchStatus): string {
  if (kind === 'pull') return upstream ? `Pull: al día con ${upstream}.` : 'Pull hecho.'
  if (!upstream) return 'Fetch hecho (la rama no tiene upstream).'
  return `Fetch: ${behind ? `${plural(behind, 'commit')} por bajar de ${upstream}` : `al día con ${upstream}`}.`
}

export function remoteSync(deps: RemoteSyncDeps): void {
  const fetchBtn = document.getElementById('fetch') as HTMLButtonElement
  const pullBtn = document.getElementById('pull') as HTMLButtonElement

  function render(): void {
    fetchBtn.disabled = pullBtn.disabled = deps.activity.remoteBusy()
    fetchBtn.classList.toggle('busy', deps.activity.syncing() === 'fetch')
    pullBtn.classList.toggle('busy', deps.activity.syncing() === 'pull')
  }

  async function sync(kind: 'fetch' | 'pull'): Promise<void> {
    if (deps.activity.remoteBusy()) return
    deps.activity.set({ syncing: kind })
    try {
      const run = () => deps.request<RemoteResult>(kind, deps.wsInput())
      const res = kind === 'pull' ? await deps.writes.enqueue(run) : await run()
      if (res.ok) {
        deps.applyBranch(res.branch)
        deps.toast(doneText(kind, res.branch), 'ok')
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
}
