// Unified diff (one file's `git diff` output) → the lines the diff view shows.
// Pure: the worker parses, the panel only renders.

export type DiffLineKind = 'hunk' | 'ctx' | 'add' | 'del' | 'note'

export type DiffLine = {
  kind: DiffLineKind
  /** Line number on the old (HEAD) side; null for added lines, hunks and notes. */
  oldNo: number | null
  /** Line number on the new (working tree) side; null for deleted lines, hunks and notes. */
  newNo: number | null
  /** Line text without the +/-/space prefix and without a trailing CR. */
  text: string
}

export type ParsedDiff = {
  lines: DiffLine[]
  /** git reported "Binary files … differ": there are no lines to show. */
  binary: boolean
  additions: number
  deletions: number
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

export function parseUnifiedDiff(text: string): ParsedDiff {
  const lines: DiffLine[] = []
  let binary = false
  let additions = 0
  let deletions = 0
  let inHunk = false
  let oldNo = 0
  let newNo = 0
  const raw = text.split('\n')
  if (raw[raw.length - 1] === '') raw.pop()
  for (const rawLine of raw) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const hunk = HUNK.exec(line)
    if (hunk) {
      inHunk = true
      oldNo = Number(hunk[1])
      newNo = Number(hunk[2])
      lines.push({ kind: 'hunk', oldNo: null, newNo: null, text: line })
      continue
    }
    if (!inHunk) {
      // File header (diff --git, index, ---/+++, rename from…): the view has its own.
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') binary = true
      continue
    }
    const body = line.slice(1)
    switch (line[0]) {
      case '+': additions++; lines.push({ kind: 'add', oldNo: null, newNo: newNo++, text: body }); break
      case '-': deletions++; lines.push({ kind: 'del', oldNo: oldNo++, newNo: null, text: body }); break
      case ' ': case undefined: lines.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text: body }); break
      case '\\': lines.push({ kind: 'note', oldNo: null, newNo: null, text: line }); break
      default:
        // Another file's header (should not happen for a one-file diff): stop the hunk.
        inHunk = false
        if (line.startsWith('Binary files ')) binary = true
    }
  }
  return { lines, binary, additions, deletions }
}
