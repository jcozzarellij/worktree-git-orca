// Changes panel (html, isolated frame). It never runs git: every action is a
// plugin.request to the worker. Tree shape comes from ../src/shared/tree.ts
// (pure, tested); this file only renders it and handles input. Rendering builds
// DOM nodes (no innerHTML with paths). console.warn lines reach
// `orca plugin logs` (console.log does not).
import type { ProbeResult, StatusResult, StatusSnapshot } from '../src/shared/protocol.ts'
import { changesMenu, selectionOf, type ChangesAction, type MenuEntry, type Selection } from '../src/shared/context-menu.ts'
import { buildRows, containerKeys, defaultCollapsed, type Row } from '../src/shared/tree.ts'
import { changelistActions } from './changelists.ts'
import { isDialogOpen } from './dialog.ts'
import { closeMenu, isMenuOpen, openMenu, type MenuItem } from './menu.ts'
import { reportPresence } from './presence.ts'

const POLL_MS = 3000
const VIEW_KEY = 'changes.view.v1'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const els = {
  branch: $<HTMLElement>('branch'),
  ws: $<HTMLSpanElement>('ws'),
  sync: $<HTMLDivElement>('sync'),
  refresh: $<HTMLButtonElement>('refresh'),
  expand: $<HTMLButtonElement>('expand'),
  collapse: $<HTMLButtonElement>('collapse'),
  group: $<HTMLButtonElement>('group'),
  newChangelist: $<HTMLButtonElement>('new-changelist'),
  notice: $<HTMLDivElement>('notice'),
  list: $<HTMLDivElement>('list'),
  toast: $<HTMLDivElement>('toast')
}

type View = { groupByDir: boolean; collapsed: Set<string> }

/** View state survives the page being closed while hidden (whenHidden: "close"). */
function loadView(): View {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null')
    if (raw && typeof raw.groupByDir === 'boolean' && Array.isArray(raw.collapsed)) {
      return { groupByDir: raw.groupByDir, collapsed: new Set(raw.collapsed.filter((k: unknown) => typeof k === 'string')) }
    }
  } catch { /* fall through to defaults */ }
  return { groupByDir: true, collapsed: defaultCollapsed() }
}

function saveView(): void {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ groupByDir: state.view.groupByDir, collapsed: [...state.view.collapsed] }))
  } catch { /* storage full or denied: the view just is not remembered */ }
}

const state = {
  workspaceId: null as string | null,
  snapshot: null as StatusSnapshot | null,
  rows: [] as Row[],
  view: loadView(),
  selected: null as string | null,
  inFlight: false
}

// ── Icons (static markup only) ──

const SVG_NS = 'http://www.w3.org/2000/svg'
const ICON = {
  chev: '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3.5 2l3 3-3 3"/></svg>',
  folder: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h3l1.3 1.5H13c.7 0 1.2.5 1.2 1.2v6.1c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z"/></svg>'
}
const EXT_COLOR: Record<string, string> = {
  py: '#4b8bbe', js: '#e5c07b', ts: '#4f8fdc', tsx: '#4f8fdc', md: '#7aa2c7', json: '#d19a66', csv: '#7fb47f',
  txt: '#9a9a9a', log: '#9a9a9a', yml: '#c678dd', yaml: '#c678dd', toml: '#c678dd', rs: '#de8a5a', html: '#e06c4f', css: '#5aa0de'
}

function fileIcon(path: string): SVGSVGElement {
  const dot = path.lastIndexOf('.')
  const ext = dot > path.lastIndexOf('/') ? path.slice(dot + 1).toLowerCase() : ''
  const color = EXT_COLOR[ext] ?? '#9a9a9a'
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', '14'); svg.setAttribute('height', '14'); svg.setAttribute('viewBox', '0 0 16 16')
  const page = document.createElementNS(SVG_NS, 'path')
  page.setAttribute('d', 'M3.5 1.5h6l3 3v10h-9z'); page.setAttribute('fill', 'none')
  page.setAttribute('stroke', color); page.setAttribute('stroke-width', '1.2')
  const label = document.createElementNS(SVG_NS, 'text')
  label.setAttribute('x', '8'); label.setAttribute('y', '12.2'); label.setAttribute('text-anchor', 'middle')
  label.setAttribute('font-size', '5.6'); label.setAttribute('font-family', 'sans-serif'); label.setAttribute('font-weight', '700')
  label.setAttribute('fill', color)
  label.textContent = ext.slice(0, 2)
  svg.append(page, label)
  return svg
}

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

function iconSpan(cls: string, markup: string): HTMLElement {
  const n = el('span', cls)
  n.innerHTML = markup // static constants only
  return n
}

// ── Rendering ──

const STATUS_CLASS = { A: 'f-A', M: 'f-M', D: 'f-D', R: 'f-R', '?': 'f-U' } as const

