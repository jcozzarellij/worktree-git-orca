import { assert, test } from 'orca/testing'
import { patchLines } from './patch.ts'

test('a hunk numbers context, removed and added lines on their own side', () => {
  const patch = '@@ -3,3 +3,3 @@ function f() {\n uno\n-dos\n+DOS\n tres\n'
  assert.deepEqual(patchLines(patch), [
    { kind: 'hunk', text: '@@ -3,3 +3,3 @@ function f() {', oldNo: null, newNo: null },
    { kind: 'ctx', text: 'uno', oldNo: 3, newNo: 3 },
    { kind: 'del', text: 'dos', oldNo: 4, newNo: null },
    { kind: 'add', text: 'DOS', oldNo: null, newNo: 4 },
    { kind: 'ctx', text: 'tres', oldNo: 5, newNo: 5 }
  ])
})

test('"No newline at end of file" is a note, and a second hunk restarts the numbers', () => {
  const patch = '@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n@@ -10,0 +11,1 @@\n+c\n'
  const lines = patchLines(patch)
  assert.deepEqual(lines.map((l) => l.kind), ['hunk', 'del', 'note', 'add', 'hunk', 'add'])
  assert.equal(lines[2].text, 'No newline at end of file')
  assert.equal(lines[3].newNo, 1)
  assert.equal(lines[5].newNo, 11)
})

test('an empty patch has no lines, and CRLF line ends are not part of the text', () => {
  assert.deepEqual(patchLines(''), [])
  assert.equal(patchLines('@@ -1 +1 @@\r\n-a\r\n+b\r\n')[2].text, 'b')
})
