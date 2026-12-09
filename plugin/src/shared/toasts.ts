// The panel's toast stack, as Orca's own toasts behave: at most a few shown,
// newest last; a toast with the key of a shown one replaces it in place
// ("Generando…" → "Mensaje generado"); each closes itself after a time that
// depends on what it says; hovering the stack pauses every countdown. Pure:
// time comes in as `now` (ms); panel/toaster.ts draws it and keeps one timer.

export const MAX_TOASTS = 3

export type ToastKind = 'info' | 'ok' | 'err'

export type ToastInput = {
  kind: ToastKind
  text: string
  /** Same key as a shown toast: replaces it instead of stacking. */
  key?: string
  /** Label of the toast's button, when it has one. */
  action?: string
}

export type ToastItem = ToastInput & {
  id: number
  /** Time left before it closes, counted from `startedAt`. */
  remaining: number
  /** When its countdown last (re)started; null while the stack is paused. */
  startedAt: number | null
}

export type ToastQueue = { items: ToastItem[]; nextId: number; paused: boolean }

export const emptyToasts = (): ToastQueue => ({ items: [], nextId: 1, paused: false })

/** How long a toast stays: a button needs time to be pressed, an error time to be read. */
function durationOf(t: ToastInput): number {
  if (t.action) return 20_000
  return t.kind === 'err' ? 8_000 : 4_000
}

export function addToast(q: ToastQueue, input: ToastInput, now: number): ToastQueue {
  const fresh = (id: number): ToastItem => ({ ...input, id, remaining: durationOf(input), startedAt: q.paused ? null : now })
  const same = input.key === undefined ? -1 : q.items.findIndex((t) => t.key === input.key)
  if (same >= 0) {
    const items = q.items.slice()
    items[same] = fresh(items[same].id)
    return { ...q, items }
  }
  const items = [...q.items, fresh(q.nextId)].slice(-MAX_TOASTS)
  return { ...q, items, nextId: q.nextId + 1 }
}

export function dismissToast(q: ToastQueue, id: number): ToastQueue {
  return { ...q, items: q.items.filter((t) => t.id !== id) }
}

/** Ids of the toasts whose time has run out at `now`. */
export function expiredToasts(q: ToastQueue, now: number): number[] {
  return q.items.filter((t) => t.startedAt !== null && now - t.startedAt >= t.remaining).map((t) => t.id)
}

/** Milliseconds until the next toast closes, or null when none is counting down. */
export function msUntilNextExpiry(q: ToastQueue, now: number): number | null {
  const left = q.items.filter((t) => t.startedAt !== null).map((t) => Math.max(0, t.remaining - (now - t.startedAt!)))
  return left.length ? Math.min(...left) : null
}

/** The pointer is over the stack: every countdown stops where it is. */
export function pauseToasts(q: ToastQueue, now: number): ToastQueue {
  if (q.paused) return q
  const items = q.items.map((t) => (t.startedAt === null ? t : { ...t, remaining: Math.max(0, t.remaining - (now - t.startedAt)), startedAt: null }))
  return { ...q, items, paused: true }
}

/** The pointer left the stack: every countdown goes on from where it stopped. */
export function resumeToasts(q: ToastQueue, now: number): ToastQueue {
  if (!q.paused) return q
  return { ...q, items: q.items.map((t) => ({ ...t, startedAt: now })), paused: false }
}
