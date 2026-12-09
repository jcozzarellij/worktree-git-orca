// Changes panel (html, isolated frame). It never runs git: every action is a
// plugin.request to the worker. Rendering builds DOM nodes (no innerHTML with
// paths). console.warn lines reach `orca plugin logs` (console.log does not).
import type { FileChange, ProbeResult, StatusResult } from '../src/shared/protocol.ts'
import { splitPath } from '../src/shared/paths.ts'
import { reportPresence } from './presence.ts'

const POLL_MS = 3000

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const els = {
  ws: $<HTMLSpanElement>('ws'),
  count: $<HTMLSpanElement>('count'),
  refresh: $<HTMLButtonElement>('refresh'),
  notice: $<HTMLDivElement>('notice'),
  list: $<HTMLDivElement>('list'),
  menu: $<HTMLDivElement>('menu'),
  toast: $<HTMLDivElement>('toast')
}

const state = {
  workspaceId: null as string | null,
  files: [] as FileChange[],
  selected: null as string | null,
  inFlight: false
}

const STATUS_LABEL: Record<FileChange['status'], string> = {
  A: 'A', M: 'M', D: 'D', R: 'R', '?': 'U'
}

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

// ── Rendering ──

function renderList(): void {
  const list = els.list
  list.replaceChildren()
  if (!state.files.length) {
    list.append(el('div', 'empty-state', 'No hay cambios locales.'))
    return
  }
  const files = [...state.files].sort((a, b) => a.path.localeCompare(b.path))
  for (const f of files) {
    const { name, dir } = splitPath(f.path)
    const cls = `s-${STATUS_LABEL[f.status]}`
    const row = el('div', 'row' + (state.selected === f.path ? ' sel' : ''))
    row.dataset.path = f.path
    row.title = f.origPath ? `${f.origPath} → ${f.path}` : f.path
    row.append(el('span', `st ${cls}`, STATUS_LABEL[f.status]))
    row.append(el('span', `name ${cls}`, f.origPath ? `${splitPath(f.origPath).name} → ${name}` : name))
    row.append(el('span', 'hint', dir))
    list.append(row)
  }
}

function showNotice(message: string | null, command?: string): void {
  els.notice.replaceChildren()
  els.notice.hidden = !message
  if (!message) return
  els.notice.append(document.createTextNode(message))
  if (command) els.notice.append(el('code', undefined, command))
}

let toastTimer: number | undefined
function toast(text: string): void {
  els.toast.textContent = text
  els.toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (els.toast.hidden = true), 5000)
}

// ── Data ──

/** Typed plugin.request: the worker's handlers answer with the shapes in protocol.ts. */
async function request<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  return (await orca.plugin.request(name, input as any)) as T
}

let rerun = false
async function refresh(): Promise<void> {
  // A refresh asked for mid-request (e.g. focus changed) runs again afterwards.
  if (state.inFlight) { rerun = true; return }
  state.inFlight = true
  rerun = false
  els.refresh.classList.add('busy')
  try {
    const res = await request<StatusResult>(
      'status',
      state.workspaceId ? { workspaceId: state.workspaceId } : {}
    )
    if (res.ok) {
      els.ws.textContent = res.workspace.name
      els.ws.title = res.workspace.path
      state.files = res.files
      els.count.textContent = res.files.length ? `${res.files.length}` : ''
      showNotice(null)
      renderList()
    } else {
      // Do not leave another workspace's files on screen under the notice.
      state.files = []
      els.count.textContent = ''
      els.list.replaceChildren()
      showNotice(res.error, res.command)
    }
  } catch (err: any) {
    // Bridge failures (timeout, worker crashed): show them, keep the last list.
    showNotice(`El worker no respondió (${err?.code ?? 'error'}): ${err?.message ?? err}`)
    console.warn('[changes] status request failed ' + JSON.stringify({ code: err?.code, message: err?.message }))
  } finally {
    state.inFlight = false
    els.refresh.classList.remove('busy')
    if (rerun) void refresh()
  }
}

