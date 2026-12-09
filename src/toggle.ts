// Replaces Orca's `sidebar.sourceControl.toggle`: its shortcut, palette entry
// and menu show this plugin's Changes panel, or hide the right sidebar when the
// panel is already shown. If this throws or takes over 2 s, Orca runs its own
// action instead, so failures throw rather than return a message.
//
// No host method shows a plugin panel, so the worker asks the `orca` CLI
// (`orca plugin open <key> --panel changes`). The plugin key differs between a
// dev folder (`local.changes-panel`) and an installed copy (`<publisher>.changes-panel`),
// so it is looked up once with `orca plugin list --json`.
//
// Whether the panel is shown: the panel keeps a `panel.presence` request open
// while its page is visible. Orca closes the page when the panel is hidden
// (whenHidden: "close"), which aborts the request. The page does not rely on
// that alone: when it notices it is hidden (visibilitychange, pagehide) it
// sends `panel.presence { visible: false }`, which ends every held request at
// once. Holds are short, so a page that vanished without either signal stops
// counting soon.
import type { OrcaWorkerApi } from 'orca/worker'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type ProcessResult } from './git.ts'
import { processExecutor } from './claude.ts'

export type Runner = (file: string, args: string[], options: { signal?: AbortSignal }) => Promise<ProcessResult>

export const TOGGLE_COMMAND = 'changes-panel.toggle'
export const PRESENCE_REQUEST = 'panel.presence'
const PLUGIN_ID = 'changes-panel'
const PANEL_ID = 'changes'
/** How long one presence request is held; the panel asks again right after. */
const DEFAULT_HOLD_MS = 5_000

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

type ListedPlugin = { pluginKey?: unknown; status?: unknown; panels?: Array<{ id?: unknown }> }

function summary(res: ProcessResult): string {
  return (res.stderr || res.stdout).trim().split(/\r?\n/)[0] || `exit code ${res.code}`
}

/** Picks this plugin's key from `orca plugin list --json`, preferring the running copy. */
export function pickPluginKey(listJson: string): string | null {
  let plugins: ListedPlugin[] = []
  try {
    plugins = JSON.parse(listJson)?.result?.plugins ?? []
  } catch {
    return null
  }
  const ours = plugins.filter(
    (p) =>
      typeof p.pluginKey === 'string' &&
      p.pluginKey.endsWith(`.${PLUGIN_ID}`) &&
      (p.panels ?? []).some((panel) => panel.id === PANEL_ID)
  )
  const rank = (p: ListedPlugin) => (p.status === 'running' ? 0 : p.status === 'idle' ? 1 : 2)
  ours.sort((a, b) => rank(a) - rank(b))
  return (ours[0]?.pluginKey as string | undefined) ?? null
}

export function registerPanelToggle(
  orca: OrcaWorkerApi,
  options: { run?: Runner; holdMs?: number } = {}
): void {
  const run: Runner = options.run ?? orcaCliRunner()
  const holdMs = options.holdMs ?? DEFAULT_HOLD_MS
  let pluginKey: string | null = null
  /** Ends one held presence request each; empty while the panel is not shown. */
  const held = new Set<() => void>()

  async function resolveKey(signal?: AbortSignal): Promise<string> {
    if (pluginKey) return pluginKey
    const res = await run('orca', ['plugin', 'list', '--json'], { signal })
    if (res.code !== 0) throw new Error(`orca plugin list failed: ${summary(res)}`)
    const key = pickPluginKey(res.stdout)
    if (!key) throw new Error(`orca plugin list does not list the ${PLUGIN_ID} plugin`)
    return (pluginKey = key)
  }

  orca.panels.handle(PRESENCE_REQUEST, async (input, { signal }) => {
    if ((input as { visible?: unknown } | null)?.visible === false) {
      for (const release of [...held]) release()
      return { ok: true }
    }
    await new Promise<void>((resolve) => {
      const release = () => {
        clearTimeout(timer)
        held.delete(release)
        resolve()
      }
      const timer = setTimeout(release, holdMs)
      held.add(release)
      signal.addEventListener('abort', release, { once: true })
    })
    return { ok: true }
  })

  orca.commands.register(TOGGLE_COMMAND, async (_args, { signal }) => {
    try {
      return await toggle(signal)
    } catch (err) {
      // Orca swallows the failure and runs its native action: leave a trace.
      console.warn(`[changes] Source Control toggle failed: ${(err as Error).message}`)
      throw err
    }
  })

  async function toggle(signal: AbortSignal): Promise<string> {
    if (held.size > 0) {
      await orca.host.call('commands.run', { action: 'sidebar.right.toggle' }, { signal })
      return 'Changes panel hidden'
    }
    const key = await resolveKey(signal)
    const res = await run('orca', ['plugin', 'open', key, '--panel', PANEL_ID, '--json'], { signal })
    if (res.code !== 0) {
      pluginKey = null // the key may be stale (plugin reinstalled or switched to dev)
      throw new Error(`orca plugin open failed: ${summary(res)}`)
    }
    return 'Changes panel shown'
  }
}