function rowEl(r: Row): HTMLElement {
  const row = el('div', 'row' + (state.selected === r.key ? ' sel' : ''))
  row.dataset.key = r.key
  row.style.setProperty('--d', String(r.depth))
  if (r.kind === 'group') {
    row.classList.add('g')
    if (!r.count) row.classList.add('empty')
    row.append(iconSpan('chev' + (r.count ? '' : ' none') + (r.open ? ' open' : ''), ICON.chev))
    row.append(el('span', 'name' + (r.unversioned ? ' f-U' : ''), r.name))
    if (r.active) row.append(el('span', 'act', 'activa'))
    if (r.count) row.append(el('span', 'count', `${r.count} archivo${r.count === 1 ? '' : 's'}`))
    if (r.changelist?.description) row.title = r.changelist.description
    return row
  }
  if (r.kind === 'dir') {
    row.classList.add('dir')
    row.title = r.dirPath
    row.append(iconSpan('chev' + (r.open ? ' open' : ''), ICON.chev))
    row.append(iconSpan('ico', ICON.folder))
    row.append(el('span', 'name', r.name))
    row.append(el('span', 'count', String(r.count)))
    return row
  }
  const f = r.file
  const cls = STATUS_CLASS[f.status]
  row.classList.add('file')
  row.title = f.origPath ? `${f.origPath} → ${f.path}` : f.path
  row.append(el('span', 'chev none'))
  const ico = el('span', 'ico'); ico.append(fileIcon(f.path)); row.append(ico)
  row.append(el('span', `name ${cls}`, r.name))
  row.append(el('span', 'hint', r.hint))
  if (f.status !== '?') {
    const meta = el('span', 'meta')
    if (f.additions) meta.append(el('span', 'a', `+${f.additions}`))
    if (f.deletions) meta.append(el('span', 'd', `-${f.deletions}`))
    meta.append(el('span', `st ${cls}`, f.status))
    row.append(meta)
  }
  return row
}

function render(): void {
  const snap = state.snapshot
  els.group.classList.toggle('on', state.view.groupByDir)
  els.list.replaceChildren()
  if (!snap) return
  state.rows = buildRows(snap, state.view)
  if (state.selected && !state.rows.some((r) => r.key === state.selected)) state.selected = null
  els.list.append(...state.rows.map(rowEl))
  if (!snap.files.length) els.list.append(el('div', 'empty-state', 'No hay cambios locales.'))
}

