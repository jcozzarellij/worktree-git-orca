// Loads and saves the changelist state of a worktree: `<git-dir>/orca-changelists.json`
// (ADR-0002). The model and its rules live in shared/changelists.ts; this file
// only does the disk part. Later handlers (move, check, CRUD) use
// `updateChangelistState` with a pure transform.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './git.ts'
import { initialState, normalizeState, type ChangelistState } from './shared/changelists.ts'

export const STATE_FILE = 'orca-changelists.json'

/** Absolute git-dir of the worktree containing `cwd` (each linked worktree has its own). */
export async function gitDirOf(cwd: string, signal?: AbortSignal): Promise<string> {
  return (await git(cwd, ['rev-parse', '--absolute-git-dir'], signal)).trim()
}

export function statePath(gitDir: string): string {
  return join(gitDir, STATE_FILE)
}

/**
 * Reads the state, or the initial one when the file is missing. A file that
 * is not a changelist state is renamed to `.bak` so nothing is lost silently.
 */
export function loadState(gitDir: string): ChangelistState {
  const file = statePath(gitDir)
  if (!existsSync(file)) return initialState()
  const text = readFileSync(file, 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = undefined
  }
  const state = normalizeState(parsed)
  if (state) return state
  renameSync(file, file + '.bak')
  return initialState()
}

/** Writes the state atomically (temp file + rename). */
export function saveState(gitDir: string, state: ChangelistState): void {
  const file = statePath(gitDir)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n')
  renameSync(tmp, file)
}

/** Loads, transforms and saves the state when it changed (or did not exist yet). */
export function updateChangelistState(
  gitDir: string,
  transform: (state: ChangelistState) => ChangelistState
): ChangelistState {
  const before = loadState(gitDir)
  // After loading: a corrupt file was just moved aside and must be recreated.
  const existed = existsSync(statePath(gitDir))
  const after = transform(before)
  if (!existed || JSON.stringify(before) !== JSON.stringify(after)) saveState(gitDir, after)
  return after
}
