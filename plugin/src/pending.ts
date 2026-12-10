// Pending commits (Por subir / Por bajar): the commits a push would send and
// the fetched remote ones the branch lacks, one commit's files, and one file's
// diff in a commit. The panel's section lists them. Orca's own diff tab only
// shows local changes, so openCommitDiff writes a commit's diff to a
// .commitdiff file in the workspace and opens it in an editor tab, where the
// plugin's custom editor (editor/commit-diff.ts) draws it.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, posix } from 'node:path'
import { git, runGit } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { readBranch } from './remote.ts'
import type {
  CommitDiffDocument, CommitDiffInput, CommitFilesInput, CommitFilesResult, CommitInfo, FileChange,
  FileStatus, OpenCommitDiffResult, PendingCommitsResult
} from './shared/protocol.ts'
import { EMPTY_TREE } from './status.ts'

/** Most commits each list returns: enough to see what is pending, never the whole history. */
export const PENDING_LIMIT = 200

const SEP = '\x1f'
const LOG_FORMAT = ['%H', '%h', '%an', '%aI', '%s'].join('%x1f')

/** Parses `git log -z --format=<LOG_FORMAT>`. */
export function parseLog(raw: string): CommitInfo[] {
  return raw
    .split('\0')
    .map((rec) => rec.replace(/^\n/, ''))
    .filter(Boolean)
    .map((rec) => {
      const [hash, short, author, date, ...subject] = rec.split(SEP)
      return { hash, short, author, date, subject: subject.join(SEP) }
    })
}

async function log(top: string, range: string[], signal?: AbortSignal): Promise<CommitInfo[]> {
  const out = await git(top, ['log', '-z', `--max-count=${PENDING_LIMIT}`, `--format=${LOG_FORMAT}`, ...range, '--'], signal)
  return parseLog(out)
}

/** The revision resolves (HEAD before the first commit, or an upstream whose branch is gone, do not). */
async function resolves(top: string, rev: string, signal?: AbortSignal): Promise<boolean> {
  return (await runGit(top, ['rev-parse', '--verify', '-q', `${rev}^{commit}`], signal)).code === 0
}

export async function pendingCommitsHandler(_input: unknown, ctx: HandlerContext): Promise<PendingCommitsResult> {
  const top = await ctx.repoTop()
  const branch = await readBranch(top, ctx.signal)
  if (!(await resolves(top, 'HEAD', ctx.signal))) return { ok: true, upstream: branch.upstream, outgoing: [], incoming: [] }
  if (branch.upstream && (await resolves(top, '@{upstream}', ctx.signal))) {
    const [outgoing, incoming] = await Promise.all([
      log(top, ['@{upstream}..HEAD'], ctx.signal),
      log(top, ['HEAD..@{upstream}'], ctx.signal)
    ])
    return { ok: true, upstream: branch.upstream, outgoing, incoming }
  }
  // No remote: there is nowhere to push, and every commit would count.
  if (!(await git(top, ['remote'], ctx.signal)).trim()) return { ok: true, upstream: null, outgoing: [], incoming: [] }
  // No upstream yet: what a first push would send is what no remote branch has.
  return { ok: true, upstream: branch.upstream, outgoing: await log(top, ['HEAD', '--not', '--remotes'], ctx.signal), incoming: [] }
}

