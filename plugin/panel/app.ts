// Changes panel (html, isolated frame). It never runs git: every action is a
// plugin.request to the worker. Tree shape comes from ../src/shared/tree.ts
// (pure, tested); this file only renders it and handles input. Rendering builds
// DOM nodes (no innerHTML with paths). console.warn lines reach
// `orca plugin logs` (console.log does not).
import type {
  BranchStatus, CommitInput, CommitResult, ProbeResult, RemoteResult, SetCheckedResult, StatusResult, StatusSnapshot
} from '../src/shared/protocol.ts'
import { checkState, checkedCount, setChecked, toggledValue } from '../src/shared/selection.ts'
import { buildRows, containerKeys, defaultCollapsed, type Row } from '../src/shared/tree.ts'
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
  notice: $<HTMLDivElement>('notice'),
  list: $<HTMLDivElement>('list'),
  menu: $<HTMLDivElement>('menu'),
  toast: $<HTMLDivElement>('toast'),
  commitZone: $<HTMLDivElement>('commit-zone'),
  counter: $<HTMLSpanElement>('counter'),
  msg: $<HTMLTextAreaElement>('msg'),
  commit: $<HTMLButtonElement>('btn-commit'),
  commitPush: $<HTMLButtonElement>('btn-push'),
  amendBox: $<HTMLLabelElement>('amend-box'),
  amend: $<HTMLSpanElement>('amend'),
  fetch: $<HTMLButtonElement>('fetch'),
  pull: $<HTMLButtonElement>('pull')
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
  inFlight: false,
  /** Bumped on every local checkbox change: a status read before it must not undo it. */
  selectionVersion: 0,
  /** 'commit' or 'push' (Commit and Push) while a commit request runs. */
  committing: null as null | 'commit' | 'push',
  amend: false,
  /** Remote operation running from the toolbar (Fetch or Pull). */
  syncing: null as null | 'fetch' | 'pull'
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

/** Files a row's checkbox stands for. */
const rowPaths = (r: Row): string[] => (r.kind === 'file' ? [r.file.path] : r.paths)

function checkboxEl(r: Row, checked: ReadonlySet<string>): HTMLElement {
  const s = checkState(rowPaths(r), checked)
  const cb = el('span', `cb ${s}`)
  cb.setAttribute('role', 'checkbox')
  cb.setAttribute('aria-checked', s === 'mixed' ? 'mixed' : String(s === 'on'))
  return cb
}