function renderHeader(snap: StatusSnapshot | null): void {
  els.sync.replaceChildren()
  if (!snap) { els.branch.textContent = '…'; els.ws.textContent = ''; return }
  els.branch.textContent = snap.branch.name ?? 'HEAD desacoplado'
  els.branch.title = snap.branch.upstream ? `${snap.branch.name} → ${snap.branch.upstream}` : (snap.branch.name ?? '')
  els.ws.textContent = snap.workspace.name
  els.ws.title = snap.workspace.path
  const up = el('span', snap.branch.ahead ? 'hot' : '', `↑${snap.branch.ahead}`); up.title = 'Commits por subir'
  const down = el('span', snap.branch.behind ? 'hot' : '', `↓${snap.branch.behind}`); down.title = 'Commits por bajar (tras Fetch)'
  els.sync.append(up, down)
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

const wsInput = () => (state.workspaceId ? { workspaceId: state.workspaceId } : {})

let rerun = false
async function refresh(): Promise<void> {
  // A refresh asked for mid-request (e.g. focus changed) runs again afterwards.
  if (state.inFlight) { rerun = true; return }
  state.inFlight = true
  rerun = false
  els.refresh.classList.add('busy')
  try {
    const res = await request<StatusResult>('status', wsInput())
    if (res.ok) {
      const { ok: _ok, ...snap } = res
      state.snapshot = snap
      showNotice(null)
    } else {
      // Do not leave another workspace's files on screen under the notice.
      state.snapshot = null
      showNotice(res.error, res.command)
    }
    renderHeader(state.snapshot)
    render()
  } catch (err: any) {
    // Bridge failures (timeout, worker crashed): show them, keep the last tree.
    showNotice(`El worker no respondió (${err?.code ?? 'error'}): ${err?.message ?? err}`)
    console.warn('[changes] status request failed ' + JSON.stringify({ code: err?.code, message: err?.message }))
  } finally {
    state.inFlight = false
    els.refresh.classList.remove('busy')
    if (rerun) void refresh()
  }
}

// ── Tree interaction ──

function rowOf(key: string | undefined): Row | undefined {
  return key ? state.rows.find((r) => r.key === key) : undefined
}

function toggleOpen(r: Row): void {
  if (r.kind === 'file') return
  if (r.open) state.view.collapsed.add(r.key)
  else state.view.collapsed.delete(r.key)
  saveView()
  render()
}

els.list.addEventListener('click', (e) => {
  const target = e.target as HTMLElement
  const r = rowOf(target.closest<HTMLElement>('.row')?.dataset.key)
  state.selected = r?.key ?? null
  if (r && r.kind !== 'file' && target.closest('.chev')) toggleOpen(r)
  else render()
})

els.list.addEventListener('dblclick', (e) => {
  const r = rowOf((e.target as HTMLElement).closest<HTMLElement>('.row')?.dataset.key)
  if (r && r.kind !== 'file' && !(e.target as HTMLElement).closest('.chev')) toggleOpen(r)
})

els.refresh.addEventListener('click', () => void refresh())
els.expand.addEventListener('click', () => {
  state.view.collapsed.clear()
  saveView()
  render()
})
els.collapse.addEventListener('click', () => {
  if (state.snapshot) for (const k of containerKeys(state.snapshot, state.view)) state.view.collapsed.add(k)
  saveView()
  render()
})
els.group.addEventListener('click', () => {
  state.view.groupByDir = !state.view.groupByDir
  saveView()
  render()
})

// ── Context menu ──

const changelists = changelistActions({
  snapshot: () => state.snapshot,
  request,
  wsInput,
  refresh,
  toast
})

/** Keys of the selected rows. A list so multi-select (#6) plugs in here. */
function selectedKeys(): string[] {
  return state.selected ? [state.selected] : []
}

function currentSelection(): Selection | null {
  return state.snapshot ? selectionOf(state.rows, selectedKeys(), state.snapshot) : null
}

function runAction(a: ChangesAction): void {
  switch (a.type) {
    case 'newChangelist': void changelists.create(a.paths); break
    case 'editChangelist': {
      const cl = state.snapshot?.changelists.find((c) => c.id === a.id)
      if (cl) void changelists.edit(cl)
      break
    }
    case 'setActive': void changelists.setActive(a.id); break
    case 'deleteChangelist': void changelists.remove(a.id); break
    case 'moveFiles': void changelists.move(a.paths, a.to); break
    case 'copyPath': {
      const text = a.paths.join('\n')
      toast(copyText(text) ? `Copiado: ${text}` : 'No se pudo copiar.')
      break
    }
    case 'expandAll': els.expand.click(); break
    case 'collapseAll': els.collapse.click(); break
    case 'refresh': void refresh(); break
  }
}

/** Model entries (pure, tested) → menu items with closures. */
function toItems(entries: MenuEntry<ChangesAction>[]): MenuItem[] {
  return entries.map((e) => e === 'sep' ? e : {
    label: e.label,
    disabled: !e.enabled,
    shortcut: e.shortcut,
    detail: e.detail,
    run: e.action ? () => runAction(e.action!) : undefined,
    submenu: e.submenu ? toItems(e.submenu) : undefined
  })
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
    const res = await request<ProbeResult>('probe', wsInput())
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
  // Leave editable fields to Orca's own Cut/Copy/Paste menu.
  if (target.closest('textarea, input, [contenteditable="true"]')) return
  e.preventDefault()
  if (isDialogOpen()) return
  // Right-click on a row that is not selected makes it the selection (PyCharm).
  const r = rowOf(target.closest<HTMLElement>('.row')?.dataset.key)
  if (r && !selectedKeys().includes(r.key)) { state.selected = r.key; render() }
  els.list.focus()
  const sel = currentSelection()
  const items: MenuItem[] = sel && state.snapshot ? toItems(changesMenu(sel, state.snapshot)) : []
  openMenu(e.clientX, e.clientY, [
    ...items,
    ...(items.length ? ['sep' as const] : []),
    { label: 'Probe git / claude', run: () => void runProbe() }
  ], { onClose: () => els.list.focus() })
})

// PyCharm shortcuts of this ticket: F2 edits the changelist, Alt+Mayús+M moves.
document.addEventListener('keydown', (e) => {
  if (isMenuOpen() || isDialogOpen()) return
  if ((e.target as HTMLElement).closest('textarea, input, select, [contenteditable="true"]')) return
  const sel = currentSelection()
  if (!sel) return
  if (e.key === 'F2') {
    e.preventDefault()
    if (sel.changelist) void changelists.edit(sel.changelist)
  } else if (e.altKey && e.shiftKey && e.code === 'KeyM') {
    e.preventDefault()
    if (sel.tracked.length) void changelists.moveDialog(sel.tracked)
    else if (sel.unversioned.length) toast('Los archivos sin versionar no se pueden mover a una changelist; añádelos antes a git.')
  }
})

els.newChangelist.addEventListener('click', () => void changelists.create())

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
  const next = payload?.context?.workspaceId ?? null
  if (next !== state.workspaceId) { state.selected = null; closeMenu() }
  state.workspaceId = next
  void refresh()
})

selfReport()
reportPresence()
render()
void refresh()
// The page is closed while hidden (whenHidden: "close"), so this only polls while visible.
setInterval(() => void refresh(), POLL_MS)
