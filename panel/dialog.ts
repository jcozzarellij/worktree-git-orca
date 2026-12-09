// Reusable modal dialogs for the isolated frame (alert/confirm/prompt do
// nothing there). One <dialog> at a time, built from DOM nodes (never
// innerHTML with user data). `onSubmit` may run the request and return an
// error message: the dialog then stays open and shows it, so the user can fix
// the input (e.g. a taken changelist name). They look like Orca's dialogs:
// a header with a warning icon on destructive ones and a close ×, buttons on
// the right, a spinner on OK while it works. Styles live in index.html.
import { iconMarkup } from './icons.ts'

export type DialogField =
  | { kind: 'text'; name: string; label: string; value?: string; required?: boolean; placeholder?: string }
  | { kind: 'textarea'; name: string; label: string; value?: string; placeholder?: string }
  | { kind: 'checkbox'; name: string; label: string; checked?: boolean; disabled?: boolean }
  | { kind: 'select'; name: string; label: string; options: { value: string; label: string }[]; value?: string }

export type DialogValues = Record<string, string | boolean>

export type DialogSpec = {
  title: string
  /** Plain text under the title. */
  message?: string
  fields?: DialogField[]
  /** Paths (or any lines) listed in a scrollable box, e.g. the files affected. */
  list?: string[]
  okLabel?: string
  cancelLabel?: string
  /** Red OK button for destructive actions. */
  danger?: boolean
  /**
   * Runs on OK with the field values. Return a message to keep the dialog
   * open showing it; return nothing to close it.
   */
  onSubmit?: (values: DialogValues) => Promise<string | void> | string | void
}

const LIST_MAX = 40

let current: HTMLDialogElement | null = null

export function isDialogOpen(): boolean {
  return current !== null
}

/**
 * Shows a modal <dialog> built elsewhere (e.g. the ⚙ settings view) and counts
 * it as the open dialog, so panel shortcuts stay off while it is up. It is
 * removed from the page when it closes.
 */
export function showModal(dlg: HTMLDialogElement): void {
  current?.close('cancel')
  dlg.addEventListener('close', () => {
    dlg.remove()
    if (current === dlg) current = null
  })
  document.body.append(dlg)
  current = dlg
  dlg.showModal()
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

function fieldEl(f: DialogField): HTMLElement {
  if (f.kind === 'checkbox') {
    const label = el('label', 'chk')
    const input = el('input')
    input.type = 'checkbox'
    input.name = f.name
    input.checked = !!f.checked
    input.disabled = !!f.disabled
    label.append(input, document.createTextNode(' ' + f.label))
    return label
  }
  const label = el('label', 'fld')
  label.append(el('span', undefined, f.label))
  if (f.kind === 'select') {
    const select = el('select', 'txt')
    select.name = f.name
    for (const o of f.options) {
      const opt = el('option', undefined, o.label)
      opt.value = o.value
      select.append(opt)
    }
    if (f.value !== undefined) select.value = f.value
    label.append(select)
  } else {
    const input = f.kind === 'textarea' ? el('textarea', 'txt') : el('input', 'txt')
    input.name = f.name
    input.value = f.value ?? ''
    if (f.placeholder) input.placeholder = f.placeholder
    if (input instanceof HTMLInputElement) {
      input.type = 'text'
      input.autocomplete = 'off'
      input.spellcheck = false
      input.required = f.kind === 'text' && !!f.required
    }
    label.append(input)
  }
  return label
}

function valuesOf(form: HTMLFormElement, fields: DialogField[]): DialogValues {
  const out: DialogValues = {}
  for (const f of fields) {
    const input = form.elements.namedItem(f.name) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null
    if (!input) continue
    out[f.name] = f.kind === 'checkbox' ? (input as HTMLInputElement).checked : input.value
  }
  return out
}

/**
 * Shows a modal dialog. Resolves with the values when accepted (after
 * onSubmit succeeded) or null when cancelled (Esc, Cancel).
 */
export function openDialog(spec: DialogSpec): Promise<DialogValues | null> {
  current?.close('cancel')
  const fields = spec.fields ?? []
  const dlg = el('dialog', 'dlg' + (spec.danger ? ' danger' : ''))
  const form = el('form')
  form.method = 'dialog'
  const head = el('div', 'dlg-h')
  if (spec.danger) {
    const ico = el('span', 'dlg-ico')
    ico.innerHTML = iconMarkup('triangle-alert', 16) // static markup
    head.append(ico)
  }
  head.append(el('h3', undefined, spec.title))
  const x = el('button', 'dlg-x')
  x.type = 'button'
  x.setAttribute('aria-label', 'Cerrar')
  x.innerHTML = iconMarkup('x', 14) // static markup
  head.append(x)
  form.append(head)
  const body = el('div', 'body')
  if (spec.message) body.append(el('p', 'msg', spec.message))
  for (const f of fields) body.append(fieldEl(f))
  if (spec.list?.length) {
    const ul = el('ul', 'paths')
    for (const line of spec.list.slice(0, LIST_MAX)) ul.append(el('li', undefined, line))
    if (spec.list.length > LIST_MAX) ul.append(el('li', 'more', `… y ${spec.list.length - LIST_MAX} más`))
    body.append(ul)
  }
  const error = el('div', 'err')
  error.hidden = true
  body.append(error)
  form.append(body)

  const foot = el('div', 'foot')
  const cancel = el('button', 'btn ghost', spec.cancelLabel ?? 'Cancelar')
  cancel.type = 'button'
  const ok = el('button', 'btn ' + (spec.danger ? 'danger' : 'primary'), spec.okLabel ?? 'Aceptar')
  ok.type = 'submit'
  foot.append(cancel, ok)
  form.append(foot)
  dlg.append(form)
  document.body.append(dlg)

  return new Promise((resolve) => {
    let result: DialogValues | null = null
    let busy = false
    cancel.addEventListener('click', () => dlg.close('cancel'))
    x.addEventListener('click', () => dlg.close('cancel'))
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      if (busy) return
      const values = valuesOf(form, fields)
      busy = true
      ok.disabled = true
      ok.classList.add('busy')
      try {
        const problem = await spec.onSubmit?.(values)
        if (problem) {
          error.textContent = problem
          error.hidden = false
          const first = form.querySelector<HTMLElement>('input.txt, textarea, select')
          first?.focus()
          if (first instanceof HTMLInputElement) first.select()
          return
        }
        result = values
        dlg.close('ok')
      } catch (err) {
        error.textContent = typeof err === 'object' && err !== null && 'message' in err ? String(err.message) : String(err)
        error.hidden = false
      } finally {
        busy = false
        ok.disabled = false
        ok.classList.remove('busy')
      }
    })
    // Ctrl+Enter accepts from a textarea (Enter adds a line there).
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit() }
    })
    dlg.addEventListener('close', () => {
      dlg.remove()
      if (current === dlg) current = null
      resolve(result)
    })
    current = dlg
    dlg.showModal()
    // A destructive question starts on Cancel so Enter does not confirm it by accident.
    const first = form.querySelector<HTMLElement>('input.txt, textarea, select') ?? (spec.danger ? cancel : ok)
    first.focus()
    if (first instanceof HTMLInputElement) first.select()
  })
}

/** Yes/no question; resolves true when accepted. */
export async function confirmDialog(spec: Omit<DialogSpec, 'fields'>): Promise<boolean> {
  return (await openDialog(spec)) !== null
}
