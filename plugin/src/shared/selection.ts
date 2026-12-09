// Commit selection (ADR-0001): which changed files go into the next commit.
// Pure: the worker applies these to the changelist state, the panel uses them
// to draw tri-state checkboxes and the counter.

export type CheckState = 'on' | 'off' | 'mixed'

/** Checkbox of a row that holds `paths`: on when all are checked, off when none (or empty), mixed otherwise. */
export function checkState(paths: readonly string[], checked: ReadonlySet<string>): CheckState {
  let n = 0
  for (const p of paths) if (checked.has(p)) n++
  return n === 0 ? 'off' : n === paths.length ? 'on' : 'mixed'
}

/** New value for every file under a row whose checkbox was clicked (PyCharm: mixed becomes checked). */
export function toggledValue(state: CheckState): boolean {
  return state !== 'on'
}

/** Checks or unchecks `paths` in the commit selection. Returns a new state. */
export function setChecked<S extends { checked: string[] }>(state: S, paths: readonly string[], value: boolean): S {
  const checked = new Set(state.checked)
  for (const p of paths) {
    if (value) checked.add(p)
    else checked.delete(p)
  }
  return { ...state, checked: [...checked].sort() }
}

/** "N de M archivos marcados para commit": only changed files count. */
export function checkedCount(files: readonly { path: string }[], checked: readonly string[]): { checked: number; total: number } {
  const set = new Set(checked)
  return { checked: files.filter((f) => set.has(f.path)).length, total: files.length }
}
