// Shapes exchanged between the panel and the worker through plugin.request.
// Pure types only: imported by both sides, so no node:* and no DOM here.
import type { Changelist } from './changelists.ts'

export type { Changelist }

/** A: added to the index, M: modified, D: deleted, R: renamed, ?: unversioned. */
export type FileStatus = 'A' | 'M' | 'D' | 'R' | '?'

export type FileChange = {
  /** Path relative to the repository root, with forward slashes. */
  path: string
  /** Previous path of a rename. */
  origPath?: string
  status: FileStatus
  /** Unmerged (conflicted) entry. */
  conflicted?: boolean
}

export type WorkspaceInfo = {
  id: string
  name: string
  /** Absolute workspace folder on the desktop machine. */
  path: string
}

/** A failed request, shown in the panel as a notice. */
export type Failure = {
  ok: false
  /** Readable one-line message. */
  error: string
  /** The git command that failed, when there was one. */
  command?: string
  /** Full stderr of that command. */
  detail?: string
}

/** A push stopped because the remote has `incoming` commits the branch lacks (seen by the fetch it did first). */
export type BehindRemote = { incoming: number }

/** push failed that way; `branch` has ↑/↓ after the fetch. */
export type PushBehindFailure = Failure & BehindRemote & { branch: BranchStatus }

export type Result<T> = ({ ok: true } & T) | Failure

/** A changed file as the panel shows it. */
export type FileEntry = FileChange & {
  /** Lines added/removed against HEAD; null for unversioned or binary files. */
  additions: number | null
  deletions: number | null
  /** Changelist of a versioned file; null for unversioned files. */
  changelistId: string | null
}

export type BranchStatus = {
  /** Branch name, or null when HEAD is detached. */
  name: string | null
  upstream: string | null
  ahead: number
  behind: number
}

export type StatusSnapshot = {
  workspace: WorkspaceInfo
  /** Absolute repository root (native separators); file paths are relative to it. */
  root: string
  branch: BranchStatus
  files: FileEntry[]
  changelists: Changelist[]
  activeId: string
  /** Commit selection (repo-relative paths). */
  checked: string[]
  /** A git difftool is configured (diff.tool / diff.guitool): the menu offers Open in Difftool. */
  difftool: boolean
}

export type StatusResult = Result<StatusSnapshot>

// ── Changelist management (ticket #5) ──

/** Every request may name its workspace; otherwise the focused one is used. */
type WorkspaceInput = { workspaceId?: string }

export type ChangelistCreateInput = WorkspaceInput & {
  name: string
  description?: string
  /** Make the new changelist the active one. */
  active?: boolean
  /** Versioned files to move into it right away. */
  paths?: string[]
}

export type ChangelistUpdateInput = WorkspaceInput & {
  id: string
  name?: string
  description?: string
  /** true makes it active; false is ignored (there is always one active). */
  active?: boolean
}

export type ChangelistDeleteInput = WorkspaceInput & { id: string }

export type ChangelistSetActiveInput = WorkspaceInput & { id: string }

export type MoveFilesInput = WorkspaceInput & { paths: string[]; to: string }

/** The changelists after a write; the panel refreshes `status` for the files. */
export type ChangelistWriteResult = { ok: true; changelists: Changelist[]; activeId: string }

export type ChangelistCreateResult = ChangelistWriteResult & { id: string }

/** setChecked: the commit selection after the change. */
export type SetCheckedResult = Result<{ checked: string[] }>

/**
 * commit input. `amend`: rewrite the last commit (an empty message keeps the
 * previous one; no checked files only changes the message). `push`: push
 * after committing (Commit and Push).
 */
export type CommitInput = { workspaceId?: string; message: string; amend?: boolean; push?: boolean }

/** A commit made from the commit selection, with the branch after it (and after the push). */
export type CommitResult =
  | Result<{ hash: string; files: string[]; branch: BranchStatus }>
  /** Commit and Push: the commit was made but the push failed (retry with `push`). */
  | (Failure & { pushFailed: { hash: string; files: string[]; branch: BranchStatus } } & Partial<BehindRemote>)

/** lastCommitMessage: the full message of HEAD, null before the first commit (Amend prefills it). */
export type LastCommitMessageResult = Result<{ message: string | null }>

/** recentCommitMessages: the branch's latest distinct messages, newest first, merges left out. */
export type RecentCommitMessagesResult = Result<{ messages: string[] }>

