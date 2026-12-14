// `commit` handler (ADR-0001): commits exactly the commit selection, whatever
// is in git's index. Checked unversioned files are added first, then
// `git commit --only` takes the checked paths from the working tree and leaves
// every other index entry as it was.
// `amend` rewrites the last commit (`--amend --only`); `push` pushes right
// after a successful commit.
import { GitError, git, gitWithPaths, runGit } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import { BehindRemoteError, pushBranch } from './remote.ts'
import type { CommitInput, CommitResult, LastCommitMessageResult, RecentCommitMessagesResult } from './shared/protocol.ts'
import { updateReconciled } from './selection.ts'
import { branchOf } from './status.ts'

export async function commitHandler(input: Partial<CommitInput>, ctx: HandlerContext): Promise<CommitResult> {
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  const amend = input.amend === true
  const top = await ctx.repoTop()
  const { gitDir, status, state } = await updateReconciled(top, undefined, ctx.signal)

  const checked = new Set(state.checked)
  const files = status.files.filter((f) => checked.has(f.path))

  if (amend) {
    // Amend needs something to change: files, a new message, or both.
    if (!files.length && !message) {
      return { ok: false, error: 'Para Amend marca archivos o escribe un mensaje nuevo.' }
    }
  } else {
    if (!files.length) return { ok: false, error: 'No hay archivos marcados para commit.' }
    if (!message) return { ok: false, error: 'Escribe un mensaje de commit.' }
  }

  const paths = files.map((f) => f.path)
  const unversioned = files.filter((f) => f.status === '?').map((f) => f.path)
  if (unversioned.length) await gitWithPaths(top, gitDir, ['add'], unversioned, ctx.signal)
  // An empty Amend message keeps the previous one.
  const args = ['commit', '--only', ...(amend ? ['--amend'] : []), ...(message ? ['-m', message] : ['--no-edit'])]
  try {
    if (files.length) {
      // A rename is committed whole: the old path's deletion goes with it.
      const pathspec = [...paths, ...files.flatMap((f) => (f.origPath !== undefined ? [f.origPath] : []))]
      await gitWithPaths(top, gitDir, args, pathspec, ctx.signal)
    } else {
      // `--amend --only` without paths rewrites only the message, not the index.
      await git(top, args, ctx.signal)
    }
  } catch (err) {
    // The index must end as it was (ADR-0001): what was added for this commit
    // goes back to Unversioned Files. The commit's own error is what matters.
    if (unversioned.length) {
      await gitWithPaths(top, gitDir, ['rm', '--cached', '-q', '--ignore-unmatch'], unversioned).catch(() => undefined)
    }
    throw err
  }
  const hash = (await git(top, ['rev-parse', '--short', 'HEAD'], ctx.signal)).trim()
  // Committed files no longer have changes: drop them from the selection now.
  const after = await updateReconciled(top, undefined, ctx.signal)
  let branch = branchOf(after.status)
  if (input.push === true) {
    try {
      branch = await pushBranch(top, ctx.signal)
    } catch (err) {
      // The commit stays; say so, so nobody commits the same thing twice:
      // the panel clears the message and offers a push-only retry.
      if (!(err instanceof GitError)) throw err
      const behind = err instanceof BehindRemoteError ? err : null
      if (behind) branch = behind.branch
      return {
        ok: false,
        error: `Commit ${hash} creado, pero el push falló: ${err.message}`,
        command: err.command,
        detail: err.stderr,
        pushFailed: { hash, files: paths.sort(), branch },
        ...(behind ? { incoming: behind.incoming } : {})
      }
    }
  }
  return { ok: true, hash, files: paths.sort(), branch }
}

/** The last commit's full message, for the panel to prefill when Amend is checked. */
export async function lastCommitMessageHandler(_input: unknown, ctx: HandlerContext): Promise<LastCommitMessageResult> {
  const top = await ctx.repoTop()
  const head = await runGit(top, ['rev-parse', '--verify', '-q', 'HEAD'], ctx.signal)
  if (head.code !== 0) return { ok: true, message: null }
  return { ok: true, message: (await git(top, ['log', '-1', '--format=%B', 'HEAD'], ctx.signal)).trim() }
}

/** How many messages the history offers, and how many commits are read to find them. */
const RECENT_MESSAGES = 10
const RECENT_SCAN = 100

/** The branch's latest distinct commit messages, newest first, for the panel to refill the box with. */
export async function recentCommitMessagesHandler(_input: unknown, ctx: HandlerContext): Promise<RecentCommitMessagesResult> {
  const top = await ctx.repoTop()
  const head = await runGit(top, ['rev-parse', '--verify', '-q', 'HEAD'], ctx.signal)
  if (head.code !== 0) return { ok: true, messages: [] }
  const log = await git(top, ['log', '--no-merges', '-z', '--format=%B', '-n', String(RECENT_SCAN), 'HEAD'], ctx.signal)
  const messages = new Set(log.split('\0').map((m) => m.trim()).filter(Boolean))
  return { ok: true, messages: [...messages].slice(0, RECENT_MESSAGES) }
}
