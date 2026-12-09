// ⚙ view (ticket #11): the commit instructions settings, over the whole panel
// as in the prototype. Language, model, effort and the global template are
// read with settings.get and saved with settings.set (the worker validates
// them and shows its message here). Restaurar por defecto only fills the
// default template in: nothing is saved until Guardar. Esc or Cancelar close
// without saving. Built from DOM nodes (the template is user text).
import { TEMPLATE_VARIABLES } from '../src/shared/commit-instructions.ts'
import type { CommitSettings, SettingsGetResult, SettingsSetResult } from '../src/shared/protocol.ts'
import { showModal } from './dialog.ts'

export type SettingsViewDeps = {
  request: <T>(name: string, input?: Record<string, unknown>) => Promise<T>
  /** Workspace the panel shows, so the view can tell whether its repo has its own instructions. */
  wsInput: () => Record<string, unknown>
  toast: (text: string, kind?: '' | 'ok' | 'err') => void
}

const LANGUAGE_OPTIONS = [
  { value: 'es', label: 'Español' },
  { value: 'en', label: 'Inglés' },
  { value: 'repo', label: 'Igual que el repo' }
]
const MODEL_OPTIONS = ['haiku', 'sonnet', 'opus']
const EFFORT_OPTIONS = ['low', 'medium', 'high']

const CLOSE_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

/** A select with `options`; a saved value outside them is kept as an extra option. */
function select(name: string, label: string, options: { value: string; label: string }[], value: string): HTMLLabelElement {
  const wrap = el('label', 'fld', label)
  const s = el('select', 'txt')
  s.name = name
  const all = options.some((o) => o.value === value) ? options : [...options, { value, label: value }]
  for (const o of all) {
    const opt = el('option', undefined, o.label)
    opt.value = o.value
    s.append(opt)
  }
  s.value = value
  wrap.append(s)
  return wrap
}

const plain = (values: string[]) => values.map((v) => ({ value: v, label: v }))

/** Variables help: each variable as code, plus what leaving one out does. */
function help(): HTMLDivElement {
  const div = el('div', 'help')
  div.append('Variables: ')
  for (const v of TEMPLATE_VARIABLES) div.append(el('code', undefined, `{{${v}}}`), ' ')
  div.append(
    el('br'),
    'Se sustituyen al generar. ',
    el('code', undefined, '{{status}}'), ' y ', el('code', undefined, '{{diff}}'),
    ' solo incluyen los archivos marcados; si quitas una variable, ese dato no se calcula ni se envía. ',
    'La IA corre sin herramientas: solo devuelve texto, nunca ejecuta git.'
  )
  return div
}

export function settingsView(deps: SettingsViewDeps) {
  let opening = false

  async function open(): Promise<void> {
    if (opening || document.querySelector('dialog.cfg')) return
    opening = true
    let res: SettingsGetResult
    try {
      res = await deps.request<SettingsGetResult>('settings.get', deps.wsInput())
    } catch (err: any) {
      deps.toast(`El worker no respondió (${err?.code ?? 'error'}): ${err?.message ?? err}`, 'err')
      return
    } finally {
      opening = false
    }
    if (!res.ok) {
      deps.toast(res.error, 'err')
      return
    }
    render(res.settings, res.defaultTemplate, res.repoInstructions)
  }

  function render(settings: CommitSettings, defaultTemplate: string, repoInstructions: boolean): void {
    const dlg = el('dialog', 'cfg')
    const form = el('form')
    form.method = 'dialog'

    const head = el('div', 'cfg-h')
    const close = el('button', 'tb')
    close.type = 'button'
    close.title = 'Cerrar (Esc)'
    close.innerHTML = CLOSE_ICON
    head.append(el('span', 'cfg-t', 'Instrucciones de commit'), close)

    const body = el('div', 'cfg-b')
    const row = el('div', 'row3')
    row.append(
      select('language', 'Idioma', LANGUAGE_OPTIONS, settings.language),
      select('model', 'Modelo', plain(MODEL_OPTIONS), settings.model),
      select('effort', 'Effort', plain(EFFORT_OPTIONS), settings.effort)
    )
    body.append(row)
    if (repoInstructions) {
      const note = el('div', 'src')
      note.append(
        'Este repo tiene ',
        el('code', undefined, '.orca/commit-instructions.md'),
        ': esa plantilla tiene prioridad sobre la global (idioma, modelo y effort sí se aplican).'
      )
      body.append(note)
    }
    const tplLabel = el('label', 'fld grow', 'Plantilla global')
    const tpl = el('textarea', 'txt')
    tpl.name = 'template'
    tpl.spellcheck = false
    tpl.value = settings.template
    tplLabel.append(tpl)
    const error = el('div', 'err')
    error.hidden = true
    const showError = (text: string) => {
      error.textContent = text
      error.className = 'err'
      error.hidden = false
    }
    body.append(tplLabel, help(), error)

    const foot = el('div', 'cfg-f')
    const reset = el('button', 'btn', 'Restaurar por defecto')
    reset.type = 'button'
    const cancel = el('button', 'btn', 'Cancelar')
    cancel.type = 'button'
    const save = el('button', 'btn primary', 'Guardar')
    save.type = 'submit'
    foot.append(reset, cancel, save)

    form.append(head, body, foot)
    dlg.append(form)

    close.addEventListener('click', () => dlg.close('cancel'))
    cancel.addEventListener('click', () => dlg.close('cancel'))
    reset.addEventListener('click', () => {
      tpl.value = defaultTemplate
      tpl.focus()
      tpl.setSelectionRange(0, 0)
      tpl.scrollTop = 0
      // The toast sits under the modal (top layer): tell it here.
      error.textContent = 'Plantilla por defecto restaurada (falta Guardar).'
      error.className = 'note'
      error.hidden = false
    })
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      if (save.disabled) return
      const value = (name: string) => (form.elements.namedItem(name) as HTMLSelectElement | HTMLTextAreaElement).value
      const input = { language: value('language'), model: value('model'), effort: value('effort'), template: tpl.value }
      save.disabled = true
      error.hidden = true
      try {
        const res = await deps.request<SettingsSetResult>('settings.set', input)
        if (!res.ok) {
          showError(res.error)
          return
        }
        dlg.close('ok')
        deps.toast('Instrucciones de commit guardadas.', 'ok')
      } catch (err: any) {
        showError(`El worker no respondió (${err?.code ?? 'error'}): ${err?.message ?? err}`)
      } finally {
        save.disabled = false
      }
    })
    // Ctrl+Enter saves from the template (Enter adds a line there).
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        form.requestSubmit()
      }
    })

    showModal(dlg)
    tpl.focus()
    tpl.setSelectionRange(0, 0)
    tpl.scrollTop = 0
  }

  return { open }
}
