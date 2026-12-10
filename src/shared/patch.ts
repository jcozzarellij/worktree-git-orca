// The lines of a unified diff (from @@ on) as the commit diff viewer draws
// them: kind and line numbers on each side. Pure: no DOM.

export type PatchLine = {
  kind: 'hunk' | 'ctx' | 'add' | 'del' | 'note'
  /** The line without its leading marker (' ', '+', '-', '\'). */
  text: string
  oldNo: number | null
  newNo: number | null
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

export function patchLines(patch: string): PatchLine[] {
  const out: PatchLine[] = []
  let oldNo = 0
  let newNo = 0
  const lines = patch.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const hunk = HUNK.exec(line)
    if (hunk) {
      oldNo = Number(hunk[1])
      newNo = Number(hunk[2])
      out.push({ kind: 'hunk', text: line, oldNo: null, newNo: null })
      continue
    }
    const marker = line[0]
    const text = line.slice(1)
    if (marker === '+') out.push({ kind: 'add', text, oldNo: null, newNo: newNo++ })
    else if (marker === '-') out.push({ kind: 'del', text, oldNo: oldNo++, newNo: null })
    else if (marker === '\\') out.push({ kind: 'note', text: text.trim(), oldNo: null, newNo: null })
    else out.push({ kind: 'ctx', text, oldNo: oldNo++, newNo: newNo++ })
  }
  return out
}
