// Changes panel (html, isolated frame). It never runs git: every action is a
// plugin.request to the worker. Tree shape comes from ../src/shared/tree.ts
// (pure, tested); this file only renders it and handles input. Rendering builds
// DOM nodes (no innerHTML with paths). console.warn lines reach
// `orca plugin logs` (console.log does not).
import type { BranchStatus, SetCheckedResult, StatusResult, StatusSnapshot } from '../src/shared/protocol.ts'
import { changesMenu, selectionOf, type ChangesAction } from '../src/shared/context-menu.ts'
import { absolutePath } from '../src/shared/paths.ts'
import { checkState, checkedCount, setChecked, toggledValue } from '../src/shared/selection.ts'
import { buildRows, containerKeys, defaultCollapsed, type Row } from '../src/shared/tree.ts'
import { clickSelect, emptySelection, navigate, pruneSelection, type Arrow } from '../src/shared/tree-selection.ts'
import { canDrag, dragStart, dropTarget } from '../src/shared/drag.ts'
import { failureText, request, type PanelBridge } from './bridge.ts'
import { changelistActions } from './changelists.ts'
import { commitZone } from './commit-zone.ts'
import { isDialogOpen } from './dialog.ts'
import { fileActions } from './file-actions.ts'
import { iconSpan, paintStaticIcons } from './icons.ts'
import { toaster } from './toaster.ts'
import { closeMenu, isMenuOpen } from './menu.ts'
import { pendingSection } from './pending.ts'
import { reportPresence } from './presence.ts'
import { remoteSync } from './remote-sync.ts'
import { settingsView } from './settings-view.ts'
import { wireShortcuts } from './shortcuts.ts'
import { activity, writeQueue } from './work.ts'
import './tooltip.ts'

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
  toasts: $<HTMLDivElement>('toasts'),
  commitZone: $<HTMLDivElement>('commit-zone'),
  counter: $<HTMLSpanElement>('counter'),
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
  selectionVersion: 0
}

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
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
    row.append(iconSpan('chev' + (r.count ? '' : ' none') + (r.open ? ' open' : ''), 'chevron-right', 14))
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
    row.append(iconSpan('chev' + (r.open ? ' open' : ''), 'chevron-right', 14))
    row.append(checkboxEl(r, checked))
    row.append(iconSpan('ico', r.open ? 'folder-open' : 'folder', 15))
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
  row.append(iconSpan(`ico ${cls}`, 'file', 15))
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

const toasts = toaster(els.toasts)
/** Toasts sit above the commit zone, never over the message box. */
const placeToasts = () => els.toasts.style.setProperty('bottom', `${els.commitZone.offsetHeight + 8}px`)
new ResizeObserver(placeToasts).observe(els.commitZone)
const toast: PanelBridge['toast'] = (text, kind, action, key) => {
  placeToasts()
  toasts.show(text, kind, action, key)
}

// ── Data ──

const wsInput = (): { workspaceId?: string } => (state.workspaceId ? { workspaceId: state.workspaceId } : {})

let rerun = false
/** The next status also reads the pending commits again (Refresh button). */
let forcePending = false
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
      if ((version !== state.selectionVersion || writes.pending() > 0) && state.snapshot && sameWorkspace) {
        snap.checked = state.snapshot.checked
      }
      // Same status as on screen (most polls): keep the rows, so a double-click
      // in progress is not lost to a re-render.
      const unchanged = JSON.stringify(snap) === JSON.stringify(state.snapshot)
      state.snapshot = snap
      showNotice(null)
      // Each workspace keeps its own commit message draft.
      commits.showWorkspace(snap.workspace.id)
      pending.update(snap, forcePending)
      forcePending = false
      if (unchanged) return
    } else {
      // Do not leave another workspace's files on screen under the notice.
      state.snapshot = null
      pending.update(null)
      showNotice(res.error, res.command)
    }
    renderHeader(state.snapshot)
    render()
  } catch (err) {
    // Bridge failures (timeout, worker crashed): show them, keep the last tree.
    showNotice(failureText(err))
    console.warn('[changes] status request failed: ' + failureText(err))
  } finally {
    state.inFlight = false
    els.refresh.classList.remove('busy')
    if (rerun) void refresh()
  }
}

// ── Commit selection ──

