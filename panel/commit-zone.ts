// Commit zone of the panel: the message box, Amend (prefilled with the last
// commit's message, src/shared/amend.ts), Commit / Commit and Push, and the
// AI commit message (✨ / Ctrl+Alt+G). The worker commits the saved commit
// selection; this module only sends the message and reports the result.
import type {
  BranchStatus, CommitInput, CommitResult, GenerateMessageInput, GenerateMessageResult, LastCommitMessageResult, StatusSnapshot
} from '../src/shared/protocol.ts'
import { amendOff, amendOn, type AmendDraft } from '../src/shared/amend.ts'
import { failureMessage, failureText, plural, type PanelBridge } from './bridge.ts'
import { isDialogOpen } from './dialog.ts'
import type { Activity, WriteQueue } from './work.ts'

export type CommitZoneDeps = PanelBridge & {
  snapshot: () => StatusSnapshot | null
  writes: WriteQueue
  activity: Activity
  /** Shows the branch a write returned right away, before the next status. */
  applyBranch: (branch: BranchStatus) => void
}

/** claude can take a while: the request may wait up to the bridge's maximum. */
const GENERATE_TIMEOUT_MS = 120_000

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export function commitZone(deps: CommitZoneDeps) {
  const els = {
    msg: $<HTMLTextAreaElement>('msg'),
    commit: $<HTMLButtonElement>('btn-commit'),
    commitPush: $<HTMLButtonElement>('btn-push'),
    amendBox: $<HTMLLabelElement>('amend-box'),
    amend: $<HTMLSpanElement>('amend'),
    spark: $<HTMLButtonElement>('spark')
  }
  let amend = false
  let amendDraft: AmendDraft | null = null
  /** Bumped on every Amend change: a late lastCommitMessage answer is dropped. */
  let amendSeq = 0
  let generationId: string | null = null
  let generationSeq = 0

  function render(): void {
    const committing = deps.activity.committing()
    els.amend.className = 'cb' + (amend ? ' on' : '')
    els.amend.setAttribute('aria-checked', String(amend))
    els.commit.textContent = amend ? 'Amend Commit' : 'Commit'
    els.commitPush.textContent = amend ? 'Amend and Push…' : 'Commit and Push…'
    els.commit.disabled = els.commitPush.disabled = committing !== null
    els.commit.classList.toggle('busy', committing === 'commit')
    els.commitPush.classList.toggle('busy', committing === 'push')
  }

  // ── Amend ──

  function setAmend(on: boolean): void {
    amend = on
    amendSeq++
    if (!on) {
      els.msg.value = amendOff(els.msg.value, amendDraft)
      amendDraft = null
    }
    render()
    if (on) void prefillAmend(amendSeq)
  }

  async function prefillAmend(seq: number): Promise<void> {
    if (els.msg.value.trim()) return
    let res: LastCommitMessageResult
    try {
      res = await deps.request<LastCommitMessageResult>('lastCommitMessage', deps.wsInput())
    } catch {
      return // the box just stays empty: an empty Amend message keeps the previous one
    }
    if (seq !== amendSeq || !res.ok || generationId) return
    const next = amendOn(els.msg.value, res.message)
    amendDraft = next.draft
    els.msg.value = next.text
  }

  // ── Commit ──

  async function commit(push = false): Promise<void> {
    if (deps.activity.committing() || (push && deps.activity.syncing())) return
    if (generationId) {
      deps.toast('Espera a que termine la generación del mensaje (o cancélala con ✨).', 'err')
      return
    }
    deps.activity.set({ committing: push ? 'push' : 'commit' })
    const input: CommitInput = { ...deps.wsInput(), message: els.msg.value, amend, push }
    try {
      const res = await deps.writes.enqueue(() => deps.request<CommitResult>('commit', input))
      if (res.ok) {
        els.msg.value = ''
        setAmend(false)
        deps.applyBranch(res.branch)
        const what = input.amend ? 'enmendado' : 'creado'
        const files = res.files.length ? ` con ${plural(res.files.length, 'archivo')}` : ''
        const pushed = push ? ` y subido a ${res.branch.upstream ?? 'origin'}` : ''
        deps.toast(`Commit ${res.hash} ${what}${files}${pushed}.`, 'ok')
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

  // ── AI commit message (✨) ──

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
      try {
        await deps.request('cancelGenerate', { id: generationId })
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
    generationId = id
    const hint = els.msg.value.trim()
    setGenerating(true)
    try {
      // Checkbox writes still queued must land first: the worker reads the saved selection.
      await deps.writes.idle()
      const input: GenerateMessageInput = { ...deps.wsInput(), hint, id }
      const res = await deps.request<GenerateMessageResult>('generateMessage', input, { timeoutMs: GENERATE_TIMEOUT_MS })
      setGenerating(false)
      if (res.ok) {
        replaceMessage(res.message)
        deps.toast(`Mensaje generado${hint ? ' usando tu pista' : ''}. Ctrl+Z para deshacer.`, 'ok')
      } else if ('cancelled' in res && res.cancelled) {
        deps.toast('Generación cancelada.')
      } else {
        deps.toast(failureMessage(res), 'err')
      }
    } catch (err) {
      deps.toast(failureText(err), 'err')
    } finally {
      if (generationId === id) generationId = null
      setGenerating(false)
    }
  }

  // ── Wiring ──

  els.spark.addEventListener('click', () => void generateMessage())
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
  els.amendBox.addEventListener('click', (e) => {
    e.preventDefault()
    if (deps.activity.committing()) return
    setAmend(!amend)
  })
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
    focusMessage: () => els.msg.focus()
  }
}
