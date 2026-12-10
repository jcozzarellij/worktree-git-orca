// Custom editor for .commitdiff files: draws one file's diff in a commit like
// the inline diff of Orca's file editor (Monaco): the editor's own font, plain
// text on tinted rows, both line numbers, a band between hunks. The worker
// writes the file (openCommitDiff in src/pending.ts) and opens it; this editor
// only reads it and never edits it. Built from DOM nodes, never innerHTML
// with file content.
import { readDiffDocument } from '../src/shared/diff-document.ts'
import { patchLines } from '../src/shared/patch.ts'
import { relativeDate } from '../src/shared/when.ts'

const hd = document.getElementById('hd') as HTMLDivElement
const body = document.getElementById('body') as HTMLDivElement

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

type Typography = { cssFontFamily: string; fontSize: number; fontWeight: string; lineHeight: number; fontLigatures: boolean }

/** Uses the font of Orca's file editor; Monaco reads lineHeight 0 as automatic and below 8 as a multiple. */
function applyTypography(t: Typography): void {
  const root = document.documentElement.style
  const lh = t.lineHeight <= 0 ? Math.round(t.fontSize * 1.35) : t.lineHeight < 8 ? Math.round(t.fontSize * t.lineHeight) : t.lineHeight
  root.setProperty('--font-family', t.cssFontFamily)
  root.setProperty('--font-size', `${t.fontSize}px`)
  root.setProperty('--line-height', `${lh}px`)
  root.setProperty('--font-weight', t.fontWeight)
  root.setProperty('--ligatures', t.fontLigatures ? 'normal' : 'none')
}

function render(text: string): void {
  hd.replaceChildren()
  body.replaceChildren()
  const doc = readDiffDocument(text)
  if ('error' in doc) {
    body.append(el('div', 'note err', doc.error))
    return
  }
  const when = relativeDate(doc.date)
  hd.append(el('span', 'hash', doc.short), el('span', 'subj', doc.subject), el('span', 'meta', when ? `${doc.author} · ${when}` : doc.author))
  hd.title = `${doc.hash}\n${doc.subject}\n${doc.author} · ${new Date(doc.date).toLocaleString()}\n${doc.origPath ? `${doc.origPath} → ` : ''}${doc.path}`

  if (doc.binary) { body.append(el('div', 'note', 'Archivo binario: no hay diff de texto.')); return }
  const lines = patchLines(doc.patch)
  if (!lines.length) { body.append(el('div', 'note', 'Sin diferencias de contenido (solo cambió el modo o el nombre).')); return }
  const table = el('div', 't-diff')
  for (const line of lines) {
    const row = el('div', `dl ${line.kind}`)
    // A hunk header becomes Monaco's band for hidden lines, with the function git names after @@.
    const content = line.kind === 'hunk' ? `⋯ ${line.text.replace(/^@@[^@]*@@\s?/, '')}`.trimEnd() : line.text
    row.append(
      el('span', 'ln', line.oldNo === null ? '' : String(line.oldNo)),
      el('span', 'ln', line.newNo === null ? '' : String(line.newNo)),
      el('span', 'mk', line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''),
      el('span', 'tx', content)
    )
    table.append(row)
  }
  body.append(table)
}

if (orca.host.has('editor.readTypography')) {
  orca.host.call('editor.readTypography').then(applyTypography, () => undefined)
  orca.on('editor.typography.changed', applyTypography)
}

const docApi = orca.document
if (!docApi) {
  body.replaceChildren(el('div', 'note err', 'Este visor solo funciona como editor de Orca.'))
} else {
  // Replays the current document, then each one Orca sends when the file is rewritten.
  docApi.onDidChange((d) => render(d.content.kind === 'text' ? d.content.text : new TextDecoder().decode(d.content.bytes)))
}
