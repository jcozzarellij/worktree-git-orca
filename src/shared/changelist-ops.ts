// Changelist operations (create, edit, activate, delete, move) as pure
// transforms over ChangelistState. They enforce the invariants: exactly one
// active changelist, unique names ignoring case, the active one cannot be
// deleted, deleting moves its files to the active one, unversioned files have
// no changelist. A broken rule throws ChangelistError with a readable message
// (the handlers turn it into a notice).
import type { Changelist, ChangelistState } from './changelists.ts'

export class ChangelistError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChangelistError'
  }
}

export type ChangelistFields = { name: string; description?: string }

const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

function clone(state: ChangelistState): ChangelistState {
  return {
    version: 1,
    activeId: state.activeId,
    changelists: state.changelists.map((c) => ({ ...c })),
    assignments: { ...state.assignments },
    checked: [...state.checked]
  }
}

/** Trimmed name, or a ChangelistError when empty or taken by another changelist. */
function validName(state: ChangelistState, name: unknown, exceptId?: string): string {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!trimmed) throw new ChangelistError('La changelist necesita un nombre.')
  if (state.changelists.some((c) => c.id !== exceptId && sameName(c.name, trimmed))) {
    throw new ChangelistError(`Ya existe una changelist llamada «${trimmed}».`)
  }
  return trimmed
}

function newId(state: ChangelistState): string {
  const ids = new Set(state.changelists.map((c) => c.id))
  let n = state.changelists.length
  while (ids.has(`cl-${n}`)) n++
  return `cl-${n}`
}

/**
 * Adds a changelist. `active` makes it the active one; `paths` are moved into
 * it in the same step (Move to Another Changelist → New Changelist…).
 */
export function createChangelist(
  state: ChangelistState,
  fields: ChangelistFields & { active?: boolean; paths?: string[] }
): { state: ChangelistState; id: string } {
  const name = validName(state, fields.name)
  let next = clone(state)
  const id = newId(state)
  next.changelists.push({ id, name, description: (fields.description ?? '').trim() })
  if (fields.active) next.activeId = id
  if (fields.paths?.length) next = moveFiles(next, fields.paths, id)
  return { state: next, id }
}

function existing(state: ChangelistState, id: unknown): Changelist {
  const found = state.changelists.find((c) => c.id === id)
  if (!found) throw new ChangelistError('Esa changelist ya no existe. Pulsa Refresh.')
  return found
}

/**
 * Renames a changelist and/or changes its description; `active: true` also
 * makes it the active one. `active: false` is ignored: there is always one.
 */
export function updateChangelist(
  state: ChangelistState,
  change: { id: string; name?: string; description?: string; active?: boolean }
): ChangelistState {
  existing(state, change.id)
  const name = change.name === undefined ? undefined : validName(state, change.name, change.id)
  const next = clone(state)
  const target = next.changelists.find((c) => c.id === change.id)!
  if (name !== undefined) target.name = name
  if (change.description !== undefined) target.description = change.description.trim()
  if (change.active === true) next.activeId = target.id
  return next
}

/** Removes a changelist that is not the active one; its files go to the active one. */
export function deleteChangelist(state: ChangelistState, id: string): ChangelistState {
  const target = existing(state, id)
  if (id === state.activeId) {
    throw new ChangelistError(`«${target.name}» es la changelist activa y no se puede eliminar.`)
  }
  const next = clone(state)
  next.changelists = next.changelists.filter((c) => c.id !== id)
  for (const [path, owner] of Object.entries(next.assignments)) {
    if (owner === id) next.assignments[path] = next.activeId
  }
  return next
}

/**
 * Moves whole files to changelist `to`. Only files that have a changelist can
 * move: unversioned files (no assignment) are refused until added to git.
 */
export function moveFiles(state: ChangelistState, paths: string[], to: string): ChangelistState {
  existing(state, to)
  const loose = paths.filter((p) => state.assignments[p] === undefined)
  if (loose.length) {
    throw new ChangelistError(
      `Los archivos sin versionar no se pueden mover a una changelist; añádelos antes a git: ${loose.join(', ')}`
    )
  }
  const next = clone(state)
  for (const p of paths) next.assignments[p] = to
  return next
}

/** Makes `id` the changelist that receives new changes. Files already assigned stay put. */
export function setActiveChangelist(state: ChangelistState, id: string): ChangelistState {
  existing(state, id)
  const next = clone(state)
  next.activeId = id
  return next
}
