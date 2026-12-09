// Changes panel (html, isolated frame). It never runs git: every action is a
// plugin.request to the worker. Tree shape comes from ../src/shared/tree.ts
// (pure, tested); this file only renders it and handles input. Rendering builds
// DOM nodes (no innerHTML with paths). console.warn lines reach
// `orca plugin logs` (console.log does not).
import type {
  BranchStatus, CommitInput, CommitResult, GenerateMessageInput, GenerateMessageResult, LastCommitMessageResult, RemoteResult,
  SetCheckedResult, StatusResult, StatusSnapshot
} from '../src/shared/protocol.ts'
import { actionForShortcut, changesMenu, selectionOf, type ChangesAction, type MenuEntry, type Selection } from '../src/shared/context-menu.ts'
import { amendOff, amendOn, type AmendDraft } from '../src/shared/amend.ts'
import { absolutePath } from '../src/shared/paths.ts'
import { checkState, checkedCount, setChecked, toggledValue } from '../src/shared/selection.ts'
import { buildRows, containerKeys, defaultCollapsed, type Row } from '../src/shared/tree.ts'
import { clickSelect, emptySelection, navigate, pruneSelection, type Arrow } from '../src/shared/tree-selection.ts'
import { canDrag, dragStart, dropTarget } from '../src/shared/drag.ts'
import { changelistActions } from './changelists.ts'
import { isDialogOpen } from './dialog.ts'
import { diffView } from './diff-view.ts'
import { fileActions } from './file-actions.ts'
import { closeMenu, isMenuOpen, openMenu, type MenuItem } from './menu.ts'
import { reportPresence } from './presence.ts'
import { settingsView } from './settings-view.ts'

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
  toast: $<HTMLDivElement>('toast'),
  commitZone: $<HTMLDivElement>('commit-zone'),
  counter: $<HTMLSpanElement>('counter'),
  msg: $<HTMLTextAreaElement>('msg'),
  commit: $<HTMLButtonElement>('btn-commit'),
  commitPush: $<HTMLButtonElement>('btn-push'),
  amendBox: $<HTMLLabelElement>('amend-box'),
  amend: $<HTMLSpanElement>('amend'),
  fetch: $<HTMLButtonElement>('fetch'),
  pull: $<HTMLButtonElement>('pull'),
  spark: $<HTMLButtonElement>('spark'),
  gear: $<HTMLButtonElement>('gear')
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
  /** Selected rows (click, Ctrl/Shift+click, arrows); the lead is the current row. */
  sel: emptySelection(),
  /** Tracked paths being dragged from this panel; no re-render while set (it would cancel the drag). */
  dragging: null as string[] | null,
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

function rowEl(r: Row, checked: ReadonlySet<string>, selected: ReadonlySet<string>): HTMLElement {
  const row = el('div', 'row' + (selected.has(r.key) ? ' sel' : ''))
  row.dataset.key = r.key
  if (canDrag(r)) row.draggable = true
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
  if (state.dragging) return // dragend renders
  const snap = state.snapshot
  els.group.classList.toggle('on', state.view.groupByDir)
  els.list.replaceChildren()
  renderCounter()
  if (!snap) return
  state.rows = buildRows(snap, state.view)
  state.sel = pruneSelection(state.sel, state.rows)
  const checked = new Set(snap.checked)
  const selected = new Set(state.sel.keys)
  els.list.append(...state.rows.map((r) => rowEl(r, checked, selected)))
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
  writeChecked([[paths, toggledValue(checkState(paths, new Set(snap.checked)))]])
}

