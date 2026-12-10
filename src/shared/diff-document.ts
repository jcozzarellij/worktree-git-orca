// Reads a .commitdiff file (written by openCommitDiff in src/pending.ts) back
// into the document the custom editor draws. Pure: no DOM, no I/O.
import type { CommitDiffDocument } from './protocol.ts'

const INVALID = { error: 'El archivo no es un diff de commit válido.' }

const STRINGS = ['hash', 'short', 'subject', 'author', 'date', 'path', 'patch'] as const

export function readDiffDocument(text: string): CommitDiffDocument | { error: string } {
  let raw: any
  try {
    raw = JSON.parse(text)
  } catch {
    return INVALID
  }
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || typeof raw.binary !== 'boolean') return INVALID
  if (STRINGS.some((k) => typeof raw[k] !== 'string')) return INVALID
  if (raw.origPath !== undefined && typeof raw.origPath !== 'string') return INVALID
  const doc: CommitDiffDocument = {
    version: 1, hash: raw.hash, short: raw.short, subject: raw.subject, author: raw.author, date: raw.date,
    path: raw.path, patch: raw.patch, binary: raw.binary
  }
  if (typeof raw.origPath === 'string') doc.origPath = raw.origPath
  return doc
}
