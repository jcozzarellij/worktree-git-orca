// Toasts drawn like Orca's own: cards stacked above the commit zone, each with
// an icon for its kind, its text, an optional button and a close ×. They slide
// in, close themselves (src/shared/toasts.ts decides when), and the pointer
// over the stack pauses them. Cards are kept by id, so a toast replaced by
// key ("Generando…" → "Mensaje generado") updates in place. Styles live in
// index.html (.toasts, .toast).
import {
  addToast, dismissToast, emptyToasts, expiredToasts, msUntilNextExpiry, pauseToasts, resumeToasts,
  type ToastItem, type ToastKind as Kind
} from '../src/shared/toasts.ts'
import type { ToastAction, ToastKind } from './bridge.ts'
import { iconMarkup, type IconName } from './icons.ts'

const ICON: Record<Kind, IconName> = { info: 'info', ok: 'circle-check', err: 'circle-x' }
/** How long a closing card takes to fade out (see .toast.leave). */
const LEAVE_MS = 160

export function toaster(stack: HTMLElement) {
  let q = emptyToasts()
  const actions = new Map<number, ToastAction>()
  let timer: number | undefined

  function close(id: number): void {
    q = dismissToast(q, id)
    actions.delete(id)
    paint()
    schedule()
  }

  function schedule(): void {
    clearTimeout(timer)
    const wait = msUntilNextExpiry(q, Date.now())
    if (wait === null) return
    timer = window.setTimeout(() => {
      for (const id of expiredToasts(q, Date.now())) {
        q = dismissToast(q, id)
        actions.delete(id)
      }
      paint()
      schedule()
    }, wait)
  }

  function fill(card: HTMLElement, t: ToastItem): void {
    card.className = `toast ${t.kind}`
    card.setAttribute('role', t.kind === 'err' ? 'alert' : 'status')
    const [first, ...rest] = t.text.split('\n')
    const ico = document.createElement('span')
    ico.className = 't-ico'
    ico.innerHTML = iconMarkup(ICON[t.kind], 16) // static markup
    const body = document.createElement('div')
    body.className = 't-body'
    const text = document.createElement('div')
    text.className = 't-text'
    text.textContent = first
    body.append(text)
    // Further lines (the failed command) in the muted monospace of a detail.
    if (rest.length) {
      const detail = document.createElement('div')
      detail.className = 't-detail'
      detail.textContent = rest.join('\n')
      body.append(detail)
    }
    const parts: HTMLElement[] = [ico, body]
    const action = actions.get(t.id)
    if (action) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'btn sm t-act'
      b.textContent = action.label
      b.addEventListener('click', () => {
        close(t.id)
        action.run()
      })
      parts.push(b)
    }
    const x = document.createElement('button')
    x.type = 'button'
    x.className = 't-x'
    x.setAttribute('aria-label', 'Cerrar')
    x.innerHTML = iconMarkup('x', 13) // static markup
    x.addEventListener('click', () => close(t.id))
    parts.push(x)
    card.replaceChildren(...parts)
  }

  /** Brings the cards on screen in line with the queue, keeping the ones still in it. */
  function paint(): void {
    const shown = new Map<number, HTMLElement>()
    for (const n of Array.from(stack.querySelectorAll<HTMLElement>('.toast:not(.leave)'))) shown.set(Number(n.dataset.id), n)
    const live = new Set(q.items.map((t) => t.id))
    for (const [id, n] of shown) {
      if (live.has(id)) continue
      n.classList.add('leave')
      window.setTimeout(() => n.remove(), LEAVE_MS)
    }
    for (const t of q.items) {
      let card = shown.get(t.id)
      const sig = `${t.kind}|${t.text}|${actions.get(t.id)?.label ?? ''}`
      if (!card) {
        card = document.createElement('div')
        card.dataset.id = String(t.id)
        stack.append(card)
      } else if (card.dataset.sig === sig) continue
      card.dataset.sig = sig
      fill(card, t)
    }
  }

  stack.addEventListener('mouseenter', () => {
    q = pauseToasts(q, Date.now())
    schedule()
  })
  stack.addEventListener('mouseleave', () => {
    q = resumeToasts(q, Date.now())
    schedule()
  })

  /** Shows a toast; one with the `key` of a shown toast replaces it. */
  function show(text: string, kind: ToastKind = '', action?: ToastAction, key?: string): void {
    q = addToast(q, { kind: kind || 'info', text, key, action: action?.label }, Date.now())
    const id = key !== undefined ? q.items.find((t) => t.key === key)!.id : q.items[q.items.length - 1].id
    if (action) actions.set(id, action)
    else actions.delete(id)
    for (const gone of [...actions.keys()]) if (!q.items.some((t) => t.id === gone)) actions.delete(gone)
    paint()
    schedule()
  }

  return { show }
}
