// Publishes the plugin for "Añadir plugin → Desde una URL de Git": Orca only
// installs from a repository whose root holds orca-plugin.json, and here it
// lives in plugin/. `git subtree split` turns plugin/'s history into the
// `dist` branch (same commits every time, so it only moves forward) and this
// pushes it. Install URL: https://github.com/jcozzarellij/worktree-git-orca/tree/dist
//
// Run from a clean checkout of main after `npm run check`: npm run release
import { execFileSync } from 'node:child_process'

const BRANCH = 'dist'
const run = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts }).trim()

if (run(['status', '--porcelain'])) {
  console.error('Hay cambios sin commitear: dist se publica desde commits, no desde el árbol de trabajo.')
  process.exit(1)
}
const head = run(['rev-parse', '--abbrev-ref', 'HEAD'])
if (head !== 'main') {
  console.error(`Estás en "${head}": publica dist desde main.`)
  process.exit(1)
}

const commit = run(['subtree', 'split', '--prefix=plugin', `--branch=${BRANCH}`])
console.log(`${BRANCH} → ${commit.slice(0, 7)} (plugin/ de ${run(['rev-parse', '--short', 'HEAD'])})`)
execFileSync('git', ['push', 'origin', `${BRANCH}:${BRANCH}`], { stdio: 'inherit' })
console.log('Instalar: https://github.com/jcozzarellij/worktree-git-orca/tree/dist')
