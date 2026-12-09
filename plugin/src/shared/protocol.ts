// Shapes exchanged between the panel and the worker through plugin.request.
// Pure types only: imported by both sides, so no node:* and no DOM here.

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

export type StatusSnapshot = {
  workspace: WorkspaceInfo
  files: FileChange[]
}

export type StatusResult = Result<StatusSnapshot>

export type ProbeOutput = { ok: boolean; output: string }

export type ProbeResult = Result<{ git: ProbeOutput; claude: ProbeOutput; node: string; cwd: string }>
