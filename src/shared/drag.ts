// Dragging files and folders between changelists, PyCharm style. Pure: the
// panel wires these to dragstart/dragover/drop and sends moveFiles.
// Unversioned files never move (they have no changelist until Add to VCS).
import { selectionOf } from './context-menu.ts'
import { UNVERSIONED, groupKey, type Row, type TreeInput } from './tree.ts'
import type { TreeSelection } from './tree-selection.ts'

const rowBy = (rows: Row[], key: string | undefined) => (key ? rows.find((r) => r.key === key) : undefined)

/** Folders and files of changelists are draggable; changelist rows and Unversioned Files are not. */
export function canDrag(r: Row): boolean {
  return r.kind !== 'group' && r.groupId !== UNVERSIONED
}

export type DragStart = { selection: TreeSelection; paths: string[] }

/**
 * Starting to drag the row `key`: a row outside the selection becomes the
 * selection; the dragged files are the tracked ones under the selection.
 * Null when there is nothing that could move.
 */
export function dragStart(sel: TreeSelection, rows: Row[], key: string, input: TreeInput): DragStart | null {
  const r = rowBy(rows, key)
  if (!r || !canDrag(r)) return null
  const selection = sel.keys.includes(key) ? sel : { keys: [key], anchor: key, lead: key }
  const paths = selectionOf(rows, selection.keys, input).tracked.map((f) => f.path)
  return paths.length ? { selection, paths } : null
}

export type DropTarget = {
  changelistId: string
  /** Key of the changelist row to highlight while hovering. */
  highlight: string
  /** The dragged paths that are not already in that changelist. */
  paths: string[]
}

/** Where `paths` would land when dropped over the row `overKey`, or null if they cannot. */
export function dropTarget(rows: Row[], overKey: string | undefined, paths: string[], input: TreeInput): DropTarget | null {
  const r = rowBy(rows, overKey)
  if (!r || r.groupId === UNVERSIONED) return null
  const changelistId = r.groupId
  const owner = new Map(input.files.map((f) => [f.path, f.changelistId]))
  const moving = paths.filter((p) => owner.has(p) && owner.get(p) !== null && owner.get(p) !== changelistId)
  return moving.length ? { changelistId, highlight: groupKey(changelistId), paths: moving } : null
}