// ── Context menu (spike: proves the frame receives right-clicks) ──

type MenuItem = { label: string; run?: () => void } | 'sep'

function openMenu(x: number, y: number, items: MenuItem[]): void {
  const menu = els.menu
  menu.replaceChildren()
  for (const item of items) {
    if (item === 'sep') { menu.append(el('div', 'msep')); continue }
    const mi = el('div', 'mi' + (item.run ? '' : ' dis'), item.label)
    if (item.run) {
      const run = item.run
      mi.addEventListener('click', () => { closeMenu(); run() })
    }
    menu.append(mi)
  }
  menu.hidden = false
  const r = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(0, Math.min(x, innerWidth - r.width - 4))}px`
  menu.style.top = `${Math.max(0, Math.min(y, innerHeight - r.height - 4))}px`
}

function closeMenu(): void {
  els.menu.hidden = true
}

/** Copies inside the user's gesture: async clipboard is blocked in the frame. */
function copyText(text: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.append(ta)
  ta.select()
  const ok = document.execCommand('copy')
  ta.remove()
  return ok
}

async function runProbe(): Promise<void> {
  try {
    const res = await request<ProbeResult>('probe', state.workspaceId ? { workspaceId: state.workspaceId } : {})
    const text = res.ok
      ? `git: ${res.git.output}\nclaude: ${res.claude.output}\nnode: ${res.node}`
      : res.error
    console.warn('[changes] probe ' + JSON.stringify(res))
    toast(text)
  } catch (err: any) {
    toast(`probe falló: ${err?.code ?? ''} ${err?.message ?? err}`)
  }
}

document.addEventListener('contextmenu', (e) => {
  const target = e.target as HTMLElement
  const row = target.closest<HTMLElement>('.row')
  console.warn('[changes] contextmenu ' + JSON.stringify({
    x: e.clientX, y: e.clientY, target: target.tagName, path: row?.dataset.path ?? null
  }))
  // Leave editable fields to Orca's own Cut/Copy/Paste menu.
  if (target.closest('textarea, input, [contenteditable="true"]')) return
  e.preventDefault()
  const path = row?.dataset.path
  if (path) { state.selected = path; renderList() }
  openMenu(e.clientX, e.clientY, [
    { label: 'Copy Path', run: path ? () => toast(copyText(path) ? `Copiado: ${path}` : 'No se pudo copiar.') : undefined },
    'sep',
    { label: 'Refresh', run: () => void refresh() },
    { label: 'Probe git / claude', run: () => void runProbe() }
  ])
})

document.addEventListener('mousedown', (e) => {
  if (!els.menu.hidden && !els.menu.contains(e.target as Node)) closeMenu()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu()
})
window.addEventListener('blur', closeMenu)

els.list.addEventListener('click', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('.row')
  state.selected = row?.dataset.path ?? null
  renderList()
})
els.refresh.addEventListener('click', () => void refresh())

// ── Startup ──

function selfReport(): void {
  const cs = getComputedStyle(document.documentElement)
  const vars: Record<string, string> = {}
  for (const n of ['--orca-background','--orca-card','--orca-popover','--orca-secondary','--orca-muted','--orca-accent','--orca-input','--orca-border','--orca-foreground','--orca-muted-foreground']) {
    vars[n] = cs.getPropertyValue(n).trim()
  }
  console.warn('[changes] panel ready ' + JSON.stringify({ api: orca.api, htmlClass: document.documentElement.className, vars }))
}

orca.on('theme', ({ colorScheme }) => console.warn('[changes] theme ' + colorScheme))
// Each new subscriber first gets the current context, then every focus change.
orca.on('workspace.changed', (payload: any) => {
  // Frames only see identity:/folder: ids; with none the worker uses the focused workspace.
  state.workspaceId = payload?.context?.workspaceId ?? null
  state.selected = null
  void refresh()
})

selfReport()
reportPresence()
void refresh()
// The page is closed while hidden (whenHidden: "close"), so this only polls while visible.
setInterval(() => void refresh(), POLL_MS)
