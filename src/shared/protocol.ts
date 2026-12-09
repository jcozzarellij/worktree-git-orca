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
}

export type StatusResult = Result<StatusSnapshot>

export type ProbeOutput = { ok: boolean; output: string }

export type ProbeResult = Result<{ git: ProbeOutput; claude: ProbeOutput; node: string; cwd: string }>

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
 * commit input. Only `message` for now; `amend` and `push` (ticket #9) will
 * be added as optional fields.
 */
export type CommitInput = { workspaceId?: string; message: string }

/** A commit made from the commit selection. */
export type CommitResult = Result<{ hash: string; files: string[] }>

// ── File actions (ticket #7) ──

/** rollback, deleteFiles, addToVcs: repo-relative paths of the selection. */
export type FileActionInput = { workspaceId?: string; paths: string[] }

/** The paths the action changed (those that had something to do), sorted. */
export type FileActionResult = Result<{ paths: string[] }>

/** openInEditor: repo-relative paths to open in Orca's editor. */
export type OpenInEditorInput = { workspaceId?: string; paths: string[] }

export type OpenInEditorResult = Result<{ opened: string[] }>
