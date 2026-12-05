import assert from 'node:assert/strict'
import test from 'node:test'
import { loungeCanonicalPath, loungePageRedirect } from './lounge-airport.ts'

test('matching airport stays put, including case differences', () => {
  assert.equal(loungeCanonicalPath('YVR', 'YVR', 'skyteam-lounge-yvr'), null)
  assert.equal(loungeCanonicalPath('yvr', 'YVR', 'skyteam-lounge-yvr'), null)
})

test('wrong airport redirects to the lounge airport', () => {
  assert.equal(
    loungeCanonicalPath('YUL', 'YVR', 'skyteam-lounge-yvr'),
    '/airports/YVR/lounges/skyteam-lounge-yvr',
  )
  assert.equal(
    loungeCanonicalPath('yyz', 'yvr', 'plaza-premium-first-yvr'),
    '/airports/YVR/lounges/plaza-premium-first-yvr',
  )
})

test('suffix slugs are left to the edge 301, other slugs redirect from the page', () => {
  assert.equal(loungePageRedirect('YUL', 'YVR', 'skyteam-lounge-yvr'), null)
  assert.equal(
    loungePageRedirect('YVR', 'YYC', 'yyc-quiet-space'),
    '/airports/YYC/lounges/yyc-quiet-space',
  )
  assert.equal(
    loungePageRedirect('YVR', 'YYC', 'aspire-lounge-yyc-international'),
    '/airports/YYC/lounges/aspire-lounge-yyc-international',
  )
})

test('missing or unsafe pieces do not redirect', () => {
  assert.equal(loungeCanonicalPath('YUL', null, 'skyteam-lounge-yvr'), null)
  assert.equal(loungeCanonicalPath('YUL', 'YVR', '../admin'), null)
  assert.equal(loungeCanonicalPath('YUL', 'not-an-iata', 'skyteam-lounge-yvr'), null)
})
