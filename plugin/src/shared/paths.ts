// Path helpers shared by worker and panel. Pure.

/** Absolute path of repo-relative `rel` under `root`, with the separator `root` uses (Copy Path). */
export function absolutePath(root: string, rel: string): string {
  const sep = root.includes('\\') ? '\\' : '/'
  const base = root.endsWith(sep) ? root : root + sep
  return base + rel.split('/').join(sep)
}

/** Splits a repo-relative path into its file name and parent folder ('' at root). */
export function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf('/')
  return i < 0 ? { name: path, dir: '' } : { name: path.slice(i + 1), dir: path.slice(0, i) }
}
