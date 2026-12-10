import { assert, test } from 'orca/testing'
import { relativeDate } from './when.ts'

const now = Date.parse('2026-12-10T12:00:00Z')

test('recent dates read as minutes, hours and days ago', () => {
  assert.equal(relativeDate('2026-12-10T11:59:40Z', now), 'ahora')
  assert.equal(relativeDate('2026-12-10T11:59:00Z', now), 'hace 1 min')
  assert.equal(relativeDate('2026-12-10T11:15:00Z', now), 'hace 45 min')
  assert.equal(relativeDate('2026-12-10T09:00:00+00:00', now), 'hace 3 h')
  assert.equal(relativeDate('2026-12-09T12:00:00Z', now), 'ayer')
  assert.equal(relativeDate('2026-12-05T12:00:00Z', now), 'hace 5 días')
})

test('older dates, future ones and bad input', () => {
  assert.equal(relativeDate('2026-10-01T12:00:00Z', now), '1 oct 2026')
  assert.equal(relativeDate('2026-12-10T12:05:00Z', now), 'ahora', 'clock skew reads as now')
  assert.equal(relativeDate('no es fecha', now), '')
})
