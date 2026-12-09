// Only plugin/src/git.ts and plugin/src/claude.ts may start processes.
// On Windows a CLI may ship as a .cmd file that execFile/spawn cannot start
// (ENOENT/EINVAL); claude.ts's processExecutor falls back to cmd.exe, git.ts
// runs git.exe. Any other CLI goes through processExecutor.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const root = join(import.meta.dirname, '..', 'plugin')
const allowed = new Set(['src/git.ts', 'src/claude.ts'])
const scanned = ['src', 'panel']
const pattern = /\bfrom\s+['"](node:)?child_process['"]|\brequire\(\s*['"](node:)?child_process['"]\s*\)/

const offenders = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.test\.\w+$/.test(name)) {
      const rel = relative(root, full).split(sep).join('/')
      if (!allowed.has(rel) && pattern.test(readFileSync(full, 'utf8'))) offenders.push(rel)
    }
  }
}
for (const dir of scanned) walk(join(root, dir))

if (offenders.length) {
  console.error(
    'child_process used outside plugin/src/git.ts and plugin/src/claude.ts:\n' +
      offenders.map((f) => `  plugin/${f}`).join('\n') +
      '\nStart CLIs with processExecutor() from src/claude.ts (handles .cmd on Windows) or the git helpers in src/git.ts.'
  )
  process.exit(1)
}
console.log('check:spawn ok')
