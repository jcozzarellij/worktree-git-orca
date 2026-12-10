// Pending commits (Por subir / Por bajar): the commits a push would send and
// the fetched remote ones the branch lacks, one commit's files, and one file's
// diff in a commit. The panel's section shows them; Orca's own diff tab only
// shows local changes, so a commit's diff comes back as text.
import { git, runGit } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { readBranch } from './remote.ts'
import type {
  CommitDiffInput, CommitDiffResult, CommitFilesInput, CommitFilesResult, CommitInfo, FileChange, FileStatus,
  PendingCommitsResult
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

export async function commitDiffHandler(input: Partial<CommitDiffInput>, ctx: HandlerContext): Promise<CommitDiffResult> {
  const hash = hashOf(input)
  if (!hash) return { ok: false, error: 'Falta el commit.' }
  if (typeof input.path !== 'string' || !input.path) return { ok: false, error: 'Falta la ruta del archivo.' }
  const top = await ctx.repoTop()
  const base = await baseOf(top, hash, ctx.signal)
  const paths = [...(typeof input.origPath === 'string' && input.origPath ? [input.origPath] : []), input.path]
  const range = ['-M', '--no-ext-diff', '--no-color', base, hash, '--', ...paths]
  const numstat = await git(top, ['--literal-pathspecs', 'diff', '--numstat', ...range], ctx.signal)
  if (/^-\t-\t/m.test(numstat)) return { ok: true, patch: '', binary: true }
  const out = await git(top, ['--literal-pathspecs', 'diff', ...range], ctx.signal)
  // The hunks only: the file headers repeat what the viewer's title says.
  const at = out.search(/^@@/m)
  return { ok: true, patch: at < 0 ? '' : out.slice(at), binary: false }
}
