import { assert, test } from 'orca/testing'
import { absolutePath } from './paths.ts'

test('absolute path joins the repository root and a repo path with the root separator', () => {
  assert.equal(absolutePath('C:\\Proyectos\\mi repo', 'src/a b/ñ.ts'), 'C:\\Proyectos\\mi repo\\src\\a b\\ñ.ts')
  assert.equal(absolutePath('/home/u/repo', 'src/a.ts'), '/home/u/repo/src/a.ts')
  assert.equal(absolutePath('C:\\', 'a.ts'), 'C:\\a.ts', 'no doubled separator at a drive root')
})