function rowEl(r: Row, checked: ReadonlySet<string>): HTMLElement {
  const row = el('div', 'row' + (state.selected === r.key ? ' sel' : ''))
  row.dataset.key = r.key
  row.style.setProperty('--d', String(r.depth))
  if (r.kind === 'group') {
    row.classList.add('g')
    if (!r.count) row.classList.add('empty')
    row.append(iconSpan('chev' + (r.count ? '' : ' none') + (r.open ? ' open' : ''), ICON.chev))
    if (r.count) row.append(checkboxEl(r, checked))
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
    row.append(checkboxEl(r, checked))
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
  row.append(checkboxEl(r, checked))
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
  renderCounter()
  if (!snap) return
  state.rows = buildRows(snap, state.view)
  if (state.selected && !state.rows.some((r) => r.key === state.selected)) state.selected = null
  const checked = new Set(snap.checked)
  els.list.append(...state.rows.map((r) => rowEl(r, checked)))
  if (!snap.files.length) els.list.append(el('div', 'empty-state', 'No hay cambios locales.'))
}

function renderCounter(): void {
  const snap = state.snapshot
  const n = snap ? checkedCount(snap.files, snap.checked) : { checked: 0, total: 0 }
  els.counter.textContent = `${n.checked} de ${n.total} archivo${n.total === 1 ? '' : 's'} marcado${n.total === 1 ? '' : 's'} para commit`
  renderCommitActions()
}

/** Amend checkbox, commit buttons and toolbar Fetch/Pull, with their progress state. */
function renderCommitActions(): void {
  els.amend.className = 'cb' + (state.amend ? ' on' : '')
  els.amend.setAttribute('aria-checked', String(state.amend))
  els.commit.textContent = state.amend ? 'Amend Commit' : 'Commit'
  els.commitPush.textContent = state.amend ? 'Amend and Push…' : 'Commit and Push…'
  els.commit.disabled = els.commitPush.disabled = state.committing !== null
  els.commit.classList.toggle('busy', state.committing === 'commit')
  els.commitPush.classList.toggle('busy', state.committing === 'push')
  // A push from Commit and Push and a Pull/Fetch must not overlap.
  const remoteBusy = state.syncing !== null || state.committing === 'push'
  els.fetch.disabled = els.pull.disabled = remoteBusy
  els.fetch.classList.toggle('busy', state.syncing === 'fetch')
  els.pull.classList.toggle('busy', state.syncing === 'pull')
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
function toast(text: string, kind: '' | 'ok' | 'err' = ''): void {
  els.toast.textContent = text
  els.toast.className = 'toast' + (kind ? ` ${kind}` : '')
  // Above the commit zone, never over the message box.
  els.toast.style.bottom = `${els.commitZone.offsetHeight + 8}px`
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
    const version = state.selectionVersion
    const res = await request<StatusResult>('status', wsInput())
    if (res.ok) {
      const { ok: _ok, ...snap } = res
      // A checkbox clicked while this status was read, or not saved yet: keep
      // the local selection; the save refreshes again when it is done.
      const sameWorkspace = state.snapshot?.workspace.id === snap.workspace.id
      if ((version !== state.selectionVersion || pendingWrites > 0) && state.snapshot && sameWorkspace) {
        snap.checked = state.snapshot.checked
      }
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

// ── Commit selection and commit ──

/** Writes run one after another, in click order; a status read meanwhile keeps the local selection. */
let pendingWrites = 0
let writeQueue: Promise<unknown> = Promise.resolve()
function enqueueWrite<T>(run: () => Promise<T>): Promise<T> {
  pendingWrites++
  const next = writeQueue.then(run).finally(() => {
    pendingWrites--
  })
  writeQueue = next.catch(() => undefined)
  return next
}

function failureText(err: any): string {
  return `El worker no respondió (${err?.code ?? 'error'}): ${err?.message ?? err}`
}

/** Clicking a row's checkbox: checks everything under it unless all of it is checked. */
function toggleCheck(r: Row): void {
  const snap = state.snapshot
  if (!snap) return
  const paths = rowPaths(r)
  if (!paths.length) return
  const value = toggledValue(checkState(paths, new Set(snap.checked)))
  snap.checked = setChecked(snap, paths, value).checked
  state.selectionVersion++
  render()
  const input = { ...wsInput(), paths, checked: value }
  void enqueueWrite(() => request<SetCheckedResult>('setChecked', input))
    .then((res) => {
      if (!res.ok) toast(res.error, 'err')
    })
    .catch((err) => toast(failureText(err), 'err'))
    .finally(() => {
      if (!pendingWrites) void refresh()
    })
}

/** Shows the branch a write returned right away, before the next status. */
function applyBranch(branch: BranchStatus): void {
  if (!state.snapshot) return
  state.snapshot.branch = branch
  renderHeader(state.snapshot)
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

async function commit(push = false): Promise<void> {
  if (state.committing || (push && state.syncing)) return
  state.committing = push ? 'push' : 'commit'
  renderCommitActions()
  const input: CommitInput = { ...wsInput(), message: els.msg.value, amend: state.amend, push }
  try {
    const res = await enqueueWrite(() => request<CommitResult>('commit', input))
    if (res.ok) {
      els.msg.value = ''
      state.amend = false
      applyBranch(res.branch)
      const what = input.amend ? 'enmendado' : 'creado'
      const files = res.files.length ? ` con ${plural(res.files.length, 'archivo')}` : ''
      const pushed = push ? ` y subido a ${res.branch.upstream ?? 'origin'}` : ''
      toast(`Commit ${res.hash} ${what}${files}${pushed}.`, 'ok')
    } else {
      toast(res.command ? `${res.error}\n${res.command}` : res.error, 'err')
      if (!input.message.trim() && !input.amend) els.msg.focus()
    }
  } catch (err) {
    toast(failureText(err), 'err')
  } finally {
    state.committing = null
    renderCommitActions()
    void refresh()
  }
}

/** Fetch / Pull from the toolbar: progress on the button, ↑/↓ updated after. */
async function sync(kind: 'fetch' | 'pull'): Promise<void> {
  if (state.syncing || state.committing === 'push') return
  state.syncing = kind
  renderCommitActions()
  try {
    // Pull changes the working tree: queue it behind pending checkbox writes.
    const run = () => request<RemoteResult>(kind, wsInput())
    const res = kind === 'pull' ? await enqueueWrite(run) : await run()
    if (res.ok) {
      applyBranch(res.branch)
      const { behind, upstream } = res.branch
      if (kind === 'fetch') {
        toast(upstream ? `Fetch: ${behind ? `${plural(behind, 'commit')} por bajar de ${upstream}` : `al día con ${upstream}`}.` : 'Fetch hecho (la rama no tiene upstream).', 'ok')
      } else {
        toast(upstream ? `Pull: al día con ${upstream}.` : 'Pull hecho.', 'ok')
      }
    } else {
      toast(res.command ? `${res.error}\n${res.command}` : res.error, 'err')
    }
  } catch (err) {
    toast(failureText(err), 'err')
  } finally {
    state.syncing = null
    renderCommitActions()
    void refresh()
  }
}

els.commit.addEventListener('click', () => void commit())
els.commitPush.addEventListener('click', () => void commit(true))
els.amendBox.addEventListener('click', (e) => {
  e.preventDefault()
  if (state.committing) return
  state.amend = !state.amend
  renderCommitActions()
})
els.fetch.addEventListener('click', () => void sync('fetch'))
els.pull.addEventListener('click', () => void sync('pull'))
els.msg.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    void commit()
  }
})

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
  if (r && target.closest('.cb')) toggleCheck(r)
  else if (r && r.kind !== 'file' && target.closest('.chev')) toggleOpen(r)
  else render()
})

