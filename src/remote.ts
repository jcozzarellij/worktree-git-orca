// Remote sync handlers (ticket #9): fetch, pull --ff-only and push. Each one
// returns the branch with fresh ↑/↓ so the panel header updates right away.
// Credentials come from the user's configured helper; git never prompts
// (GIT_TERMINAL_PROMPT=0 in git.ts), so a missing credential fails instead.
import { GitError, formatGitCommand, git, runGit } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import type { BranchStatus, RemoteResult } from './shared/protocol.ts'
import { readStatus } from './status.ts'

/** PyCharm's fetch, without `-c credential.helper=` so the user's helper is used. */
export const FETCH_ARGS = ['-c', 'log.showSignature=false', 'fetch', 'origin', '--recurse-submodules=no', '--progress', '--prune']

/** Branch name, upstream and ↑/↓ of the repository containing `cwd`. */
export async function readBranch(cwd: string, signal?: AbortSignal): Promise<BranchStatus> {
  const b = (await readStatus(cwd, signal)).branch
  return { name: b?.head ?? null, upstream: b?.upstream ?? null, ahead: b?.ahead ?? 0, behind: b?.behind ?? 0 }
}

export async function fetchHandler(_input: unknown, ctx: HandlerContext): Promise<RemoteResult> {
  const { path } = await ctx.workspace()
  await git(path, FETCH_ARGS, ctx.signal)
  return { ok: true, branch: await readBranch(path, ctx.signal) }
}

/**
 * `git push -u origin HEAD` when the branch has no upstream yet, plain
 * `git push` when it has one. Never forced: a rejection becomes a GitError.
 */
export async function pushBranch(cwd: string, signal?: AbortSignal): Promise<BranchStatus> {
  const before = await readBranch(cwd, signal)
  const args = before.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD']
  const res = await runGit(cwd, args, signal)
  if (res.code !== 0) {
    const rejected = /\[rejected\]|\[remote rejected\]|failed to push/i.test(res.stderr)
    const first = res.stderr.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
    const message = rejected
      ? 'El remoto rechazó el push (probablemente tiene commits que no tienes). Haz Pull o integra los cambios; el push nunca se fuerza.'
      : first || `git exited with code ${res.code}`
    throw new GitError(message, formatGitCommand(args), res.stderr, res.code)
  }
  return readBranch(cwd, signal)
}

export async function pushHandler(_input: unknown, ctx: HandlerContext): Promise<RemoteResult> {
  const { path } = await ctx.workspace()
  return { ok: true, branch: await pushBranch(path, ctx.signal) }
}

export async function pullHandler(_input: unknown, ctx: HandlerContext): Promise<RemoteResult> {
  const { path } = await ctx.workspace()
  try {
    await git(path, ['pull', '--ff-only'], ctx.signal)
  } catch (err) {
    // pull fetched first, so ↑/↓ now tell whether the branch diverged.
    if (err instanceof GitError) {
      const branch = await readBranch(path, ctx.signal).catch(() => null)
      if (branch && branch.ahead > 0 && branch.behind > 0) {
        throw new GitError(
          `La rama divergió de ${branch.upstream} (↑${branch.ahead} ↓${branch.behind}): Pull solo hace fast-forward y no mezcla. Haz merge o rebase desde la terminal.`,
          err.command,
          err.stderr,
          err.exitCode
        )
      }
    }
    throw err
  }
  return { ok: true, branch: await readBranch(path, ctx.signal) }
}