/** Parses `git diff --name-status -z -M`, sorted by path. Copies count as added files. */
export function parseNameStatusZ(raw: string): FileChange[] {
  const records = raw.split('\0')
  const files: FileChange[] = []
  for (let i = 0; i < records.length; i++) {
    const code = records[i]
    if (!code) continue
    const letter = code[0]
    if (letter === 'R' || letter === 'C') {
      const origPath = records[++i]
      const path = records[++i]
      files.push(letter === 'R' ? { path, origPath, status: 'R' } : { path, status: 'A' })
      continue
    }
    const status: FileStatus = letter === 'A' || letter === 'D' ? letter : 'M'
    files.push({ path: records[++i], status })
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** What a commit is compared with: its first parent, or the empty tree for a root commit. */
async function baseOf(top: string, hash: string, signal?: AbortSignal): Promise<string> {
  const [, parent] = (await git(top, ['rev-list', '--parents', '-n', '1', hash, '--'], signal)).trim().split(' ')
  return parent ?? EMPTY_TREE
}

function hashOf(input: { hash?: unknown }): string | null {
  return typeof input.hash === 'string' && /^[0-9a-f]{4,64}$/i.test(input.hash) ? input.hash : null
}

export async function commitFilesHandler(input: Partial<CommitFilesInput>, ctx: HandlerContext): Promise<CommitFilesResult> {
  const hash = hashOf(input)
  if (!hash) return { ok: false, error: 'Falta el commit.' }
  const top = await ctx.repoTop()
  const base = await baseOf(top, hash, ctx.signal)
  const out = await git(top, ['diff', '--name-status', '-z', '-M', '--no-ext-diff', base, hash, '--'], ctx.signal)
  return { ok: true, files: parseNameStatusZ(out) }
}

/** One file's diff in a commit against its first parent: the hunks only, or `binary`. */
async function diffOf(top: string, hash: string, path: string, origPath: string | undefined, signal?: AbortSignal) {
  const base = await baseOf(top, hash, signal)
  const range = ['-M', '--no-ext-diff', '--no-color', base, hash, '--', ...(origPath ? [origPath] : []), path]
  const numstat = await git(top, ['--literal-pathspecs', 'diff', '--numstat', ...range], signal)
  if (/^-\t-\t/m.test(numstat)) return { patch: '', binary: true }
  const out = await git(top, ['--literal-pathspecs', 'diff', ...range], signal)
  // The hunks only: the file headers repeat what the viewer's title says.
  const at = out.search(/^@@/m)
  return { patch: at < 0 ? '' : out.slice(at), binary: false }
}

/** The commit and file a diff request names, or the failure to answer with. */
function diffInput(input: Partial<CommitDiffInput>): { hash: string; path: string; origPath?: string } | { error: string } {
  const hash = hashOf(input)
  if (!hash) return { error: 'Falta el commit.' }
  if (typeof input.path !== 'string' || !input.path) return { error: 'Falta la ruta del archivo.' }
  return { hash, path: input.path, ...(typeof input.origPath === 'string' && input.origPath ? { origPath: input.origPath } : {}) }
}

/** How many diff files openCommitDiff keeps; older ones are deleted. */
export const DIFF_KEEP = 20
export const DIFF_SUFFIX = '.commitdiff'

/**
 * Folder of the diff files, relative to the workspace root: `.git/orca-diffs`
 * when the workspace root holds the repository's .git folder (hidden from git
 * and from Orca's explorer), else `.orca-diffs`, added to the repository's
 * info/exclude so it never shows as unversioned.
 */
async function diffFolder(root: string, top: string, signal?: AbortSignal): Promise<string> {
  const dotGit = join(root, '.git')
  if (existsSync(dotGit) && statSync(dotGit).isDirectory()) return '.git/orca-diffs'
  const common = (await git(top, ['rev-parse', '--git-common-dir'], signal)).trim()
  const exclude = join(isAbsolute(common) ? common : join(top, common), 'info', 'exclude')
  const current = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  if (!current.split(/\r?\n/).includes('.orca-diffs/')) {
    mkdirSync(dirname(exclude), { recursive: true })
    appendFileSync(exclude, `${current && !current.endsWith('\n') ? '\n' : ''}# changes-panel: commit diffs opened in Orca\n.orca-diffs/\n`)
  }
  return '.orca-diffs'
}

/** Deletes all but the `keep` newest diff files under `dir` (and the folders left empty). */
function pruneDiffs(dir: string, keep: number): void {
  const files: { path: string; at: number }[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith(DIFF_SUFFIX)) files.push({ path: p, at: statSync(p).mtimeMs })
    }
  }
  walk(dir)
  files.sort((a, b) => b.at - a.at)
  for (const f of files.slice(keep)) rmSync(f.path, { force: true })
  const sweep = (d: string): boolean => {
    let empty = true
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory() && sweep(join(d, e.name))) rmSync(join(d, e.name), { recursive: true, force: true })
      else empty = false
    }
    return empty
  }
  sweep(dir)
}

/** Real absolute form of a folder, so short (8.3) names and links compare equal. */
function real(dir: string): string {
  try {
    return realpathSync.native(dir)
  } catch {
    return dir
  }
}

/**
 * Opens one file's diff in a commit as an Orca editor tab: writes it as a
 * .commitdiff document (CommitDiffDocument, JSON) and opens that file, which
 * the plugin's custom editor draws like Orca's own diff.
 */
export async function openCommitDiffHandler(input: Partial<CommitDiffInput>, ctx: HandlerContext): Promise<OpenCommitDiffResult> {
  const req = diffInput(input)
  if ('error' in req) return { ok: false, error: req.error }
  const top = await ctx.repoTop()
  const workspace = await ctx.workspace()
  const [info] = parseLog(await git(top, ['log', '-1', '-z', `--format=${LOG_FORMAT}`, req.hash, '--'], ctx.signal))
  if (!info) return { ok: false, error: `No existe el commit ${req.hash}.` }
  const diff = await diffOf(top, req.hash, req.path, req.origPath, ctx.signal)
  const doc: CommitDiffDocument = {
    version: 1, hash: info.hash, short: info.short, subject: info.subject, author: info.author, date: info.date,
    path: req.path, ...(req.origPath ? { origPath: req.origPath } : {}), ...diff
  }
  const root = real(workspace.path)
  const folder = await diffFolder(root, top, ctx.signal)
  const slash = req.path.lastIndexOf('/')
  const rel = posix.join(folder, req.path.slice(0, slash + 1), `${info.short} ${req.path.slice(slash + 1)}${DIFF_SUFFIX}`)
  const file = join(root, ...rel.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(doc, null, 1))
  pruneDiffs(join(root, ...folder.split('/')), DIFF_KEEP)
  try {
    await ctx.orca.host.call('editor.open', { workspaceId: workspace.id, path: rel }, { signal: ctx.signal })
  } catch (err: any) {
    return { ok: false, error: `Orca no pudo abrir el diff: ${err?.message ?? err}` }
  }
  return { ok: true }
}
