import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sellsWalkInDayPass } from './walk-in-day-pass.ts'

const filedAsMembership = [{ type: 'membership', name: 'Paid Day Pass' }]

test('Montréal lounges with a confirmed day pass price show it as a walk-in price', () => {
  assert.equal(sellsWalkInDayPass('National Bank Lounge', filedAsMembership), true)
  assert.equal(sellsWalkInDayPass('Desjardins Odyssey Lounge (International)', filedAsMembership), true)
  assert.equal(sellsWalkInDayPass('Desjardins Odyssey Lounge (Transborder)', filedAsMembership), true)
})

test('an Air Canada guest fee is still not shown as a walk-in price', () => {
  assert.equal(sellsWalkInDayPass('Air Canada Maple Leaf Lounge', filedAsMembership), false)
  assert.equal(sellsWalkInDayPass('Air Canada Maple Leaf Lounge (International)', [{ type: 'membership', name: 'Paid Day Pass (fare add-on)' }]), false)
  assert.equal(sellsWalkInDayPass('Air Canada Café', filedAsMembership), false)
  assert.equal(sellsWalkInDayPass('Air Canada Petit Café', filedAsMembership), false)
})
