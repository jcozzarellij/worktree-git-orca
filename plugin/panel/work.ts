// Shared bookkeeping of the panel's writes and long operations.
//
// WriteQueue: writes (checkbox saves, commit, pull) run one after another in
// click order; a status read while any is pending keeps the local selection.
//
// Activity: the commit or remote operation running now. The commit zone and
// the toolbar's Fetch/Pull both draw from it, so a push from Commit and Push
// and a Pull never overlap.

export type WriteQueue = {
  enqueue: <T>(run: () => Promise<T>) => Promise<T>
  /** Writes queued or running. */
  pending: () => number
  /** Resolves once every write queued so far has finished (failed ones too). */
  idle: () => Promise<unknown>
}

export function writeQueue(): WriteQueue {
  let pending = 0
  let tail: Promise<unknown> = Promise.resolve()
  return {
    enqueue<T>(run: () => Promise<T>): Promise<T> {
      pending++
      const next = tail.then(run).finally(() => {
        pending--
      })
      tail = next.catch(() => undefined)
      return next
    },
    pending: () => pending,
    idle: () => tail
  }
}

export type Committing = null | 'commit' | 'push'
export type Syncing = null | 'fetch' | 'pull'

export type Activity = {
  /** 'commit' or 'push' (Commit and Push) while a commit request runs. */
  committing: () => Committing
  /** Fetch or Pull running from the toolbar. */
  syncing: () => Syncing
  /** No push may start: a Commit and Push or a Fetch/Pull is running. */
  remoteBusy: () => boolean
  set: (patch: { committing?: Committing; syncing?: Syncing }) => void
  onChange: (listener: () => void) => void
}

export function activity(): Activity {
  let committing: Committing = null
  let syncing: Syncing = null
  const listeners: Array<() => void> = []
  return {
    committing: () => committing,
    syncing: () => syncing,
    remoteBusy: () => syncing !== null || committing === 'push',
    set(patch) {
      if (patch.committing !== undefined) committing = patch.committing
      if (patch.syncing !== undefined) syncing = patch.syncing
      for (const l of listeners) l()
    },
    onChange: (listener) => void listeners.push(listener)
  }
}
