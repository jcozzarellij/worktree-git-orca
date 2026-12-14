// Commit zone of the panel: the message box, the Commit button and its arrow
// menu (Commit and Push…, Amend: prefilled with the last commit's message,
// src/shared/amend.ts), the message history (recent commit messages refill the box), and the AI commit message (✨ / Ctrl+Alt+G). The worker commits the saved commit
// selection; this module only sends the message and reports the result.
//
// The box holds the draft of the workspace shown (src/shared/drafts.ts):
// switching workspace swaps drafts, and a commit or an AI message always lands
// in the draft of the workspace it was asked for, shown or not.
import type {
  BranchStatus, CommitInput, CommitResult, GenerateMessageInput, GenerateMessageResult, LastCommitMessageResult,
  RecentCommitMessagesResult, RemoteResult, StatusSnapshot
} from '../src/shared/protocol.ts'
import { amendOff, amendOn, type AmendDraft } from '../src/shared/amend.ts'
import { draftOf, parseDrafts, withDraft, type Draft, type Drafts } from '../src/shared/drafts.ts'
import { failureMessage, failureText, plural, type PanelBridge } from './bridge.ts'
import { isDialogOpen } from './dialog.ts'
import { closeMenu, isMenuOpen, openMenuAt } from './menu.ts'
import type { Activity, WriteQueue } from './work.ts'

export type CommitZoneDeps = PanelBridge & {
  snapshot: () => StatusSnapshot | null
  writes: WriteQueue
  activity: Activity
  /** Shows the branch a write returned right away, before the next status. */
  applyBranch: (branch: BranchStatus) => void
  /** Pull con rebase, offered when a push found remote commits the branch lacks. */
  pullRebase: () => Promise<void>
  /** Opens the pending commits section on Por bajar: a push found remote commits the branch lacks. */
  showIncoming: () => void
}

/** claude can take a while: the request may wait up to the bridge's maximum. */
const GENERATE_TIMEOUT_MS = 120_000
const DRAFTS_KEY = 'changes.drafts.v1'
/** The toasts of one AI generation replace each other: "Generando…" → its result. */
const GENERATE_TOAST = 'generate'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

function loadDrafts(): Drafts {
  try {
    return parseDrafts(JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? 'null'))
  } catch {
    return {}
  }
}

