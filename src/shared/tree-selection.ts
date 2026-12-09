// Which tree rows are selected, PyCharm style: click, Ctrl+click, Shift+click
// and the arrow keys. Pure: the panel keeps a TreeSelection and renders it.
// Keys are always kept in visible-row order.
import type { Row } from './tree.ts'

export type TreeSelection = {
  /** Selected row keys, in tree order. */
  keys: string[]
  /** Where a Shift range starts. */
  anchor: string | null
  /** The current row: what arrows move from and Space toggles. */
  lead: string | null
}

export type Mods = { ctrl: boolean; shift: boolean }

export const emptySelection = (): TreeSelection => ({ keys: [], anchor: null, lead: null })

const single = (key: string): TreeSelection => ({ keys: [key], anchor: key, lead: key })

function range(rows: Row[], from: string, to: string): string[] | null {
  const a = rows.findIndex((r) => r.key === from)
  const b = rows.findIndex((r) => r.key === to)
  if (a < 0 || b < 0) return null
  return rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.key)
}

const inTreeOrder = (rows: Row[], keys: ReadonlySet<string>) => rows.filter((r) => keys.has(r.key)).map((r) => r.key)

/** A click on the row `key` with the given modifiers. */
export function clickSelect(sel: TreeSelection, rows: Row[], key: string, mods: Mods): TreeSelection {
  if (mods.ctrl) {
    const keys = new Set(sel.keys)
    if (keys.has(key)) keys.delete(key)
    else keys.add(key)
    return { keys: inTreeOrder(rows, keys), anchor: key, lead: key }
  }
  if (mods.shift && sel.anchor) {
    const keys = range(rows, sel.anchor, key)
    if (keys) return { keys, anchor: sel.anchor, lead: key }
  }
  return single(key)
}

/** Keeps only the keys still among the visible rows (after a refresh or a collapse). */
export function pruneSelection(sel: TreeSelection, rows: Row[]): TreeSelection {
  const visible = new Set(rows.map((r) => r.key))
  const keys = inTreeOrder(rows, new Set(sel.keys.filter((key) => visible.has(key))))
  if (!keys.length) return emptySelection()
  const lead = sel.lead && keys.includes(sel.lead) ? sel.lead : keys[keys.length - 1]
  const anchor = sel.anchor && visible.has(sel.anchor) ? sel.anchor : lead
  return { keys, anchor, lead }
}

export type Arrow = 'up' | 'down' | 'left' | 'right'

export type NavResult = {
  selection: TreeSelection
  /** A group or folder to open or close instead of moving. */
  setOpen?: { key: string; open: boolean }
}

/** An arrow key; with `shift`, ↑/↓ extend the selection from the anchor. */
export function navigate(sel: TreeSelection, rows: Row[], arrow: Arrow, shift: boolean): NavResult {
  if (!rows.length) return { selection: sel }
  const cur = sel.lead ? rows.findIndex((r) => r.key === sel.lead) : -1
  const moveTo = (i: number, extend: boolean): NavResult => {
    const key = rows[Math.max(0, Math.min(rows.length - 1, i))].key
    if (extend && sel.anchor) {
      const keys = range(rows, sel.anchor, key)
      if (keys) return { selection: { keys, anchor: sel.anchor, lead: key } }
    }
    return { selection: single(key) }
  }
  if (cur < 0) return arrow === 'up' || arrow === 'down' ? moveTo(0, false) : { selection: sel }
  const r = rows[cur]
  switch (arrow) {
    case 'down': return moveTo(cur + 1, shift)
    case 'up': return moveTo(cur - 1, shift)
    case 'right':
      if (r.kind === 'file' || !r.count) return { selection: sel }
      if (!r.open) return { selection: sel, setOpen: { key: r.key, open: true } }
      return rows[cur + 1]?.depth > r.depth ? moveTo(cur + 1, false) : { selection: sel }
    case 'left': {
      if (r.kind !== 'file' && r.open && r.count) return { selection: sel, setOpen: { key: r.key, open: false } }
      for (let i = cur - 1; i >= 0; i--) if (rows[i].depth < r.depth) return moveTo(i, false)
      return { selection: sel }
    }
  }
}
