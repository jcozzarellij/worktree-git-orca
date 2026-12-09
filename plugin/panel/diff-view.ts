// Diff view: an overlay over the whole panel with one file's diff against
// HEAD. The worker parses the diff (src/shared/diff.ts); this file only
// renders it. Built from DOM nodes (never innerHTML with file content).
// While open it owns the keyboard: keys do not reach the tree's shortcuts,
// and Esc closes it. Styles live in index.html (.diff*).
import type { DiffLine, DiffResult, Failure, OpenDifftoolResult } from '../src/shared/protocol.ts'

export type DiffViewDeps = {
  request: <T>(name: string, input?: Record<string, unknown>) => Promise<T>
  /** Workspace the panel shows, added to every request. */
  wsInput: () => Record<string, unknown>
  toast: (text: string, kind?: '' | 'ok' | 'err') => void
  /** Called after the view closes: give the focus back to the tree. */
  onClose: () => void
}

const CLOSE_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

function button(cls: string, label: string, title: string, run: () => void): HTMLButtonElement {
  const b = el('button', cls, label) as HTMLButtonElement
  b.type = 'button'
  b.title = title
  b.addEventListener('click', run)
  return b
}

const failureText = (err: any) => `El worker no respondió (${err?.code ?? 'error'}): ${err?.message ?? err}`

const PREFIX = { add: '+', del: '-', ctx: ' ', hunk: '', note: '' } as const

function lineEl(l: DiffLine): HTMLElement {
  const row = el('div', `dl ${l.kind}`)
  row.append(el('span', 'n', l.oldNo === null ? '' : String(l.oldNo)))
  row.append(el('span', 'n', l.newNo === null ? '' : String(l.newNo)))
  row.append(el('span', 't', l.kind === 'hunk' || l.kind === 'note' ? l.text : PREFIX[l.kind] + l.text))
  return row
}

export function diffView(deps: DiffViewDeps) {
  let root: HTMLElement | null = null
  /** Bumped on every open/close: a late answer for another file is dropped. */
  let token = 0

  const isOpen = () => root !== null

  function close(): void {
    if (!root) return
    root.remove()
    root = null
    token++
    deps.onClose()
  }

  async function jumpToSource(path: string): Promise<void> {
    // openInEditor is the worker handler of ticket #7 (Jump to Source).
    try {
      const res = await deps.request<{ ok: true } | Failure>('openInEditor', { ...deps.wsInput(), path })
      if (res && res.ok === false) deps.toast(res.error, 'err')
    } catch (err) {
      deps.toast(failureText(err), 'err')
    }
  }

  async function openDifftool(path: string): Promise<void> {
    try {
      const res = await deps.request<OpenDifftoolResult>('openDifftool', { ...deps.wsInput(), path })
      if (!res.ok) deps.toast(res.command ? `${res.error}\n${res.command}` : res.error, 'err')
    } catch (err) {
      deps.toast(failureText(err), 'err')
    }
  }

  function header(path: string, res: DiffResult | null): HTMLElement {
    const h = el('div', 'diff-h')
    if (res?.ok) h.append(el('span', `st f-${res.status === '?' ? 'U' : res.status}`, res.status === '?' ? 'U' : res.status))
    const shown = res?.ok && res.origPath !== undefined ? `${res.origPath} → ${res.path}` : path
    const p = el('span', 'p', shown)
    p.title = shown
    h.append(p)
    if (res?.ok && !res.binary) {
      const meta = el('span', 'meta')
      meta.append(el('span', 'a', `+${res.additions}`), el('span', 'd', `-${res.deletions}`))
      h.append(meta)
    }
    if (res?.ok && res.hasDifftool) {
      h.append(button('btn sm', 'Difftool', 'Abrir en el difftool de git configurado', () => void openDifftool(path)))
    }
    h.append(button('btn sm', 'Jump to Source', 'Abrir el archivo en el editor (F4)', () => void jumpToSource(path)))
    const x = button('tb', '', 'Cerrar (Esc)', close)
    x.innerHTML = CLOSE_ICON // static constant
    x.setAttribute('aria-label', 'Cerrar')
    h.append(x)
    return h
  }

  function body(res: DiffResult | null): HTMLElement {
    const b = el('div', 'diff-b')
    if (!res) b.append(el('div', 'diff-msg', 'Cargando diff…'))
    else if (!res.ok) {
      const msg = el('div', 'diff-msg err', res.error)
      if (res.command) msg.append(el('code', undefined, res.command))
      b.append(msg)
    } else if (res.binary) b.append(el('div', 'diff-msg', 'Archivo binario: no hay diff de texto.'))
    else if (!res.lines.length) b.append(el('div', 'diff-msg', 'Sin cambios de contenido.'))
    else b.append(...res.lines.map(lineEl))
    return b
  }

  function paint(path: string, res: DiffResult | null): void {
    if (!root) return
    root.replaceChildren(header(path, res), body(res))
  }

  /** Opens the view on `path` (repo-relative) and loads its diff. */
  async function open(path: string): Promise<void> {
    if (!root) {
      root = el('div', 'diff')
      root.tabIndex = -1
      root.setAttribute('role', 'dialog')
      root.setAttribute('aria-label', 'Diff')
      // The view owns the keyboard: tree shortcuts must not act behind it.
      root.addEventListener('keydown', (e) => {
        e.stopPropagation()
        if (e.key === 'Escape') { e.preventDefault(); close() }
      })
      document.body.append(root)
    }
    const mine = ++token
    paint(path, null)
    root.focus()
    let res: DiffResult
    try {
      res = await deps.request<DiffResult>('diff', { ...deps.wsInput(), path })
    } catch (err) {
      res = { ok: false, error: failureText(err) }
    }
    if (mine !== token) return
    paint(path, res)
    root?.focus()
  }

  return { open, close, isOpen }
}
