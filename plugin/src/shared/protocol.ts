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

/** setChecked: the commit selection after the change. */
export type SetCheckedResult = Result<{ checked: string[] }>

/**
 * commit input. Only `message` for now; `amend` and `push` (ticket #9) will
 * be added as optional fields.
 */
export type CommitInput = { workspaceId?: string; message: string }

/** A commit made from the commit selection. */
export type CommitResult = Result<{ hash: string; files: string[] }>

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
