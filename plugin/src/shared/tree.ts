// Rows of the changes tree, PyCharm style: one group per changelist plus the
// fixed Unversioned Files group, then folders (single-child chains compacted)
// or a flat list. Pure: the panel renders these rows as they come.
import { splitPath } from './paths.ts'
import type { Changelist, FileEntry } from './protocol.ts'

/** Group id of the Unversioned Files section (changelist ids never start with "~"). */
export const UNVERSIONED = '~unversioned'

export type TreeInput = { files: FileEntry[]; changelists: Changelist[]; activeId: string }

export type TreeView = {
  /** Folder tree (true) or flat list with the folder as a hint (false). */
  groupByDir: boolean
  /** Keys of collapsed groups and folders. */
  collapsed: ReadonlySet<string>
}

type Base = { key: string; depth: number; groupId: string; name: string }

export type GroupRow = Base & {
  kind: 'group'
  count: number
  open: boolean
  /** Files under this row, for tri-state checkboxes and actions. */
  paths: string[]
  changelist: Changelist | null
  active: boolean
  unversioned: boolean
}

export type DirRow = Base & { kind: 'dir'; count: number; open: boolean; paths: string[]; dirPath: string }

export type FileRow = Base & { kind: 'file'; file: FileEntry; hint: string }

export type Row = GroupRow | DirRow | FileRow

export const groupKey = (groupId: string) => `g:${groupId}`
const dirKey = (groupId: string, dirPath: string) => `d:${groupId}:${dirPath}`
const fileKey = (groupId: string, path: string) => `f:${groupId}:${path}`

/** Collapsed keys of a fresh panel: only Unversioned Files starts collapsed. */
export function defaultCollapsed(): Set<string> {
  return new Set([groupKey(UNVERSIONED)])
}

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true })
const byName = (a: string, b: string) => collator.compare(a, b)

type Dir = { name: string; dirs: Map<string, Dir>; files: FileEntry[] }

function buildDirTree(files: FileEntry[]): Dir {
  const root: Dir = { name: '', dirs: new Map(), files: [] }
  for (const f of files) {
    const parts = f.path.split('/')
    let node = root
    for (const part of parts.slice(0, -1)) {
      let next = node.dirs.get(part)
      if (!next) node.dirs.set(part, (next = { name: part, dirs: new Map(), files: [] }))
      node = next
    }
    node.files.push(f)
  }
  return root
}

function pathsUnder(dir: Dir): string[] {
  const out = dir.files.map((f) => f.path)
  for (const d of dir.dirs.values()) out.push(...pathsUnder(d))
  return out
}

function fileRow(groupId: string, f: FileEntry, depth: number, flat: boolean): FileRow {
  const { name, dir } = splitPath(f.path)
  let label = name
  let hint = flat ? dir : ''
  if (f.origPath !== undefined) {
    const orig = splitPath(f.origPath)
    label = `${orig.name} → ${name}`
    if (!flat && orig.dir !== dir) hint = `← ${f.origPath}`
  }
  return { kind: 'file', key: fileKey(groupId, f.path), depth, groupId, name: label, file: f, hint }
}

type Sink = { rows: Row[]; keys: string[] }

function emitDir(groupId: string, node: Dir, prefix: string, depth: number, view: TreeView, out: Sink, visible: boolean): void {
  for (let d of [...node.dirs.values()].sort((a, b) => byName(a.name, b.name))) {
    let name = d.name
    let path = prefix ? `${prefix}/${d.name}` : d.name
    // Compact chains of folders with a single child: .claude/skills/e2e
    while (d.files.length === 0 && d.dirs.size === 1) {
      const child: Dir = d.dirs.values().next().value!
      name += '/' + child.name
      path += '/' + child.name
      d = child
    }
    const key = dirKey(groupId, path)
    const paths = pathsUnder(d).sort()
    const open = !view.collapsed.has(key)
    out.keys.push(key)
    if (visible) out.rows.push({ kind: 'dir', key, depth, groupId, name, count: paths.length, open, paths, dirPath: path })
    emitDir(groupId, d, path, depth + 1, view, out, visible && open)
  }
  if (!visible) return
  for (const f of [...node.files].sort((a, b) => byName(splitPath(a.path).name, splitPath(b.path).name))) {
    out.rows.push(fileRow(groupId, f, depth, false))
  }
}

function walk(input: TreeInput, view: TreeView): Sink {
  const out: Sink = { rows: [], keys: [] }
  const groups: { id: string; changelist: Changelist | null; files: FileEntry[] }[] = input.changelists.map((c) => ({
    id: c.id,
    changelist: c,
    files: input.files.filter((f) => f.status !== '?' && f.changelistId === c.id)
  }))
  const unversioned = input.files.filter((f) => f.status === '?')
  if (unversioned.length) groups.push({ id: UNVERSIONED, changelist: null, files: unversioned })

  for (const g of groups) {
    const key = groupKey(g.id)
    const open = !view.collapsed.has(key)
    out.keys.push(key)
    out.rows.push({
      kind: 'group',
      key,
      depth: 0,
      groupId: g.id,
      name: g.changelist ? g.changelist.name : 'Unversioned Files',
      count: g.files.length,
      open,
      paths: g.files.map((f) => f.path).sort(),
      changelist: g.changelist,
      active: g.changelist !== null && g.changelist.id === input.activeId,
      unversioned: g.changelist === null
    })
    if (view.groupByDir) {
      emitDir(g.id, buildDirTree(g.files), '', 1, view, out, open)
    } else if (open) {
      const sorted = [...g.files].sort((a, b) => byName(splitPath(a.path).name, splitPath(b.path).name) || byName(a.path, b.path))
      for (const f of sorted) out.rows.push(fileRow(g.id, f, 1, true))
    }
  }
  return out
}

/** Visible rows, in order, for the given view state. */
export function buildRows(input: TreeInput, view: TreeView): Row[] {
  return walk(input, view).rows
}

/** Every group and folder key (visible or not): what "Collapse all" collapses. */
export function containerKeys(input: TreeInput, view: Pick<TreeView, 'groupByDir'>): string[] {
  return walk(input, { groupByDir: view.groupByDir, collapsed: new Set() }).keys
}
