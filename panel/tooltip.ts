// Tooltips drawn like Orca's own: a light pill below the control (above it
// when there is no room), after a short hover delay, kept inside the frame.
// Any element with a `title` gets one: the title moves to `data-tip` on first
// hover so the browser's native tooltip never shows as well. Styles live in
// index.html (.tip).

const DELAY_MS = 450
/** Moving between controls while a tip is shown shows the next one at once, as Orca does. */
const WARM_MS = 300
const GAP = 6
const MARGIN = 4

let tip: HTMLDivElement | null = null
let owner: HTMLElement | null = null
let timer: number | undefined
let warmUntil = 0

function tipEl(): HTMLDivElement {
  if (!tip) {
    tip = document.createElement('div')
    tip.className = 'tip'
    tip.setAttribute('role', 'tooltip')
    tip.hidden = true
    document.body.append(tip)
  }
  return tip
}

/** The element whose tooltip a pointer over `target` means, moving its title aside. */
function tipOwner(target: EventTarget | null): HTMLElement | null {
  const n = (target as Element | null)?.closest?.<HTMLElement>('[title], [data-tip]') ?? null
  if (!n) return null
  if (n.hasAttribute('title')) {
    const t = n.getAttribute('title') ?? ''
    n.removeAttribute('title')
    // An icon-only control had its title as its accessible name: keep it as aria-label.
    if (t && !n.textContent?.trim() && !n.hasAttribute('aria-label')) n.setAttribute('aria-label', t)
    if (t) n.dataset.tip = t
    else delete n.dataset.tip
  }
  return n.dataset.tip ? n : null
}

function show(n: HTMLElement): void {
  const t = tipEl()
  t.textContent = n.dataset.tip ?? ''
  t.hidden = false
  t.classList.remove('in')
  const a = n.getBoundingClientRect()
  const r = t.getBoundingClientRect()
  const below = a.bottom + GAP + r.height <= innerHeight - MARGIN
  const top = below ? a.bottom + GAP : Math.max(MARGIN, a.top - GAP - r.height)
  const left = Math.max(MARGIN, Math.min(a.left + a.width / 2 - r.width / 2, innerWidth - r.width - MARGIN))
  t.style.top = `${top}px`
  t.style.left = `${left}px`
  t.dataset.side = below ? 'below' : 'above'
  void t.offsetWidth // restart the entry animation
  t.classList.add('in')
}

export function hideTooltip(): void {
  clearTimeout(timer)
  if (tip && !tip.hidden) warmUntil = Date.now() + WARM_MS
  owner = null
  if (tip) tip.hidden = true
}

document.addEventListener('mouseover', (e) => {
  const n = tipOwner(e.target)
  if (n === owner) return
  hideTooltip()
  if (!n) return
  owner = n
  timer = window.setTimeout(() => {
    // A menu or dialog open since the pointer arrived owns the screen.
    if (owner === n && n.isConnected && !document.querySelector('.menu, dialog[open]')) show(n)
  }, Date.now() < warmUntil ? 0 : DELAY_MS)
})
document.addEventListener('mousedown', hideTooltip, true)
document.addEventListener('keydown', hideTooltip, true)
document.addEventListener('wheel', hideTooltip, { capture: true, passive: true })
window.addEventListener('blur', hideTooltip)
document.addEventListener('mouseleave', hideTooltip)