/** Applies checkbox changes locally right away, then saves them in order. */
function writeChecked(changes: [paths: string[], value: boolean][]): void {
  const snap = state.snapshot
  if (!snap) return
  for (const [paths, value] of changes) snap.checked = setChecked(snap, paths, value).checked
  state.selectionVersion++
  render()
  for (const [paths, value] of changes) {
    if (!paths.length) continue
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
}

/** Commit Files…: only `paths` stay checked, then the message box gets the focus. */
function commitFiles(paths: string[]): void {
  const snap = state.snapshot
  if (!snap) return
  const keep = new Set(paths)
  writeChecked([[snap.checked.filter((p) => !keep.has(p)), false], [paths, true]])
  els.msg.focus()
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
  if (generationId) {
    toast('Espera a que termine la generación del mensaje (o cancélala con ✨).', 'err')
    return
  }
  state.committing = push ? 'push' : 'commit'
  renderCommitActions()
  const input: CommitInput = { ...wsInput(), message: els.msg.value, amend: state.amend, push }
  try {
    const res = await enqueueWrite(() => request<CommitResult>('commit', input))
    if (res.ok) {
      els.msg.value = ''
      setAmend(false)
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

// ── AI commit message (✨) ──

/** claude can take a while: the request may wait up to the bridge's maximum. */
const GENERATE_TIMEOUT_MS = 120_000
let generationId: string | null = null
let generationSeq = 0

function setGenerating(on: boolean): void {
  els.spark.classList.toggle('busy', on)
  els.spark.title = on
    ? 'Generando… clic para cancelar'
    : 'Generar mensaje con IA (Ctrl+Alt+G) — usa lo escrito como pista'
  els.msg.classList.toggle('gen', on)
  els.msg.readOnly = on
}

/** Replaces the box's text as one edit, so Ctrl+Z brings the previous text back. */
function replaceMessage(text: string): void {
  els.msg.focus()
  els.msg.select()
  if (!document.execCommand('insertText', false, text)) els.msg.value = text
}

/** ✨ / Ctrl+Alt+G: generates the message from the commit selection; a second press cancels. */
async function generateMessage(): Promise<void> {
  if (generationId) {
    const id = generationId
    try {
      await request('cancelGenerate', { id })
    } catch (err) {
      toast(failureText(err), 'err')
    }
    return
  }
  if (state.snapshot && !state.snapshot.checked.length) {
    toast('Marca al menos un archivo para generar el mensaje de commit.', 'err')
    return
  }
  const id = `panel-${Date.now()}-${++generationSeq}`
  generationId = id
  const hint = els.msg.value.trim()
  setGenerating(true)
  try {
    // Checkbox writes still queued must land first: the worker reads the saved selection.
    await writeQueue
    const input: GenerateMessageInput = { ...wsInput(), hint, id }
    const res = (await orca.plugin.request('generateMessage', input as any, { timeoutMs: GENERATE_TIMEOUT_MS })) as GenerateMessageResult
    setGenerating(false)
    if (res.ok) {
      replaceMessage(res.message)
      toast(`Mensaje generado${hint ? ' usando tu pista' : ''}. Ctrl+Z para deshacer.`, 'ok')
    } else if ('cancelled' in res && res.cancelled) {
      toast('Generación cancelada.')
    } else {
      toast(res.command ? `${res.error}\n${res.command}` : res.error, 'err')
    }
  } catch (err) {
    toast(failureText(err), 'err')
  } finally {
    if (generationId === id) generationId = null
    setGenerating(false)
  }
}

els.spark.addEventListener('click', () => void generateMessage())
const settings = settingsView({ request, wsInput, toast })
els.gear.addEventListener('click', () => void settings.open())
document.addEventListener(
  'keydown',
  (e) => {
    if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === 'KeyG' && !isDialogOpen()) {
      e.preventDefault()
      void generateMessage()
    }
  },
  true
)

els.commit.addEventListener('click', () => void commit())
els.commitPush.addEventListener('click', () => void commit(true))
// ── Amend: prefills the last commit's message (src/shared/amend.ts) ──

let amendDraft: AmendDraft | null = null
/** Bumped on every Amend change: a late lastCommitMessage answer is dropped. */
let amendSeq = 0

function setAmend(on: boolean): void {
  state.amend = on
  amendSeq++
  if (!on) {
    els.msg.value = amendOff(els.msg.value, amendDraft)
    amendDraft = null
  }
  renderCommitActions()
  if (on) void prefillAmend(amendSeq)
}

async function prefillAmend(seq: number): Promise<void> {
  if (els.msg.value.trim()) return
  let res: LastCommitMessageResult
  try {
    res = await request<LastCommitMessageResult>('lastCommitMessage', wsInput())
  } catch {
    return // the box just stays empty: an empty Amend message keeps the previous one
  }
  if (seq !== amendSeq || !res.ok || generationId) return
  const next = amendOn(els.msg.value, res.message)
  amendDraft = next.draft
  els.msg.value = next.text
}

els.amendBox.addEventListener('click', (e) => {
  e.preventDefault()
  if (state.committing) return
  setAmend(!state.amend)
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

/** Brings the current row into view after keyboard navigation. */
function revealLead(): void {
  const key = state.sel.lead
  if (!key) return
  Array.from(els.list.querySelectorAll<HTMLElement>('.row')).find((n) => n.dataset.key === key)?.scrollIntoView({ block: 'nearest' })
}

els.list.addEventListener('click', (e) => {
  const target = e.target as HTMLElement
  const r = rowOf(target.closest<HTMLElement>('.row')?.dataset.key)
  // Checkbox and chevron act on their row without touching a multi-selection.
  if (r && target.closest('.cb')) { toggleCheck(r); return }
  if (r && r.kind !== 'file' && target.closest('.chev:not(.none)')) { toggleOpen(r); return }
  state.sel = r
    ? clickSelect(state.sel, state.rows, r.key, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })
    : emptySelection()
  render()
})

els.list.addEventListener('dblclick', (e) => {
  const r = rowOf((e.target as HTMLElement).closest<HTMLElement>('.row')?.dataset.key)
  if (!r || (e.target as HTMLElement).closest('.chev, .cb')) return
  if (r.kind === 'file') void diff.open(r.file.path)
  else toggleOpen(r)
})

// Enter on a file row shows its diff (Show Diff, #8).
els.list.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || isMenuOpen() || isDialogOpen()) return
  const r = rowOf(state.sel.lead ?? undefined)
  if (r?.kind !== 'file') return
  e.preventDefault()
  void diff.open(r.file.path)
})

const ARROWS: Record<string, Arrow> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

// Arrows move the selection (Shift+↑/↓ extend it), → opens or enters, ← closes
// or goes to the parent. Space checks or unchecks the current row.
els.list.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || isMenuOpen() || isDialogOpen()) return
  const arrow = ARROWS[e.key]
  if (arrow) {
    e.preventDefault()
    const res = navigate(state.sel, state.rows, arrow, e.shiftKey)
    state.sel = res.selection
    if (res.setOpen) {
      const r = rowOf(res.setOpen.key)
      if (r && r.kind !== 'file' && r.open !== res.setOpen.open) { toggleOpen(r); return }
    }
    render()
    revealLead()
    return
  }
  if (e.key !== ' ') return
  const r = rowOf(state.sel.lead ?? undefined)
  if (!r) return
  e.preventDefault()
  toggleCheck(r)
})