/** pull input: `rebase` replays the local commits on the remote ones (a diverged branch); otherwise fast-forward only. */
export type PullInput = WorkspaceInput & { rebase?: boolean }

/** fetch, pull and push: the branch with ↑/↓ after the operation. */
export type RemoteResult = Result<{ branch: BranchStatus }> | PushBehindFailure | (Failure & { diverged: true })

/**
 * generateMessage input. `hint` is what the message box held; `id` names the
 * generation so cancelGenerate can stop it.
 */
export type GenerateMessageInput = { workspaceId?: string; hint?: string; id?: string }

/** The generated commit message, trimmed; `cancelled` when cancelGenerate stopped it. */
export type GenerateMessageResult = Result<{ message: string }> | (Failure & { cancelled?: true })

/** cancelGenerate input: one generation by id, or every running one. */
export type CancelGenerateInput = { id?: string }

export type CancelGenerateResult = Result<{ cancelled: number }>

// ── Commit instructions settings (ticket #11) ──

/** The commit instructions settings as the ⚙ view edits them. */
export type CommitSettings = {
  language: 'es' | 'en' | 'repo'
  model: string
  effort: string
  /** The global template; the default one when none is saved. */
  template: string
}

/** settings.get input: the workspace whose repo file is reported. */
export type SettingsGetInput = { workspaceId?: string }

/**
 * Saved settings (defaults filled in), the default template for "Restaurar
 * por defecto", and whether the workspace's repo has its own instructions file
 * (which wins over the global template).
 */
export type SettingsGetResult = Result<{ settings: CommitSettings; defaultTemplate: string; repoInstructions: boolean }>

/** settings.set input. A template equal to the default (or empty) is saved as "use the default". */
export type SettingsSetInput = Partial<CommitSettings>

export type SettingsSetResult = Result<{ settings: CommitSettings }>

// ── Diff (ticket #8, #14) ──

/** openDiff / openDifftool input: a changed file, repo-relative as in FileChange.path. */
export type DiffInput = WorkspaceInput & { path: string }

export type OpenDifftoolResult = Result<{}>

/** openDiff: the file's diff opened in Orca's own diff tab. */
export type OpenDiffResult = Result<{}>

// ── File actions (ticket #7) ──

/** rollback, deleteFiles, addToVcs: repo-relative paths of the selection. */
export type FileActionInput = WorkspaceInput & { paths: string[] }

/** The paths the action changed (those that had something to do), sorted. */
export type FileActionResult = Result<{ paths: string[] }>

/** openInEditor: repo-relative paths to open in Orca's editor (`path` for just one, as the diff view sends). */
export type OpenInEditorInput = WorkspaceInput & { paths?: string[]; path?: string }

export type OpenInEditorResult = Result<{ opened: string[] }>

// ── Pending commits (Por subir / Por bajar) ──

/** A commit as the pending-commits section lists it. */
export type CommitInfo = {
  /** Full object name. */
  hash: string
  /** Abbreviated name, as git abbreviates it in this repository. */
  short: string
  subject: string
  author: string
  /** Author date, ISO 8601 (strict). */
  date: string
}

/**
 * pendingCommits: `outgoing` are the commits a push would send, newest first
 * (`@{u}..HEAD`, or the commits on no remote branch when there is no
 * upstream); `incoming` are the fetched remote ones the branch lacks
 * (`HEAD..@{u}`). Each list stops at PENDING_LIMIT commits.
 */
export type PendingCommitsResult = Result<{ upstream: string | null; outgoing: CommitInfo[]; incoming: CommitInfo[] }>

/** commitFiles: a commit by its full hash. */
export type CommitFilesInput = WorkspaceInput & { hash: string }

/** The files a commit changed against its first parent (its root: against the empty tree). */
export type CommitFilesResult = Result<{ files: FileChange[] }>

/** openCommitDiff: one file of a commit; `origPath` for a rename. */
export type CommitDiffInput = WorkspaceInput & { hash: string; path: string; origPath?: string }

/** openCommitDiff: the diff opened in an Orca editor tab (the plugin's .commitdiff editor). */
export type OpenCommitDiffResult = Result<{}>

/** What a .commitdiff file holds (JSON): one file's diff in a commit, as the custom editor draws it. */
export type CommitDiffDocument = CommitInfo & {
  version: 1
  path: string
  origPath?: string
  /** Hunks only, from the first @@; empty for a binary file or a mode/name-only change. */
  patch: string
  binary: boolean
}