export function commitZone(deps: CommitZoneDeps) {
  const els = {
    msg: $<HTMLTextAreaElement>('msg'),
    commit: $<HTMLButtonElement>('btn-commit'),
    more: $<HTMLButtonElement>('btn-more'),
    spark: $<HTMLButtonElement>('spark'),
    history: $<HTMLButtonElement>('history')
  }
  let drafts = loadDrafts()
  /** Workspace whose draft is in the box ('' before the first status). */
  let shown = ''
  let amend = false
  let amendDraft: AmendDraft | null = null
  /** Bumped on every Amend or workspace change: a late lastCommitMessage answer is dropped. */
  let amendSeq = 0
  /** Running AI generations: workspace → generation id. */
  const generating = new Map<string, string>()
  let generationSeq = 0

  // ── Drafts ──

  /** Saves the box into the shown workspace's draft (and localStorage: the page is closed while hidden). */
  function saveShown(): void {
    drafts = withDraft(drafts, shown, { message: els.msg.value, amend, amendDraft })
    persist()
  }

  function persist(): void {
    try {
      localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts))
    } catch { /* storage full or denied: drafts last while the page lives */ }
  }

  /** Changes a workspace's draft, in the box when it is the one shown. */
  function updateDraft(key: string, patch: Partial<Draft>): void {
    if (key !== shown) {
      drafts = withDraft(drafts, key, patch)
      persist()
      return
    }
    if (patch.message !== undefined) els.msg.value = patch.message
    if (patch.amend !== undefined) amend = patch.amend
    if (patch.amendDraft !== undefined) amendDraft = patch.amendDraft
    saveShown()
    render()
  }

  /** Puts `key`'s draft in the box, keeping the one shown until now. */
  function showWorkspace(key: string): void {
    if (key === shown) return
    saveShown()
    shown = key
    const d = draftOf(drafts, key)
    els.msg.value = d.message
    amend = d.amend
    amendDraft = d.amendDraft
    amendSeq++
    render()
  }

  /** The workspace a request is for: the one shown, named so it cannot change on the way. */
  const target = (key: string) => (key ? { workspaceId: key } : deps.wsInput())

  const pushLabel = () => (amend ? 'Amend and Push…' : 'Commit and Push…')

  function render(): void {
    const committing = deps.activity.committing()
    els.commit.textContent = committing === 'push' ? pushLabel() : amend ? 'Amend Commit' : 'Commit'
    els.commit.title = amend
      ? 'Enmendar el último commit (Ctrl+Enter). Mensaje vacío: conserva el anterior.'
      : 'Commit de los archivos marcados (Ctrl+Enter)'
    els.commit.disabled = els.more.disabled = committing !== null
    els.commit.classList.toggle('busy', committing !== null)
    els.more.classList.toggle('on', amend)
    const busy = generating.has(shown)
    els.spark.classList.toggle('busy', busy)
    els.spark.title = busy
      ? 'Generando… clic (o Ctrl+Alt+G) para cancelar'
      : 'Generar mensaje con IA (Ctrl+Alt+G) — usa lo escrito como pista'
    els.spark.setAttribute('aria-busy', String(busy))
    els.msg.classList.toggle('gen', busy)
    els.msg.readOnly = busy
    els.history.disabled = busy || committing !== null
  }

  // ── Amend ──

  function setAmend(on: boolean): void {
    amendSeq++
    if (on) {
      updateDraft(shown, { amend: true })
      void prefillAmend(shown, amendSeq)
    } else {
      updateDraft(shown, { amend: false, message: amendOff(els.msg.value, amendDraft), amendDraft: null })
    }
  }

  async function prefillAmend(key: string, seq: number): Promise<void> {
    if (els.msg.value.trim()) return
    let res: LastCommitMessageResult
    try {
      res = await deps.request<LastCommitMessageResult>('lastCommitMessage', target(key))
    } catch {
      return // the box just stays empty: an empty Amend message keeps the previous one
    }
    if (seq !== amendSeq || key !== shown || !res.ok || generating.has(key)) return
    const next = amendOn(els.msg.value, res.message)
    updateDraft(key, { message: next.text, amendDraft: next.draft })
  }

  // ── Commit ──

  async function commit(push = false): Promise<void> {
    if (deps.activity.committing() || (push && deps.activity.syncing())) return
    const key = shown
    if (generating.has(key)) {
      deps.toast('Espera a que termine la generación del mensaje (o cancélala con ✨).', 'err')
      return
    }
    deps.activity.set({ committing: push ? 'push' : 'commit' })
    const input: CommitInput = { ...target(key), message: els.msg.value, amend, push }
    try {
      const res = await deps.writes.enqueue(() => deps.request<CommitResult>('commit', input))
      const made = res.ok ? res : 'pushFailed' in res ? res.pushFailed : null
      if (made) {
        // The commit exists: its message must not be committed again.
        updateDraft(key, { message: '', amend: false, amendDraft: null })
        if (key === shown) deps.applyBranch(made.branch)
      }
      if (res.ok) {
        const what = input.amend ? 'enmendado' : 'creado'
        const files = res.files.length ? ` con ${plural(res.files.length, 'archivo')}` : ''
        const pushed = push ? ` y subido a ${res.branch.upstream ?? 'origin'}` : ''
        deps.toast(`Commit ${res.hash} ${what}${files}${pushed}.`, 'ok')
      } else if ('pushFailed' in res && res.incoming) {
        if (key === shown) deps.showIncoming()
        deps.toast(res.error, 'err', { label: 'Pull con rebase', run: () => void deps.pullRebase() })
      } else if ('pushFailed' in res) {
        deps.toast(failureMessage(res), 'err', { label: 'Push', run: () => void retryPush(key) })
      } else {
        deps.toast(failureMessage(res), 'err')
        if (!input.message.trim() && !input.amend) els.msg.focus()
      }
    } catch (err) {
      deps.toast(failureText(err), 'err')
    } finally {
      deps.activity.set({ committing: null })
      void deps.refresh()
    }
  }

  /** Push only, after a Commit and Push whose commit was made but whose push failed. */
  async function retryPush(key: string): Promise<void> {
    if (deps.activity.committing() || deps.activity.remoteBusy()) return
    deps.activity.set({ committing: 'push' })
    try {
      const res = await deps.request<RemoteResult>('push', target(key))
      if (res.ok) {
        if (key === shown) deps.applyBranch(res.branch)
        deps.toast(`Push hecho a ${res.branch.upstream ?? 'origin'}.`, 'ok')
      } else if ('incoming' in res) {
        if (key === shown) { deps.applyBranch(res.branch); deps.showIncoming() }
        deps.toast(res.error, 'err', { label: 'Pull con rebase', run: () => void deps.pullRebase() })
      } else {
        deps.toast(failureMessage(res), 'err', { label: 'Push', run: () => void retryPush(key) })
      }
    } catch (err) {
      deps.toast(failureText(err), 'err')
    } finally {
      deps.activity.set({ committing: null })
      void deps.refresh()
    }
  }

  // ── AI commit message (✨) ──

  /** Replaces the box's text as one edit, so Ctrl+Z brings the previous text back. */
  function replaceMessage(text: string): void {
    els.msg.focus()
    els.msg.select()
    if (!document.execCommand('insertText', false, text)) els.msg.value = text
    saveShown()
  }

  /** ✨ / Ctrl+Alt+G: generates the message from the commit selection; a second press cancels. */
  async function generateMessage(): Promise<void> {
    const key = shown
    const running = generating.get(key)
    if (running) {
      try {
        await deps.request('cancelGenerate', { id: running })
      } catch (err) {
        deps.toast(failureText(err), 'err')
      }
      return
    }
    const snap = deps.snapshot()
    if (snap && !snap.checked.length) {
      deps.toast('Marca al menos un archivo para generar el mensaje de commit.', 'err')
      return
    }
    const id = `panel-${Date.now()}-${++generationSeq}`
    generating.set(key, id)
    const hint = els.msg.value.trim()
    render()
    deps.toast('Generando el mensaje con IA… (✨ o Ctrl+Alt+G para cancelar)', '', undefined, GENERATE_TOAST)
    try {
      // Checkbox writes still queued must land first: the worker reads the saved selection.
      await deps.writes.idle()
      const input: GenerateMessageInput = { ...target(key), hint, id }
      const res = await deps.request<GenerateMessageResult>('generateMessage', input, { timeoutMs: GENERATE_TIMEOUT_MS })
      if (generating.get(key) === id) generating.delete(key)
      render()
      if (res.ok) {
        if (key === shown) replaceMessage(res.message)
        else updateDraft(key, { message: res.message })
        const where = key === shown ? '' : ' (guardado en el borrador de su workspace)'
        deps.toast(`Mensaje generado${hint ? ' usando tu pista' : ''}${where}. Ctrl+Z para deshacer.`, 'ok', undefined, GENERATE_TOAST)
      } else if ('cancelled' in res && res.cancelled) {
        deps.toast('Generación cancelada.', '', undefined, GENERATE_TOAST)
      } else {
        deps.toast(failureMessage(res), 'err', undefined, GENERATE_TOAST)
      }
    } catch (err) {
      deps.toast(failureText(err), 'err', undefined, GENERATE_TOAST)
    } finally {
      if (generating.get(key) === id) generating.delete(key)
      render()
    }
  }

  // ── Message history ──

  /** Menu of the branch's recent commit messages; picking one refills the box (Ctrl+Z undoes it). */
  async function openHistory(): Promise<void> {
    const key = shown
    const focused = deps.wsInput().workspaceId
    /** False once the box belongs to another workspace, or ✨ or a commit will overwrite it. */
    const canRefill = () =>
      key === shown && focused === deps.wsInput().workspaceId && !generating.has(key) && !deps.activity.committing()
    let res: RecentCommitMessagesResult
    try {
      res = await deps.request<RecentCommitMessagesResult>('recentCommitMessages', target(key))
    } catch (err) {
      deps.toast(failureText(err), 'err')
      return
    }
    // A late answer must not cover a dialog or another menu opened meanwhile.
    if (!canRefill() || isMenuOpen() || document.querySelector('dialog[open]')) return
    if (!res.ok) return deps.toast(failureMessage(res), 'err')
    if (!res.messages.length) return deps.toast('Todavía no hay commits en esta rama.')
    openMenuAt(els.history.getBoundingClientRect(), res.messages.map((message) => ({
      label: message.split('\n', 1)[0],
      run: () => { if (canRefill()) replaceMessage(message) }
    })), { onClose: () => els.history.focus() })
  }

  // ── Wiring ──

  els.spark.addEventListener('click', () => void generateMessage())
  els.history.addEventListener('click', () => void openHistory())
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === 'KeyG' && !isDialogOpen()) {
        e.preventDefault()
        // Holding the keys repeats them: that must not cancel what was just started.
        if (!e.repeat) void generateMessage()
      }
    },
    true
  )
  els.commit.addEventListener('click', () => void commit())
  els.more.addEventListener('click', () => {
    if (deps.activity.committing()) return
    openMenuAt(els.more.parentElement!.getBoundingClientRect(), [
      {
        label: pushLabel(),
        icon: 'arrow-up',
        run: () => void commit(true)
      },
      'sep',
      {
        label: 'Amend',
        checked: amend,
        run: () => { if (!deps.activity.committing()) setAmend(!amend) }
      }
    ], { onClose: () => els.more.focus() })
  })
  deps.activity.onChange(() => { if (deps.activity.committing()) closeMenu() })
  els.msg.addEventListener('input', saveShown)
  els.msg.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void commit()
    }
  })
  deps.activity.onChange(render)
  render()

  return {
    /** Commit Files…: the message box gets the focus. */
    focusMessage: () => els.msg.focus(),
    /** The panel now shows workspace `id`: its draft goes in the box. */
    showWorkspace
  }
}
