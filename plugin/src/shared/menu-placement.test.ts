import { assert, test } from 'orca/testing'
import { placeSubmenu } from './menu-placement.ts'

const view = { width: 400, height: 300 }
/** A menu item 26 px high spanning x = left..right at y = top. */
const item = (left: number, right: number, top = 50) => ({ left, right, top, bottom: top + 26 })

test('a submenu opens to the right of its item when it fits', () => {
  assert.deepEqual(placeSubmenu(item(10, 150), { width: 180, height: 100 }, view), { left: 150, top: 45 })
})

test('a submenu that does not fit on the right opens to the left', () => {
  assert.deepEqual(placeSubmenu(item(200, 380), { width: 180, height: 100 }, view), { left: 20, top: 45 })
})

test('in a narrow panel where neither side fits, the submenu goes below its item, inside the frame', () => {
  const narrow = { width: 260, height: 300 }
  const pos = placeSubmenu(item(10, 250), { width: 200, height: 100 }, narrow)
  assert.deepEqual(pos, { left: 56, top: 76 })
  assert.ok(pos.left >= 4 && pos.left + 200 <= narrow.width - 4)
})

test('a submenu wider than the frame starts at the margin', () => {
  assert.equal(placeSubmenu(item(4, 156), { width: 300, height: 80 }, { width: 160, height: 300 }).left, 4)
})

test('a submenu that would overflow the bottom is moved up, never above the top margin', () => {
  assert.deepEqual(placeSubmenu(item(10, 150, 250), { width: 180, height: 100 }, view), { left: 150, top: 196 })
  assert.equal(placeSubmenu(item(10, 150, 250), { width: 180, height: 400 }, view).top, 4)
})

test('below its item, a submenu that would overflow the bottom goes above the item instead', () => {
  const narrow = { width: 260, height: 300 }
  // Below would end at 250 + 26 + 100 > 296: it goes above the item (ends at its top).
  assert.deepEqual(placeSubmenu(item(10, 250, 250), { width: 200, height: 100 }, narrow), { left: 56, top: 150 })
})