// ── Drag between changelists ──

function clearDrop(): void {
  els.list.querySelectorAll('.row.drop').forEach((n) => n.classList.remove('drop'))
}

const rowKeyAt = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.row')?.dataset.key

els.list.addEventListener('dragstart', (e) => {
  const key = rowKeyAt(e)
  const start = key && state.snapshot ? dragStart(state.sel, state.rows, key, state.snapshot) : null
  if (!start || !e.dataTransfer) { e.preventDefault(); return }
  state.dragging = start.paths
  if (start.selection !== state.sel) {
    // Re-rendering now would cancel the drag: mark the new selection in place.
    state.sel = start.selection
    els.list.querySelectorAll<HTMLElement>('.row').forEach((n) => n.classList.toggle('sel', n.dataset.key === key))
  }
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', start.paths.join('\n'))
})

els.list.addEventListener('dragover', (e) => {
  if (!state.dragging || !state.snapshot) return
  const target = dropTarget(state.rows, rowKeyAt(e), state.dragging, state.snapshot)
  clearDrop()
  if (!target) { if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; return }
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  els.list.querySelectorAll<HTMLElement>('.row.g').forEach((n) => n.classList.toggle('drop', n.dataset.key === target.highlight))
})

els.list.addEventListener('dragleave', (e) => {
  if (!els.list.contains(e.relatedTarget as Node | null)) clearDrop()
})

els.list.addEventListener('drop', (e) => {
  e.preventDefault()
  clearDrop()
  const paths = state.dragging
  state.dragging = null
  if (!paths || !state.snapshot) return
  const target = dropTarget(state.rows, rowKeyAt(e), paths, state.snapshot)
  if (target) void changelists.move(target.paths, target.changelistId)
})