const writes = writeQueue()
const bridge: PanelBridge = { request, wsInput, toast, refresh }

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
    void writes.enqueue(() => request<SetCheckedResult>('setChecked', input))
      .then((res) => {
        if (!res.ok) toast(res.error, 'err')
      })
      .catch((err) => toast(failureText(err), 'err'))
      .finally(() => {
        if (!writes.pending()) void refresh()
      })
  }
}

/** Commit Files…: only `paths` stay checked, then the message box gets the focus. */
function commitFiles(paths: string[]): void {
  const snap = state.snapshot
  if (!snap) return
  const keep = new Set(paths)
  writeChecked([[snap.checked.filter((p) => !keep.has(p)), false], [paths, true]])
  commits.focusMessage()
}

/** Highlights ↑/↓ for a moment (restarting the highlight if it is running). */
function flashSync(): void {
  els.sync.classList.remove('flash')
  void els.sync.offsetWidth
  els.sync.classList.add('flash')
}

/** Shows the branch a write returned right away, before the next status. */
function applyBranch(branch: BranchStatus): void {
  if (!state.snapshot) return
  state.snapshot.branch = branch
  renderHeader(state.snapshot)
  pending.update(state.snapshot, true)
}

// ── Commit zone, Fetch/Pull, settings ──

const busy = activity()
const sync = remoteSync({ ...bridge, writes, activity: busy, applyBranch, flashSync })
const pending = pendingSection({ ...bridge, activity: busy, applyBranch, pull: sync.pull, pullRebase: sync.pullRebase })
const commits = commitZone({
  ...bridge, snapshot: () => state.snapshot, writes, activity: busy, applyBranch, pullRebase: sync.pullRebase, showIncoming: pending.showIncoming
})
const settings = settingsView(bridge)
els.gear.addEventListener('click', () => void settings.open())

// ── Tree interaction ──

function rowOf(key: string | undefined): Row | undefined {
  return key ? state.rows.find((r) => r.key === key) : undefined
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
/** How long the rows of a closing folder take to fade out (see .row.leave). */
const LEAVE_MS = 110
let closing: string | null = null

const rowNode = (key: string) => Array.from(els.list.querySelectorAll<HTMLElement>('.row')).find((n) => n.dataset.key === key)

/** The rows under the row at `index` (deeper than it, up to its next sibling). */
function rowsUnder(index: number): HTMLElement[] {
  const nodes = Array.from(els.list.querySelectorAll<HTMLElement>('.row'))
  const depth = state.rows[index].depth
  const out: HTMLElement[] = []
  for (let i = index + 1; i < state.rows.length && state.rows[i].depth > depth; i++) if (nodes[i]) out.push(nodes[i])
  return out
}

/** Expands or collapses a folder or changelist, animated as Orca's explorer does. */
function toggleOpen(r: Row): void {
  if (r.kind === 'file' || closing === r.key) return
  const index = state.rows.findIndex((x) => x.key === r.key)
  if (r.open) {
    const leaving = index >= 0 ? rowsUnder(index) : []
    const finish = () => {
      if (closing !== r.key) return
      closing = null
      state.view.collapsed.add(r.key)
      saveView()
      render()
    }
    closing = r.key
    if (reducedMotion.matches || !leaving.length) { finish(); return }
    const node = rowNode(r.key)
    node?.querySelector('.chev')?.classList.remove('open')
    const ico = node?.querySelector<HTMLElement>('.ico')
    if (ico) ico.replaceWith(iconSpan('ico', 'folder', 15))
    for (const n of leaving) n.classList.add('leave')
    window.setTimeout(finish, LEAVE_MS)
    return
  }
  state.view.collapsed.delete(r.key)
  saveView()
  render()
  if (reducedMotion.matches) return
  // The row was drawn again already open: turn its chevron from closed, and fade its rows in.
  const chev = rowNode(r.key)?.querySelector('.chev')
  if (chev) { chev.classList.remove('open'); void (chev as HTMLElement).offsetWidth; chev.classList.add('open') }
  const at = state.rows.findIndex((x) => x.key === r.key)
  if (at >= 0) rowsUnder(at).forEach((n, i) => { n.style.setProperty('--i', String(Math.min(i, 8))); n.classList.add('enter') })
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
  paintSelection()
})

