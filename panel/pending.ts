// Pending commits section: a fixed, collapsible section under the changes tree
// with the commits a push would send (Por subir) and the fetched remote ones
// the branch lacks (Por bajar). A commit opens to its files; a file opens its
// diff in that commit in a viewer over the panel (Orca's diff tab only shows
// local changes). Push from here fetches first and stops when the remote has
// commits the branch lacks, opening Por bajar and offering Pull con rebase.
// Plain Pull is offered when it can fast-forward (nothing to push); with
// commits on both sides, Pull con rebase.
//
// The lists are read again when the branch's ↑/↓ change, after a Commit,
// Push, Fetch or Pull (applyBranch), and on Refresh. A late answer for another
// workspace, or older than the last request, is dropped.
import type {
  BranchStatus, CommitDiffResult, CommitFilesResult, CommitInfo, FileChange, PendingCommitsResult, RemoteResult,
  StatusSnapshot
} from '../src/shared/protocol.ts'
import { patchLines } from '../src/shared/patch.ts'
import { relativeDate } from '../src/shared/when.ts'
import { failureMessage, failureText, plural, type PanelBridge } from './bridge.ts'
import { showModal } from './dialog.ts'
import { iconMarkup, iconSpan } from './icons.ts'
import type { Activity } from './work.ts'

export type PendingDeps = PanelBridge & {
  activity: Activity
  applyBranch: (branch: BranchStatus) => void
  /** The toolbar's Pull (fast-forward only). */
  pull: () => Promise<void>
  /** Pull con rebase: the local commits on top of the remote ones, for a diverged branch. */
  pullRebase: () => Promise<void>
}

const OPEN_KEY = 'changes.pending.v1'

type Group = 'outgoing' | 'incoming'
type Lists = { upstream: string | null; outgoing: CommitInfo[]; incoming: CommitInfo[] }

const STATUS_CLASS = { A: 'f-A', M: 'f-M', D: 'f-D', R: 'f-R', '?': 'f-U' } as const

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

function loadOpen(): { section: boolean } & Record<Group, boolean> {
  try {
    const raw = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null')
    if (raw && typeof raw.section === 'boolean') {
      return { section: raw.section, outgoing: raw.outgoing !== false, incoming: raw.incoming !== false }
    }
  } catch { /* defaults */ }
  return { section: true, outgoing: true, incoming: true }
}

