import { assert, test } from 'orca/testing'
import { parseUnifiedDiff } from './diff.ts'

const MODIFIED = [
  'diff --git a/src/app ñ.ts b/src/app ñ.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app ñ.ts',
  '+++ b/src/app ñ.ts',
  '@@ -2,3 +2,4 @@ function start() {',
  ' uno',
  '-dos',
  '+DOS',
  '+tres',
  ' cuatro',
  '@@ -10 +11 @@',
  '-diez',
  '+DIEZ',
  ''
].join('\n')

test('a modified file: hunks with old and new line numbers, headers dropped', () => {
  const d = parseUnifiedDiff(MODIFIED)
  assert.equal(d.binary, false)
  assert.deepEqual(d.lines, [
    { kind: 'hunk', oldNo: null, newNo: null, text: '@@ -2,3 +2,4 @@ function start() {' },
    { kind: 'ctx', oldNo: 2, newNo: 2, text: 'uno' },
    { kind: 'del', oldNo: 3, newNo: null, text: 'dos' },
    { kind: 'add', oldNo: null, newNo: 3, text: 'DOS' },
    { kind: 'add', oldNo: null, newNo: 4, text: 'tres' },
    { kind: 'ctx', oldNo: 4, newNo: 5, text: 'cuatro' },
    { kind: 'hunk', oldNo: null, newNo: null, text: '@@ -10 +11 @@' },
    { kind: 'del', oldNo: 10, newNo: null, text: 'diez' },
    { kind: 'add', oldNo: null, newNo: 11, text: 'DIEZ' }
  ])
  assert.equal(d.additions, 3)
  assert.equal(d.deletions, 2)
})

test('lines that look like headers inside a hunk are content, CRLF is trimmed', () => {
  const d = parseUnifiedDiff([
    'diff --git a/x b/x',
    '--- a/x',
    '+++ b/x',
    '@@ -1,2 +1,2 @@',
    '---- old dashes\r',
    '+++++ new pluses\r',
    ' ',
    '\\ No newline at end of file'
  ].join('\n'))
  assert.deepEqual(d.lines.map((l) => [l.kind, l.text]), [
    ['hunk', '@@ -1,2 +1,2 @@'],
    ['del', '--- old dashes'],
    ['add', '++++ new pluses'],
    ['ctx', ''],
    ['note', '\\ No newline at end of file']
  ])
})

test('an added file starts at line 1 of the new side', () => {
  const d = parseUnifiedDiff('--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+a\n+b\n')
  assert.deepEqual(d.lines.slice(1).map((l) => [l.kind, l.oldNo, l.newNo]), [['add', null, 1], ['add', null, 2]])
})

test('a binary file has no lines', () => {
  const d = parseUnifiedDiff('diff --git a/img.png b/img.png\nindex 1..2 100644\nBinary files a/img.png and b/img.png differ\n')
  assert.equal(d.binary, true)
  assert.deepEqual(d.lines, [])
})

test('an empty diff (no content change, e.g. a pure rename) has no lines', () => {
  const d = parseUnifiedDiff('diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n')
  assert.deepEqual(d, { lines: [], binary: false, additions: 0, deletions: 0 })
})