/**
 * Marks the selected rows in place. A click must not re-render the tree: the
 * row under the pointer would be a new element and the double-click (diff,
 * expand/collapse) would never fire.
 */
function paintSelection(): void {
  const selected = new Set(state.sel.keys)
  els.list.querySelectorAll<HTMLElement>('.row').forEach((n) => n.classList.toggle('sel', selected.has(n.dataset.key ?? '')))
}

els.list.addEventListener('dblclick', (e) => {
  const r = rowOf((e.target as HTMLElement).closest<HTMLElement>('.row')?.dataset.key)
  if (!r || (e.target as HTMLElement).closest('.chev, .cb')) return
  if (r.kind === 'file') void fileOps.showDiff(r.file.path)
  else toggleOpen(r)
})

// Enter on a file row shows its diff in Orca (Show Diff, #8, #14).
els.list.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || isMenuOpen() || isDialogOpen()) return
  const r = rowOf(state.sel.lead ?? undefined)
  if (r?.kind !== 'file') return
  e.preventDefault()
  void fileOps.showDiff(r.file.path)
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

function expandAll(): void {
  state.view.collapsed.clear()
  saveView()
  render()
}

function collapseAll(): void {
  if (state.snapshot) for (const k of containerKeys(state.snapshot, state.view)) state.view.collapsed.add(k)
  saveView()
  render()
}

els.refresh.addEventListener('click', () => { forcePending = true; void refresh() })
els.expand.addEventListener('click', expandAll)
els.collapse.addEventListener('click', collapseAll)
els.group.addEventListener('click', () => {
  state.view.groupByDir = !state.view.groupByDir
  saveView()
  render()
})

// ── Context menu and shortcuts ──

const changelists = changelistActions({ ...bridge, snapshot: () => state.snapshot })
const fileOps = fileActions(bridge)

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
    case 'moveDialog': void changelists.moveDialog(a.paths); break
    case 'copyPath': {
      const root = state.snapshot?.root
      const text = a.paths.map((p) => (a.absolute && root ? absolutePath(root, p) : p)).join('\n')
      if (copyText(text)) toast(`Copiado: ${text}`, 'ok')
      else toast('No se pudo copiar.', 'err')
      break
    }
    case 'showDiff': void fileOps.showDiff(a.path); break
    case 'openDifftool': void fileOps.openDifftool(a.path); break
    case 'commitFiles': commitFiles(a.paths); break
    case 'rollback': void fileOps.rollback(a.paths); break
    case 'deleteFiles': void fileOps.remove(a.paths); break
    case 'addToVcs': void fileOps.addToVcs(a.paths); break
    case 'jumpToSource': void fileOps.jumpToSource(a.paths); break
    case 'expandAll': expandAll(); break
    case 'collapseAll': collapseAll(); break
    case 'refresh': void refresh(); break
  }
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

wireShortcuts({
  list: els.list,
  selectRowAt: (target) => {
    const r = rowOf(target.closest<HTMLElement>('.row')?.dataset.key)
    if (!r || state.sel.keys.includes(r.key)) return
    state.sel = clickSelect(state.sel, state.rows, r.key, { ctrl: false, shift: false })
    render()
  },
  menu: () => {
    const snap = state.snapshot
    if (!snap) return null
    // Actions apply to every selected row, in tree order.
    const sel = selectionOf(state.rows, state.sel.keys, snap)
    return { sel, entries: changesMenu(sel, snap, { difftool: snap.difftool }) }
  },
  runAction,
  toast
})

els.newChangelist.addEventListener('click', () => void changelists.create())

// ── Startup ──

// Each new subscriber first gets the current context, then every focus change.
orca.on('workspace.changed', ({ context }) => {
  // Frames only see identity:/folder: ids; with none the worker uses the focused workspace.
  const next = context?.workspaceId ?? null
  if (next !== state.workspaceId) { state.sel = emptySelection(); closeMenu() }
  state.workspaceId = next
  void refresh()
})

paintStaticIcons()
reportPresence()
render()
void refresh()
// Orca closes the page while the panel is hidden (whenHidden: "close"); should
// a hidden page live on, it does not poll, and refreshes as soon as it is shown.
const isVisible = () => document.visibilityState === 'visible'
setInterval(() => { if (isVisible()) void refresh() }, POLL_MS)
document.addEventListener('visibilitychange', () => { if (isVisible()) void refresh() })
