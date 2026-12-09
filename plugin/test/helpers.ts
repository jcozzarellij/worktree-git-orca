// Shared test helpers: real git repos in temp folders, linked worktrees, bare
// remotes, and a worker mounted against a mock Orca host whose focused
// workspace points at one of those folders. Not a *.test.ts file, so
// `orca plugin test` only runs it through the tests that import it.
import { mockHost, mountWorker } from 'orca/testing'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as main from '../src/worker.ts'

const temps: string[] = []

/** Temp folder whose name has spaces, accents and ñ on purpose. */
export function tempDir(label = 'repo'): string {
  const dir = mkdtempSync(join(tmpdir(), `orca cambios ñandú ${label} `))
  temps.push(dir)
  return dir
}

/** Removes every folder created by tempDir. Call from afterEach. */
export function cleanupTemps(): void {
  while (temps.length) {
    rmSync(temps.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

function gitIn(cwd: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

export type Repo = {
  dir: string
  git: (...args: string[]) => string
  write: (rel: string, text: string) => void
  remove: (rel: string) => void
  commitAll: (message?: string) => void
}

function repoAt(dir: string): Repo {
  return {
    dir,
    git: (...args) => gitIn(dir, args),
    write: (rel, text) => {
      const abs = join(dir, rel)
      mkdirSync(dirname(abs), { recursive: true })
      writeFileSync(abs, text)
    },
    remove: (rel) => unlinkSync(join(dir, rel)),
    commitAll: (message = 'commit') => {
      gitIn(dir, ['add', '-A'])
      gitIn(dir, ['commit', '-q', '--allow-empty', '-m', message])
    }
  }
}

function configure(dir: string): void {
  gitIn(dir, ['config', 'user.name', 'Test'])
  gitIn(dir, ['config', 'user.email', 'test@example.com'])
  gitIn(dir, ['config', 'core.autocrlf', 'false'])
  gitIn(dir, ['config', 'commit.gpgsign', 'false'])
}

/** New repo on `main` with one initial commit. `files` are committed in it. */
export function makeRepo(files: Record<string, string> = { 'README.md': 'hola\n' }): Repo {
  const dir = tempDir('repo')
  gitIn(dir, ['init', '-q', '-b', 'main'])
  configure(dir)
  const repo = repoAt(dir)
  for (const [rel, text] of Object.entries(files)) repo.write(rel, text)
  repo.commitAll('initial')
  return repo
}

/** Linked worktree of `repo` on a new branch. */
export function makeWorktree(repo: Repo, branch = 'feature'): Repo {
  const dir = join(tempDir('wt'), 'worktree')
  repo.git('worktree', 'add', '-q', '-b', branch, dir)
  return repoAt(dir)
}

/** Bare repo that `repo` gets as `origin`, with `main` pushed and tracked. */
export function makeBareRemote(repo: Repo): string {
  const dir = tempDir('remote')
  gitIn(dir, ['init', '-q', '--bare', '-b', 'main'])
  repo.git('remote', 'add', 'origin', dir)
  repo.git('push', '-q', '-u', 'origin', 'main')
  return dir
}

/** Clone of a remote (another user's checkout), configured for commits. */
export function cloneRemote(remote: string): Repo {
  const dir = join(tempDir('clone'), 'clone')
  gitIn(tmpdir(), ['clone', '-q', remote, dir])
  configure(dir)
  return repoAt(dir)
}

export type WorkspaceRow = {
  id: string
  path: string
  kind?: 'worktree' | 'folder'
  name?: string
  branch?: string | null
  hostId?: string | null
}

/**
 * Worker mounted on a mock host. `focused` is the workspace Orca reports as
 * focused (null = nothing focused); `workspaces` is what workspace.list returns.
 */
export async function mountWithWorkspaces(
  workspaces: WorkspaceRow[],
  focused: string | null = workspaces[0]?.id ?? null,
  options: { settings?: Record<string, any> } = {}
) {
  const host = mockHost({
    results: {
      'workspace.readContext': focused === null
        ? null
        : { workspaceId: focused, branch: 'main', displayName: 'repo', terminals: [] },
      'workspace.list': {
        workspaces: workspaces.map((w) => ({
          kind: 'worktree',
          name: w.id,
          branch: 'main',
          hostId: 'local',
          ...w
        })),
        truncated: false
      }
    },
    settings: options.settings ?? {}
  })
  const worker = await mountWorker(main, { host })
  return { host, worker }
}

/** Worker whose focused workspace is `dir`; `settings` seeds the plugin settings. */
export function mountOn(dir: string, settings?: Record<string, any>) {
  return mountWithWorkspaces([{ id: 'wt-1', path: dir }], 'wt-1', { settings })
}
