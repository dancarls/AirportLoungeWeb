import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { displayNameForUser, parseReviewInput } from './review-input.ts'

const root = path.resolve(import.meta.dirname, '..')

const loungeId = '33333333-3333-4333-8333-333333333333'

function payload(overrides: Record<string, unknown> = {}) {
  return {
    lounge_id: loungeId,
    title: 'Quiet morning',
    body: 'Plenty of seats.',
    overall_rating: 4,
    food_rating: 0,
    cleanliness_rating: null,
    staff_rating: 5,
    wifi_rating: '',
    visit_date: '2026-06-01',
    visit_type: 'layover',
    access_method: 'Priority Pass',
    pros: 'Light',
    cons: '',
    would_return: true,
    ...overrides,
  }
}

test('accepts a review and treats skipped stars as empty', () => {
  const parsed = parseReviewInput(payload())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.value.foodRating, null)
  assert.equal(parsed.value.wifiRating, null)
  assert.equal(parsed.value.staffRating, 5)
  assert.equal(parsed.value.cons, null)
  assert.equal(parsed.value.loungeId, loungeId)
})

test('rejects a missing overall rating and a bad visit type', () => {
  const rating = parseReviewInput(payload({ overall_rating: 0 }))
  assert.equal(rating.ok, false)
  const visit = parseReviewInput(payload({ visit_type: 'somewhere' }))
  assert.equal(visit.ok, false)
})

test('display name prefers the signup name', () => {
  assert.equal(displayNameForUser({
    email: 'ada@example.com',
    user_metadata: { name: 'Ada Lovelace' },
  }), 'Ada Lovelace')
  assert.equal(displayNameForUser({ email: 'ada@example.com', user_metadata: {} }), 'ada')
})

test('lounge pages no longer query Supabase for reviews', () => {
  const lounge = readFileSync(path.join(root, 'app/airports/[iata]/lounges/[slug]/lounge-view.tsx'), 'utf8')
  const form = readFileSync(path.join(root, 'components/ReviewForm.tsx'), 'utf8')
  const account = readFileSync(path.join(root, 'app/account/page.tsx'), 'utf8')
  assert.equal(lounge.includes('@supabase/supabase-js'), false)
  assert.equal(lounge.includes('profile:profiles'), false)
  assert.equal(lounge.includes('lounge reviews fetch failed'), false)
  assert.equal(form.includes(".from('reviews')"), false)
  assert.equal(form.includes('/api/reviews'), true)
  assert.equal(account.includes('profile:profiles'), false)
})