export function pendingSection(deps: PendingDeps) {
  const root = document.getElementById('pending') as HTMLElement
  const head = el('div', 'pend-h')
  const body = el('div', 'pend-b')
  root.append(head, body)

  const open = loadOpen()
  let workspace: string | null = null
  /** Push needs a branch: a detached HEAD gets no Push button. */
  let onBranch = false
  let lists: Lists | null = null
  let error: string | null = null
  /** Branch state the lists were read for; a different one reads them again. */
  let readFor = ''
  let seq = 0
  /** Expanded commits (by hash) and their files once read. */
  const expanded = new Set<string>()
  const files = new Map<string, FileChange[] | { error: string }>()

  const saveOpen = () => {
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(open)) } catch { /* not remembered */ }
  }

  // ── Data ──

  async function load(): Promise<void> {
    const mine = ++seq
    const ws = workspace
    try {
      const res = await deps.request<PendingCommitsResult>('pendingCommits', deps.wsInput())
      if (mine !== seq || ws !== workspace) return
      if (res.ok) {
        lists = { upstream: res.upstream, outgoing: res.outgoing, incoming: res.incoming }
        error = null
      } else {
        lists = null
        error = failureMessage(res)
      }
    } catch (err) {
      if (mine !== seq || ws !== workspace) return
      error = failureText(err)
    }
    render()
  }

  /** Called with every status: reads the lists when the branch moved, or always with `force`. */
  function update(snap: StatusSnapshot | null, force = false): void {
    if (!snap) {
      // The status failed: another workspace's commits must not stay on screen.
      workspace = null
      lists = null
      error = null
      readFor = ''
      render()
      return
    }
    onBranch = snap.branch.name !== null
    const ws = snap.workspace.id
    if (ws !== workspace) {
      workspace = ws
      lists = null
      error = null
      expanded.clear()
      readFor = ''
      render()
    }
    const b = snap.branch
    const key = `${b.name}|${b.upstream}|${b.ahead}|${b.behind}`
    if (!force && key === readFor) return
    readFor = key
    void load()
  }

  async function toggleCommit(c: CommitInfo): Promise<void> {
    if (expanded.delete(c.hash)) { render(); return }
    expanded.add(c.hash)
    render()
    const cached = files.get(c.hash)
    if (Array.isArray(cached)) return
    const ws = workspace
    try {
      const res = await deps.request<CommitFilesResult>('commitFiles', { ...deps.wsInput(), hash: c.hash })
      files.set(c.hash, res.ok ? res.files : { error: failureMessage(res) })
    } catch (err) {
      files.set(c.hash, { error: failureText(err) })
    }
    if (ws === workspace) render()
  }

  // ── Push / Pull ──

  async function push(): Promise<void> {
    if (deps.activity.committing() || deps.activity.remoteBusy()) return
    deps.activity.set({ committing: 'push' })
    // The answer belongs to the workspace that asked, even if another is on screen by then.
    const ws = workspace
    try {
      const res = await deps.request<RemoteResult>('push', deps.wsInput())
      const here = ws === workspace
      if (res.ok) {
        if (here) deps.applyBranch(res.branch)
        deps.toast(`Push hecho a ${res.branch.upstream ?? 'origin'}.`, 'ok')
      } else if ('incoming' in res) {
        if (here) { deps.applyBranch(res.branch); showIncoming() }
        deps.toast(res.error, 'err', { label: 'Pull con rebase', run: () => void deps.pullRebase() })
      } else {
        deps.toast(failureMessage(res), 'err', { label: 'Push', run: () => void push() })
      }
    } catch (err) {
      deps.toast(failureText(err), 'err')
    } finally {
      deps.activity.set({ committing: null })
      void deps.refresh()
    }
  }

  /** Opens the section on Por bajar: a push found commits the branch lacks. */
  function showIncoming(): void {
    open.section = true
    open.incoming = true
    saveOpen()
    render()
    root.scrollIntoView({ block: 'nearest' })
  }

  // ── Rendering ──

  function commitRow(c: CommitInfo): HTMLElement {
    const row = el('div', 'row pc')
    row.style.setProperty('--d', '1')
    const isOpen = expanded.has(c.hash)
    row.append(iconSpan('chev' + (isOpen ? ' open' : ''), 'chevron-right', 14))
    row.append(el('span', 'hash', c.short))
    row.append(el('span', 'name', c.subject))
    const when = relativeDate(c.date)
    row.append(el('span', 'hint', when ? `${c.author} · ${when}` : c.author))
    row.title = `${c.short} · ${c.author} · ${new Date(c.date).toLocaleString()}\n${c.subject}`
    row.addEventListener('click', () => void toggleCommit(c))
    return row
  }

  function fileRows(c: CommitInfo): HTMLElement[] {
    const got = files.get(c.hash)
    if (got === undefined) return [el('div', 'pend-note', 'Leyendo archivos…')]
    if (!Array.isArray(got)) return [el('div', 'pend-note err', got.error)]
    if (!got.length) return [el('div', 'pend-note', 'Sin cambios de archivos (merge o commit vacío).')]
    return got.map((f) => {
      const cls = STATUS_CLASS[f.status]
      const row = el('div', 'row file')
      row.style.setProperty('--d', '2')
      const slash = f.path.lastIndexOf('/')
      row.append(el('span', 'chev none'))
      row.append(iconSpan(`ico ${cls}`, 'file', 15))
      row.append(el('span', `name ${cls}`, f.path.slice(slash + 1)))
      row.append(el('span', 'hint', slash < 0 ? '' : f.path.slice(0, slash)))
      const meta = el('span', 'meta')
      meta.append(el('span', `st ${cls}`, f.status))
      row.append(meta)
      row.title = f.origPath ? `${f.origPath} → ${f.path}` : f.path
      row.addEventListener('click', () => void showDiff(c, f))
      return row
    })
  }

  function groupRows(group: Group, title: string, commits: CommitInfo[]): HTMLElement[] {
    const row = el('div', 'row g')
    row.style.setProperty('--d', '0')
    row.append(iconSpan('chev' + (open[group] ? ' open' : ''), 'chevron-right', 14))
    row.append(iconSpan('ico', group === 'outgoing' ? 'arrow-up' : 'arrow-down', 14))
    row.append(el('span', 'name', title))
    row.append(el('span', 'count', plural(commits.length, 'commit')))
    row.addEventListener('click', () => { open[group] = !open[group]; saveOpen(); render() })
    if (!open[group]) return [row]
    const out: HTMLElement[] = [row]
    for (const c of commits) {
      out.push(commitRow(c))
      if (expanded.has(c.hash)) out.push(...fileRows(c))
    }
    return out
  }

  function render(): void {
    head.replaceChildren()
    body.replaceChildren()
    const n = lists ? { out: lists.outgoing.length, in: lists.incoming.length } : null
    head.append(iconSpan('chev' + (open.section ? ' open' : ''), 'chevron-right', 14))
    head.append(el('span', 'pend-t', 'Commits'))
    if (n) {
      head.append(el('span', 'pend-c' + (n.out ? ' hot' : ''), `↑${n.out}`))
      head.append(el('span', 'pend-c' + (n.in ? ' hot' : ''), `↓${n.in}`))
    }
    head.append(el('span', 'grow'))
    // Plain Pull only fast-forwards: with commits on both sides it is Pull con rebase.
    if (n?.in) {
      const diverged = n.out > 0
      const pull = el('button', 'btn sm ghost', diverged ? 'Rebase' : 'Pull')
      pull.title = diverged
        ? 'Pull con rebase: trae los commits del remoto y pone los tuyos encima (sin merge; los cambios sin commit se guardan y se reponen)'
        : 'Pull (--ff-only)'
      pull.disabled = deps.activity.remoteBusy() || deps.activity.committing() !== null
      pull.addEventListener('click', (e) => { e.stopPropagation(); void (diverged ? deps.pullRebase() : deps.pull()) })
      head.append(pull)
    }
    if (n?.out && onBranch) {
      const btn = el('button', 'btn sm primary', 'Push')
      btn.title = 'Fetch y Push (crea el upstream si no existe; nunca fuerza)'
      btn.disabled = deps.activity.remoteBusy() || deps.activity.committing() !== null
      btn.classList.toggle('busy', deps.activity.committing() === 'push')
      btn.addEventListener('click', (e) => { e.stopPropagation(); void push() })
      head.append(btn)
    }
    root.classList.toggle('open', open.section)
    if (!open.section) return
    if (error) { body.append(el('div', 'pend-note err', error)); return }
    if (!lists) { body.append(el('div', 'pend-note', 'Leyendo commits…')); return }
    const target = lists.upstream ?? 'origin'
    if (!lists.outgoing.length && !lists.incoming.length) {
      body.append(el('div', 'pend-note', lists.upstream ? `Al día con ${lists.upstream} (tras el último Fetch).` : 'No hay commits por subir.'))
      return
    }
    if (lists.outgoing.length) body.append(...groupRows('outgoing', `Por subir a ${target}`, lists.outgoing))
    if (lists.incoming.length) body.append(...groupRows('incoming', `Por bajar de ${target}`, lists.incoming))
  }

  head.addEventListener('click', () => {
    open.section = !open.section
    saveOpen()
    render()
  })
  deps.activity.onChange(render)
  render()

  // ── Diff viewer ──

  async function showDiff(c: CommitInfo, f: FileChange): Promise<void> {
    const dlg = el('dialog', 'cfg cdiff')
    const top = el('div', 'cfg-h')
    const title = el('span', 'cfg-t')
    title.append(el('span', 'hash', c.short), document.createTextNode(' ' + f.path))
    title.title = `${c.subject}\n${f.origPath ? `${f.origPath} → ` : ''}${f.path}`
    const x = el('button', 'tb')
    x.type = 'button'
    x.setAttribute('aria-label', 'Cerrar')
    x.innerHTML = iconMarkup('x', 14) // static markup
    x.addEventListener('click', () => dlg.close())
    top.append(title, x)
    const view = el('div', 'cdiff-b')
    view.append(el('div', 'pend-note', 'Leyendo diff…'))
    dlg.append(top, view)
    showModal(dlg)
    let text: string | null = null
    let res: CommitDiffResult | null = null
    try {
      res = await deps.request<CommitDiffResult>('commitDiff', {
        ...deps.wsInput(), hash: c.hash, path: f.path, origPath: f.origPath
      })
    } catch (err) {
      text = failureText(err)
    }
    view.replaceChildren()
    if (res && !res.ok) text = failureMessage(res)
    else if (res?.ok && res.binary) text = 'Archivo binario: no hay diff de texto.'
    else if (res?.ok && !res.patch) text = 'Sin diferencias de contenido (solo cambió el modo o el nombre).'
    if (text !== null || !res?.ok) { view.append(el('div', 'pend-note', text ?? '')); return }
    const table = el('div', 'cdiff-t')
    for (const line of patchLines(res.patch)) {
      const r = el('div', `dl ${line.kind}`)
      r.append(el('span', 'ln', line.oldNo === null ? '' : String(line.oldNo)))
      r.append(el('span', 'ln', line.newNo === null ? '' : String(line.newNo)))
      const mark = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
      r.append(el('span', 'tx', line.kind === 'hunk' || line.kind === 'note' ? line.text : mark + line.text))
      table.append(r)
    }
    view.append(table)
  }

  return { update, showIncoming }
}
