// Commit message drafts, one per workspace (pure, tested): the text in the
// message box and the Amend state. Switching workspace swaps the box to that
// workspace's draft; an AI message lands in the draft of the workspace that
// asked for it, shown or not. The panel keeps them in localStorage, since Orca
// closes the page while the panel is hidden.
import type { AmendDraft } from './amend.ts'

export type Draft = { message: string; amend: boolean; amendDraft: AmendDraft | null }

/** Drafts by workspace id. */
export type Drafts = Record<string, Draft>

export const EMPTY_DRAFT: Draft = { message: '', amend: false, amendDraft: null }

export function draftOf(drafts: Drafts, key: string): Draft {
  return drafts[key] ?? EMPTY_DRAFT
}

/** `drafts` with `key`'s draft changed; a draft left empty is dropped. */
export function withDraft(drafts: Drafts, key: string, patch: Partial<Draft>): Drafts {
  const next = { ...draftOf(drafts, key), ...patch }
  const { [key]: _old, ...rest } = drafts
  return next.message === '' && !next.amend ? rest : { ...rest, [key]: next }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function parseAmendDraft(v: unknown): AmendDraft | null {
  return isObject(v) && typeof v.before === 'string' && typeof v.prefilled === 'string'
    ? { before: v.before, prefilled: v.prefilled }
    : null
}

/** Drafts as read from storage; anything malformed is dropped. */
export function parseDrafts(raw: unknown): Drafts {
  const out: Drafts = {}
  if (!isObject(raw)) return out
  for (const [key, d] of Object.entries(raw)) {
    if (!isObject(d) || typeof d.message !== 'string') continue
    out[key] = { message: d.message, amend: d.amend === true, amendDraft: parseAmendDraft(d.amendDraft) }
  }
  return out
}
