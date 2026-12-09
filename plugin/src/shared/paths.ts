// Path helpers shared by worker and panel. Pure.

/** Splits a repo-relative path into its file name and parent folder ('' at root). */
export function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf('/')
  return i < 0 ? { name: path, dir: '' } : { name: path.slice(i + 1), dir: path.slice(0, i) }
}