els.list.addEventListener('dblclick', (e) => {
  const r = rowOf((e.target as HTMLElement).closest<HTMLElement>('.row')?.dataset.key)
  if (r && r.kind !== 'file' && !(e.target as HTMLElement).closest('.chev, .cb')) toggleOpen(r)
})

// Space checks or unchecks the selected row, like clicking its checkbox.
els.list.addEventListener('keydown', (e) => {
  if (e.key !== ' ' || e.ctrlKey || e.altKey || e.metaKey) return
  const r = rowOf(state.selected ?? undefined)
  if (!r) return
  e.preventDefault()
  toggleCheck(r)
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
  const r = rowOf(target.closest<HTMLElement>('.row')?.dataset.key)
  if (r) { state.selected = r.key; render() }
  const path = r?.kind === 'file' ? r.file.path : r?.kind === 'dir' ? r.dirPath : undefined
  openMenu(e.clientX, e.clientY, [
    { label: 'Copy Path', run: path ? () => toast(copyText(path) ? `Copiado: ${path}` : 'No se pudo copiar.') : undefined },
    'sep',
    { label: 'Expandir todo', run: () => els.expand.click() },
    { label: 'Colapsar todo', run: () => els.collapse.click() },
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
  if (next !== state.workspaceId) state.selected = null
  state.workspaceId = next
  void refresh()
})

selfReport()
reportPresence()
render()
void refresh()
// The page is closed while hidden (whenHidden: "close"), so this only polls while visible.
setInterval(() => void refresh(), POLL_MS)
