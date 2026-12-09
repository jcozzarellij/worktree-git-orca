// `generateMessage` / `cancelGenerate` handlers (ticket #10): the AI commit
// message. The commit instructions get their variables filled from the commit
// selection only (never files of unchecked changelists) and go to
// `claude -p` on stdin; the reply is the message. A variable the template
// does not use is neither computed nor sent.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runClaude } from './claude.ts'
import { git } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { updateReconciled, type Reconciled } from './selection.ts'
import {
  CLAUDE_SETTINGS,
  LANGUAGE_TEXT,
  REPO_INSTRUCTIONS_FILE,
  claudeArgs,
  cleanMessage,
  renderTemplate,
  resolveConfig,
  truncateDiff,
  usedVariables,
  type TemplateVariable
} from './shared/commit-instructions.ts'
import { readSettings } from './settings.ts'
import type { FileChange } from './shared/protocol.ts'
import type {
  CancelGenerateInput,
  CancelGenerateResult,
  GenerateMessageInput,
  GenerateMessageResult
} from './shared/protocol.ts'
import { EMPTY_TREE } from './status.ts'

/** Command-line budget per git call (Windows caps a command line at 32K chars). */
const ARGS_BUDGET = 16_000

/**
 * `git <args> -- <paths>` with literal paths, split in several calls when the
 * list is long. `groups` are kept whole (a rename's two paths go together so
 * git still sees the rename).
 */
async function gitPaths(cwd: string, args: string[], groups: string[][], signal: AbortSignal): Promise<string> {
  const chunks: string[][] = []
  let size = ARGS_BUDGET
  for (const g of groups) {
    const len = g.reduce((n, p) => n + p.length + 3, 0)
    if (size + len > ARGS_BUDGET) chunks.push([]), (size = 0)
    chunks.at(-1)!.push(...g)
    size += len
  }
  let out = ''
  for (const paths of chunks) out += await git(cwd, ['--literal-pathspecs', ...args, '--', ...paths], signal)
  return out
}

/** Running generations by id, so a second request can cancel them. */
const running = new Map<string, AbortController>()
let nextId = 0

function readRepoInstructions(top: string): string | null {
  const file = join(top, REPO_INSTRUCTIONS_FILE)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

const isBinary = (buf: Buffer) => buf.subarray(0, 8000).includes(0)

/** Unified diff of a new, unversioned file: its whole content as added lines. */
function unversionedDiff(top: string, path: string): string {
  const buf = readFileSync(join(top, path))
  const header = `diff --git a/${path} b/${path}\nnew file (sin versionar)\n--- /dev/null\n+++ b/${path}\n`
  if (isBinary(buf)) return `${header}Binary file\n`
  const lines = buf.toString('utf8').split('\n')
  if (lines.at(-1) === '') lines.pop()
  return `${header}@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => '+' + l).join('\n')}\n`
}

function unversionedLines(top: string, path: string): string {
  const buf = readFileSync(join(top, path))
  if (isBinary(buf)) return 'Bin'
  const n = buf.toString('utf8').split('\n').filter((_, i, a) => i < a.length - 1 || a[i] !== '').length
  return `${n} +`
}

function statusLine(f: FileChange): string {
  return f.origPath !== undefined ? `${f.status} ${f.origPath} -> ${f.path}` : `${f.status} ${f.path}`
}

/** Computes only the variables in `used`, from the checked files. */
async function computeVariables(
  used: Set<TemplateVariable>,
  rec: Reconciled,
  top: string,
  hint: string,
  language: keyof typeof LANGUAGE_TEXT,
  signal: AbortSignal
): Promise<Partial<Record<TemplateVariable, string>>> {
  const { status, state } = rec
  const checked = new Set(state.checked)
  const files = status.files.filter((f) => checked.has(f.path))
  const versioned = files.filter((f) => f.status !== '?')
  const unversioned = files.filter((f) => f.status === '?')
  // A rename is diffed whole: both of its paths.
  const groups = versioned.map((f) => (f.origPath !== undefined ? [f.path, f.origPath] : [f.path]))
  const base = status.branch?.oid ? 'HEAD' : EMPTY_TREE
  const values: Partial<Record<TemplateVariable, string>> = {}

  if (used.has('branch')) values.branch = status.branch?.head ?? '(HEAD separado)'
  if (used.has('changelist')) {
    const ids = new Set(versioned.map((f) => state.assignments[f.path] ?? state.activeId))
    const names = state.changelists.filter((c) => ids.has(c.id)).map((c) => c.name)
    if (unversioned.length) names.push('Unversioned Files')
    values.changelist = names.join(', ')
  }
  if (used.has('status')) values.status = files.map(statusLine).join('\n')
  if (used.has('diff')) {
    const diffArgs = ['diff', base, '-M', '--no-ext-diff', '--no-color']
    const versionedDiff = await gitPaths(top, diffArgs, groups, signal)
    const diff = (versionedDiff + unversioned.map((f) => unversionedDiff(top, f.path)).join('')).trimEnd() + '\n'
    // Whole or cut to ~60 KB, always followed by the --stat of every checked file.
    const shown = truncateDiff(diff) ?? diff
    const versionedStat = await gitPaths(top, ['diff', base, '-M', '--no-color', '--stat=200'], groups, signal)
    const unversionedStat = unversioned.map((f) => ` ${f.path} (sin versionar) | ${unversionedLines(top, f.path)}\n`).join('')
    values.diff = `${shown.trimEnd()}\n\nResumen (--stat) de todos los archivos marcados:\n${versionedStat}${unversionedStat}`.trimEnd()
  }
  if (used.has('recent_commits')) {
    values.recent_commits = status.branch?.oid ? (await git(top, ['log', '-10', '--format=%s', 'HEAD'], signal)).trim() : ''
  }
  if (used.has('hint')) values.hint = hint
  if (used.has('language')) values.language = LANGUAGE_TEXT[language]
  return values
}

/**
 * Runs `run` in a new empty temp folder holding the claude settings file, so
 * claude sees no repo (no CLAUDE.md, project settings or hooks); the prompt is
 * all it gets. The folder is removed afterwards.
 */
async function runInNeutralFolder<T>(run: (cwd: string, settingsFile: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'orca-changes-claude-'))
  try {
    const settingsFile = join(dir, 'claude-settings.json')
    writeFileSync(settingsFile, JSON.stringify(CLAUDE_SETTINGS))
    return await run(dir, settingsFile)
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    } catch { /* a killed claude may still hold it: left for the OS temp cleanup */ }
  }
}

