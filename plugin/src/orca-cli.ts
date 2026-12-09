// The orca CLI, for what no host method offers: showing this plugin's panel
// (toggle.ts) and opening Orca's own diff tab (diff.ts). On Windows it is
// `resources\bin\orca.cmd`, which Node cannot start directly, so it runs
// through the claude executor's cmd.exe fallback. Handlers use `orcaCli()`;
// tests swap it with setOrcaCliRunner and never start Orca.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { processExecutor } from './claude.ts'
import type { ProcessResult } from './git.ts'

export type Runner = (file: string, args: string[], options: { signal?: AbortSignal }) => Promise<ProcessResult>

/**
 * Where the orca CLI may live on Windows, where it ships as `orca.cmd` in the
 * app's `resources\\bin` folder, which need not be on the worker's PATH.
 */
export function orcaCliCandidates(
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath
): string[] {
  if (platform !== 'win32') return ['orca']
  const paths: string[] = []
  if (env.LOCALAPPDATA) paths.push(join(env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'bin', 'orca.cmd'))
  paths.push(join(dirname(execPath), 'resources', 'bin', 'orca.cmd'))
  return [...paths, 'orca']
}

/** The first candidate that exists on disk, or the bare `orca` name for PATH lookup. */
export function pickOrcaCli(candidates: string[], exists: (p: string) => boolean = existsSync): string {
  return candidates.find((c) => c !== 'orca' && exists(c)) ?? 'orca'
}

/**
 * Runs the orca CLI. execFile cannot start `orca.cmd` (ENOENT/EINVAL), so this
 * reuses the claude executor, which falls back to cmd.exe on Windows.
 */
export function orcaCliRunner(cli: string = pickOrcaCli(orcaCliCandidates())): Runner {
  const exec = processExecutor(cli)
  return (_file, args, { signal }) =>
    exec({ args, input: '', cwd: process.cwd(), signal: signal ?? new AbortController().signal })
}

let current: Runner | null = null

/** The runner handlers use: the test's when one is set, else the real CLI (looked up once). */
export function orcaCli(): Runner {
  return (current ??= orcaCliRunner())
}

/** Replaces the runner; returns a function that puts the previous one back. */
export function setOrcaCliRunner(run: Runner): () => void {
  const previous = current
  current = run
  return () => {
    current = previous
  }
}