els.list.addEventListener('dragend', () => {
  state.dragging = null
  clearDrop()
  render()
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

const fileOps = fileActions({ request, wsInput, refresh, toast })

const diff = diffView({ request, wsInput, toast, onClose: () => els.list.focus() })

/** Keys of the selected rows, in tree order: menu actions apply to all of them. */
function selectedKeys(): string[] {
  return state.sel.keys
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
      const root = state.snapshot?.root
      const text = a.paths.map((p) => (a.absolute && root ? absolutePath(root, p) : p)).join('\n')
      toast(copyText(text) ? `Copiado: ${text}` : 'No se pudo copiar.')
      break
    }
    case 'showDiff': void diff.open(a.path); break
    case 'commitFiles': commitFiles(a.paths); break
    case 'rollback': void fileOps.rollback(a.paths); break
    case 'deleteFiles': void fileOps.remove(a.paths); break
    case 'addToVcs': void fileOps.addToVcs(a.paths); break
    case 'jumpToSource': void fileOps.jumpToSource(a.paths); break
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

document.addEventListener('contextmenu', (e) => {
  const target = e.target as HTMLElement
  // Leave editable fields to Orca's own Cut/Copy/Paste menu.
  if (target.closest('textarea, input, [contenteditable="true"]')) return
  e.preventDefault()
  if (isDialogOpen() || diff.isOpen()) return
  // Right-click on a row that is not selected makes it the selection (PyCharm).
  const r = rowOf(target.closest<HTMLElement>('.row')?.dataset.key)
  if (r && !selectedKeys().includes(r.key)) { state.sel = clickSelect(state.sel, state.rows, r.key, { ctrl: false, shift: false }); render() }
  els.list.focus()
  const sel = currentSelection()
  const items: MenuItem[] = sel && state.snapshot ? toItems(changesMenu(sel, state.snapshot)) : []
  if (!items.length) return
  openMenu(e.clientX, e.clientY, items, { onClose: () => els.list.focus() })
})

// PyCharm shortcuts: F2 edits the changelist, Alt+Mayús+M moves, Ctrl+D shows
// the diff, and the file actions (Ctrl+Alt+Z, Supr, Ctrl+Alt+A, F4) run what
// their menu entry would.
document.addEventListener('keydown', (e) => {
  // The diff view handles its own keys; Esc here covers focus lost to the page.
  if (diff.isOpen()) {
    if (e.key === 'Escape' && !isDialogOpen()) { e.preventDefault(); diff.close() }
    return
  }
  if (isMenuOpen() || isDialogOpen()) return
  if ((e.target as HTMLElement).closest('textarea, input, select, [contenteditable="true"]')) return
  const sel = currentSelection()
  if (!sel) return
  if (e.key === 'F2') {
    e.preventDefault()
    if (sel.changelist) void changelists.edit(sel.changelist)
  } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyD') {
    // Show Diff (#8): the first selected file.
    e.preventDefault()
    if (sel.files.length) void diff.open(sel.files[0].path)
  } else if (e.altKey && e.shiftKey && e.code === 'KeyM') {
    e.preventDefault()
    if (sel.tracked.length) void changelists.moveDialog(sel.tracked)
    else if (sel.unversioned.length) toast('Los archivos sin versionar no se pueden mover a una changelist; añádelos antes a git.')
  } else {
    // File actions (#7): the key runs what the menu entry showing it would run.
    const shortcut = fileShortcut(e)
    const action = shortcut && state.snapshot ? actionForShortcut(changesMenu(sel, state.snapshot), shortcut) : undefined
    if (shortcut) e.preventDefault()
    if (action) runAction(action)
  }
})

/** The menu shortcut label a key press stands for, if it is one of the file actions. */
function fileShortcut(e: KeyboardEvent): string | null {
  const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
  if (e.key === 'F4' && plain) return 'F4'
  if (e.key === 'Delete' && plain) return 'Supr'
  if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey) {
    if (e.code === 'KeyZ') return 'Ctrl+Alt+Z'
    if (e.code === 'KeyA') return 'Ctrl+Alt+A'
  }
  return null
}

els.newChangelist.addEventListener('click', () => void changelists.create())

// ── Startup ──

// Each new subscriber first gets the current context, then every focus change.
orca.on('workspace.changed', (payload: any) => {
  // Frames only see identity:/folder: ids; with none the worker uses the focused workspace.
  const next = payload?.context?.workspaceId ?? null
  if (next !== state.workspaceId) { state.sel = emptySelection(); closeMenu(); diff.close() }
  state.workspaceId = next
  void refresh()
})

reportPresence()
render()
void refresh()
// Orca closes the page while the panel is hidden (whenHidden: "close"); should
// a hidden page live on, it does not poll, and refreshes as soon as it is shown.
const isVisible = () => document.visibilityState === 'visible'
setInterval(() => { if (isVisible()) void refresh() }, POLL_MS)
document.addEventListener('visibilitychange', () => { if (isVisible()) void refresh() })