export async function generateMessageHandler(input: Partial<GenerateMessageInput>, ctx: HandlerContext): Promise<GenerateMessageResult> {
  const id = typeof input.id === 'string' && input.id ? input.id : `gen-${++nextId}`
  const hint = typeof input.hint === 'string' ? input.hint.trim() : ''
  const controller = new AbortController()
  running.get(id)?.abort()
  running.set(id, controller)
  const signal = AbortSignal.any([ctx.signal, controller.signal])
  const cancelled = (): GenerateMessageResult => ({ ok: false, cancelled: true, error: 'Generación cancelada.' })
  try {
    const top = await ctx.repoTop()
    const rec = await updateReconciled(top, undefined, signal)
    if (!rec.state.checked.length) {
      return { ok: false, error: 'Marca al menos un archivo para generar el mensaje de commit.' }
    }
    const config = resolveConfig(readRepoInstructions(top), await readSettings(ctx))
    const values = await computeVariables(usedVariables(config.template), rec, top, hint, config.language, signal)
    const prompt = renderTemplate(config.template, values)
    if (signal.aborted) return cancelled()

    const res = await runInNeutralFolder((cwd, settingsFile) =>
      runClaude({ args: [...claudeArgs(config), '--settings', settingsFile], input: prompt, cwd, signal })
    )
    if (signal.aborted) return cancelled()
    if (res.code !== 0) {
      const first = res.stderr.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
      return {
        ok: false,
        error: `claude falló${first ? `: ${first}` : ` (código ${res.code})`}`,
        command: ['claude', ...claudeArgs(config)].map((a) => (a === '' ? '""' : a)).join(' '),
        detail: res.stderr
      }
    }
    const message = cleanMessage(res.stdout)
    if (!message) return { ok: false, error: 'claude no devolvió ningún mensaje.' }
    return { ok: true, message }
  } catch (err) {
    if (signal.aborted) return cancelled()
    throw err
  } finally {
    if (running.get(id) === controller) running.delete(id)
  }
}

export function cancelGenerateHandler(input: Partial<CancelGenerateInput>): CancelGenerateResult {
  const ids = typeof input.id === 'string' ? [input.id] : [...running.keys()]
  let cancelled = 0
  for (const id of ids) {
    const c = running.get(id)
    if (!c) continue
    c.abort()
    running.delete(id)
    cancelled++
  }
  return { ok: true, cancelled }
}
