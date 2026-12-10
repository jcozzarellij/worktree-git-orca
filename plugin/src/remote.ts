// Remote sync handlers (ticket #9): fetch, pull --ff-only and push. Each one
// returns the branch with fresh ↑/↓ so the panel header updates right away.
// Credentials come from the user's configured helper; git never prompts
// (GIT_TERMINAL_PROMPT=0 in git.ts), so a missing credential fails instead.
import { GitError, formatGitCommand, git, runGit } from './git.ts'
import type { HandlerContext } from './handlers.ts'
import type { BranchStatus, RemoteResult } from './shared/protocol.ts'
import { branchOf, readStatus } from './status.ts'

/** PyCharm's fetch, without `-c credential.helper=` so the user's helper is used. */
export const fetchArgs = (remote: string) => ['-c', 'log.showSignature=false', 'fetch', remote, '--recurse-submodules=no', '--progress', '--prune']
export const FETCH_ARGS = fetchArgs('origin')

/** The remote the branch's upstream lives on (branch.<name>.remote), origin when unset. */
async function upstreamRemote(cwd: string, branch: string | null, signal?: AbortSignal): Promise<string> {
  if (!branch) return 'origin'
  const res = await runGit(cwd, ['config', '--get', `branch.${branch}.remote`], signal)
  return res.stdout.trim() || 'origin'
}

/**
 * Push stopped before running: the fetch it does first found `incoming`
 * remote commits the branch lacks. `branch` has ↑/↓ after that fetch.
 */
export class BehindRemoteError extends GitError {
  constructor(readonly incoming: number, readonly branch: BranchStatus, remote: string) {
    super(
      `${branch.upstream} tiene ${incoming} commit${incoming === 1 ? '' : 's'} que no tienes: intégralos antes de subir (Pull si solo faltan esos, merge o rebase si la rama divergió). No se subió nada; el push nunca se fuerza.`,
      formatGitCommand(fetchArgs(remote)),
      '',
      0
    )
    this.name = 'BehindRemoteError'
  }
}

/** Branch name, upstream and ↑/↓ of the repository containing `cwd`. */
export async function readBranch(cwd: string, signal?: AbortSignal): Promise<BranchStatus> {
  return branchOf(await readStatus(cwd, signal))
}

export async function fetchHandler(_input: unknown, ctx: HandlerContext): Promise<RemoteResult> {
  const path = await ctx.repoTop()
  await git(path, FETCH_ARGS, ctx.signal)
  return { ok: true, branch: await readBranch(path, ctx.signal) }
}

/**
 * `git push -u origin HEAD` when the branch has no upstream yet, plain
 * `git push` when it has one. Never forced: a rejection becomes a GitError.
 * With an upstream it fetches first and stops with a BehindRemoteError when
 * the remote has commits the branch lacks, instead of a bare rejection.
 */
export async function pushBranch(cwd: string, signal?: AbortSignal): Promise<BranchStatus> {
  let before = await readBranch(cwd, signal)
  if (before.upstream) {
    const remote = await upstreamRemote(cwd, before.name, signal)
    await git(cwd, fetchArgs(remote), signal)
    before = await readBranch(cwd, signal)
    if (before.behind > 0) throw new BehindRemoteError(before.behind, before, remote)
  }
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
  const path = await ctx.repoTop()
  return { ok: true, branch: await pushBranch(path, ctx.signal) }
}

export async function pullHandler(_input: unknown, ctx: HandlerContext): Promise<RemoteResult> {
  const path = await ctx.repoTop()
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
