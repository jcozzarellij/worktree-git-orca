// Parser for `git status --porcelain=v2 -z`. Pure: no I/O.
import type { FileChange, FileStatus } from './protocol.ts'

export type BranchInfo = {
  /** Branch name, or null when HEAD is detached. */
  head: string | null
  oid: string | null
  upstream: string | null
  ahead: number
  behind: number
}

export type PorcelainStatus = {
  /** Present only when git ran with --branch. */
  branch: BranchInfo | null
  files: FileChange[]
}

function statusOf(xy: string): FileStatus {
  const [x, y] = xy
  if (x === 'D' || y === 'D') return 'D'
  if (x === 'A') return 'A'
  return 'M'
}

export type LineCounts = { additions: number | null; deletions: number | null }

/**
 * Parses `git diff --numstat -z`. Keys are the (new) paths; binary files get
 * null counts. Renames come as `add\tdel\t\0old\0new\0`.
 */
export function parseNumstatZ(raw: string): Map<string, LineCounts> {
  const out = new Map<string, LineCounts>()
  const records = raw.split('\0')
  for (let i = 0; i < records.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(records[i])
    if (!m) continue
    let path = m[3]
    if (path === '') {
      i += 2 // old path, then new path
      path = records[i] ?? ''
    }
    const num = (s: string) => (s === '-' ? null : Number(s))
    out.set(path, { additions: num(m[1]), deletions: num(m[2]) })
  }
  return out
}

/** Parses NUL-separated porcelain v2 output. Ignored entries are dropped. */
export function parsePorcelainV2(raw: string): PorcelainStatus {
  const records = raw.split('\0')
  const files: FileChange[] = []
  let branch: BranchInfo | null = null
  const ensureBranch = () => (branch ??= { head: null, oid: null, upstream: null, ahead: 0, behind: 0 })

  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    if (!rec) continue
    switch (rec[0]) {
      case '#': {
        const [, key, ...rest] = rec.split(' ')
        const value = rest.join(' ')
        const b = ensureBranch()
        if (key === 'branch.oid') b.oid = value === '(initial)' ? null : value
        else if (key === 'branch.head') b.head = value === '(detached)' ? null : value
        else if (key === 'branch.upstream') b.upstream = value
        else if (key === 'branch.ab') {
          const m = /^\+(\d+) -(\d+)$/.exec(value)
          if (m) { b.ahead = Number(m[1]); b.behind = Number(m[2]) }
        }
        break
      }
      case '1': {
        // 1 XY sub mH mI mW hH hI path
        const parts = rec.split(' ')
        files.push({ path: parts.slice(8).join(' '), status: statusOf(parts[1]) })
        break
      }
      case '2': {
        // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
        const parts = rec.split(' ')
        const path = parts.slice(9).join(' ')
        const origPath = records[++i]
        const xy = parts[1]
        const status: FileStatus = xy.includes('D') ? 'D' : 'R'
        files.push({ path, origPath, status })
        break
      }
      case 'u': {
        // u XY sub m1 m2 m3 mW h1 h2 h3 path
        const parts = rec.split(' ')
        files.push({ path: parts.slice(10).join(' '), status: 'M', conflicted: true })
        break
      }
      case '?':
        files.push({ path: rec.slice(2), status: '?' })
        break
      default:
        // '!' (ignored) and anything unknown
        break
    }
  }
  return { branch, files }
}
