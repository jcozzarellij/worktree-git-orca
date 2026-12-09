import { assert, test } from 'orca/testing'
import { addToast, dismissToast, emptyToasts, expiredToasts, msUntilNextExpiry, pauseToasts, resumeToasts, MAX_TOASTS } from './toasts.ts'

const texts = (q: ReturnType<typeof emptyToasts>) => q.items.map((t) => t.text)

test('toasts stack newest last, and past the limit the oldest one leaves', () => {
  let q = emptyToasts()
  for (let i = 1; i <= MAX_TOASTS + 1; i++) q = addToast(q, { kind: 'info', text: `t${i}` }, 0)
  assert.equal(MAX_TOASTS, 3)
  assert.deepEqual(texts(q), ['t2', 't3', 't4'])
})

test('a toast with the key of a shown one replaces it in place, keeping its id', () => {
  let q = addToast(emptyToasts(), { kind: 'info', text: 'Generando…', key: 'generate' }, 0)
  q = addToast(q, { kind: 'info', text: 'otro' }, 0)
  const id = q.items[0].id
  q = addToast(q, { kind: 'ok', text: 'Mensaje generado', key: 'generate' }, 1000)
  assert.deepEqual(texts(q), ['Mensaje generado', 'otro'])
  assert.equal(q.items[0].id, id)
  assert.equal(q.items[0].kind, 'ok')
})

test('errors and toasts with a button stay longer than plain notes', () => {
  let q = emptyToasts()
  q = addToast(q, { kind: 'ok', text: 'hecho' }, 0)
  q = addToast(q, { kind: 'err', text: 'falló' }, 0)
  q = addToast(q, { kind: 'err', text: 'push falló', action: 'Push' }, 0)
  const [note, error, withButton] = q.items.map((t) => t.remaining)
  assert.equal(note, 4000)
  assert.equal(error, 8000)
  assert.equal(withButton, 20000)
})

test('a toast expires once its time has run, and the next expiry is the closest one', () => {
  let q = addToast(emptyToasts(), { kind: 'ok', text: 'a' }, 0)
  q = addToast(q, { kind: 'err', text: 'b' }, 1000)
  assert.equal(msUntilNextExpiry(q, 1000), 3000)
  assert.deepEqual(expiredToasts(q, 3999), [])
  assert.deepEqual(expiredToasts(q, 4000), [q.items[0].id])
  q = dismissToast(q, q.items[0].id)
  assert.deepEqual(texts(q), ['b'])
  assert.equal(msUntilNextExpiry(q, 4000), 5000)
  assert.equal(msUntilNextExpiry(emptyToasts(), 0), null)
})

test('hovering the stack pauses every countdown, and leaving resumes it where it was', () => {
  let q = addToast(emptyToasts(), { kind: 'ok', text: 'a' }, 0)
  q = pauseToasts(q, 3000)
  assert.deepEqual(expiredToasts(q, 60_000), [])
  assert.equal(msUntilNextExpiry(q, 60_000), null)
  q = resumeToasts(q, 60_000)
  assert.deepEqual(expiredToasts(q, 60_999), [])
  assert.deepEqual(expiredToasts(q, 61_000), [q.items[0].id])
})

test('a toast replaced while paused stays paused with a fresh full time', () => {
  let q = addToast(emptyToasts(), { kind: 'info', text: 'Generando…', key: 'g' }, 0)
  q = pauseToasts(q, 1000)
  q = addToast(q, { kind: 'ok', text: 'listo', key: 'g' }, 2000)
  assert.equal(q.items[0].remaining, 4000)
  assert.equal(msUntilNextExpiry(q, 9000), null)
})
