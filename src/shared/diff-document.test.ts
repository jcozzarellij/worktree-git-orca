import { assert, test } from 'orca/testing'
import { readDiffDocument } from './diff-document.ts'

const doc = {
  version: 1, hash: 'a'.repeat(40), short: 'aaaaaaa', subject: 'fix: dos', author: 'QA', date: '2026-12-10T12:00:00Z',
  path: 'src/a.txt', patch: '@@ -1 +1 @@\n-a\n+b\n', binary: false
}

test('a .commitdiff file reads back as the document the worker wrote', () => {
  assert.deepEqual(readDiffDocument(JSON.stringify(doc)), doc)
  assert.deepEqual(readDiffDocument(JSON.stringify({ ...doc, origPath: 'old.txt' })), { ...doc, origPath: 'old.txt' })
})

test('anything else is reported, not drawn', () => {
  assert.deepEqual(readDiffDocument('no es json'), { error: 'El archivo no es un diff de commit válido.' })
  assert.deepEqual(readDiffDocument(JSON.stringify({ ...doc, version: 2 })), { error: 'El archivo no es un diff de commit válido.' })
  assert.deepEqual(readDiffDocument(JSON.stringify({ ...doc, patch: 3 })), { error: 'El archivo no es un diff de commit válido.' })
})
