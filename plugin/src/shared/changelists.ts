// Changelist model (ADR-0002). Pure: the worker loads/saves it from the git-dir,
// the panel only reads it from the status snapshot. Later tickets add the
// operations (create, rename, move, check) as pure functions over this state.
import type { FileChange } from './protocol.ts'

export type Changelist = { id: string; name: string; description: string }

export type ChangelistState = {
  version: 1
  activeId: string
  changelists: Changelist[]
  /** Repo-relative path of a changed versioned file -> changelist id. */
  assignments: Record<string, string>
  /** Commit selection: repo-relative paths (versioned or unversioned). */
  checked: string[]
}

/** The active changelist a new workspace starts with (GLOSSARY: active changelist). */
export const INITIAL_ACTIVE_CHANGELIST: Changelist = { id: 'changes', name: 'Changes', description: '' }

export function initialState(): ChangelistState {
  return {
    version: 1,
    activeId: INITIAL_ACTIVE_CHANGELIST.id,
    changelists: [{ ...INITIAL_ACTIVE_CHANGELIST }],
    assignments: {},
    checked: []
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Turns whatever was read from disk into a valid state, keeping what can be
 * kept. Returns null when it is not a changelist state at all.
 */
export function normalizeState(raw: unknown): ChangelistState | null {
  if (!isObject(raw) || raw.version !== 1 || !Array.isArray(raw.changelists)) return null
  const changelists: Changelist[] = []
  const seen = new Set<string>()
  for (const c of raw.changelists) {
    if (!isObject(c) || typeof c.id !== 'string' || !c.id || seen.has(c.id) || typeof c.name !== 'string') continue
    seen.add(c.id)
    changelists.push({ id: c.id, name: c.name, description: typeof c.description === 'string' ? c.description : '' })
  }
  if (!changelists.length) changelists.push({ ...INITIAL_ACTIVE_CHANGELIST })
  const activeId = typeof raw.activeId === 'string' && seen.has(raw.activeId) ? raw.activeId : changelists[0].id
  const assignments: Record<string, string> = {}
  if (isObject(raw.assignments)) {
    for (const [path, id] of Object.entries(raw.assignments)) if (typeof id === 'string') assignments[path] = id
  }
  const checked = Array.isArray(raw.checked) ? raw.checked.filter((p): p is string => typeof p === 'string') : []
  return { version: 1, activeId, changelists, assignments, checked: [...new Set(checked)] }
}

/**
 * Brings the state in line with the current changes:
 * - a changed versioned file without a changelist goes to the active one, checked;
 * - a rename inherits the changelist and check of its old path;
 * - assignments to unknown changelists move to the active one;
 * - paths that are no longer changed lose their assignment and their check;
 * - unversioned files never have an assignment; empty changelists are kept.
 * Returns a new state; the input is not modified.
 */
export function reconcile(state: ChangelistState, files: FileChange[]): ChangelistState {
  const known = new Set(state.changelists.map((c) => c.id))
  const wasChecked = new Set(state.checked)
  const present = new Set(files.map((f) => f.path))
  const assignments: Record<string, string> = {}
  const checked = new Set(state.checked.filter((p) => present.has(p)))

  for (const f of files) {
    if (f.status === '?') continue
    let id = state.assignments[f.path]
    if (id === undefined && f.origPath !== undefined && state.assignments[f.origPath] !== undefined) {
      id = state.assignments[f.origPath]
      if (wasChecked.has(f.origPath)) checked.add(f.path)
    } else if (id === undefined) {
      checked.add(f.path)
    }
    assignments[f.path] = id !== undefined && known.has(id) ? id : state.activeId
  }

  return {
    version: 1,
    activeId: state.activeId,
    changelists: state.changelists.map((c) => ({ ...c })),
    assignments: sortKeys(assignments),
    checked: [...checked].sort()
  }
}

function sortKeys(record: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of Object.keys(record).sort()) out[k] = record[k]
  return out
}
