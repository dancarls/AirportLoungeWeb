import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyReviewCopy,
  assertNotAutomated,
  databaseHost,
  executionMode,
  type ReviewCopyBatch,
} from './review-copy.ts'
import { parseReviewInput } from './review-input.ts'
import { listLoungeReviews, upsertReview } from './reviews-store.ts'

const batch: ReviewCopyBatch = {
  users: [{
    id: '11111111-1111-4111-8111-111111111111',
    email: 'ada@example.com',
    raw_user_meta_data: { name: 'Ada' },
    created_at: '2026-01-02T00:00:00.000Z',
  }],
  profiles: [{
    id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Ada Lovelace',
    home_airport: 'YVR',
  }],
  reviews: [{
    id: '22222222-2222-4222-8222-222222222222',
    lounge_id: '33333333-3333-4333-8333-333333333333',
    user_id: '11111111-1111-4111-8111-111111111111',
    title: 'Quiet and bright',
    body: 'Worked the whole layover.',
    overall_rating: 4,
    visit_date: '2026-01-15',
    would_return: true,
  }],
}

test('dry-run is the default and execute must be explicit', () => {
  assert.equal(executionMode([]), 'dry-run')
  assert.equal(executionMode(['--execute']), 'execute')
})

test('database host omits credentials', () => {
  const host = databaseHost('postgres://airportlounges:secret-value@127.0.0.1:5432/airportlounges')
  assert.equal(host, '127.0.0.1:5432')
  assert.equal(host.includes('secret-value'), false)
})

test('automated environments are refused', () => {
  const previous = process.env.CI
  process.env.CI = '1'
  assert.throws(() => assertNotAutomated(), /Refusing to copy reviews/)
  if (previous === undefined) delete process.env.CI
  else process.env.CI = previous
})

test('copy preserves ids and is idempotent', { skip: !process.env.REVIEW_TEST_DATABASE_URL }, async () => {
  const postgres = (await import('postgres')).default
  const sql = postgres(process.env.REVIEW_TEST_DATABASE_URL!, { max: 1, prepare: false })
  const airportId = '44444444-4444-4444-8444-444444444444'
  const loungeId = batch.reviews[0].lounge_id
  try {
    await sql`DROP TABLE IF EXISTS reviews, profiles, lounges, airports CASCADE`
    await sql`DROP TABLE IF EXISTS auth.users CASCADE`
    await sql`CREATE SCHEMA IF NOT EXISTS auth`
    await sql`
      CREATE TABLE IF NOT EXISTS auth.users (
        id uuid PRIMARY KEY,
        aud varchar,
        role varchar,
        email varchar,
        email_confirmed_at timestamptz,
        raw_app_meta_data jsonb,
        raw_user_meta_data jsonb,
        created_at timestamptz,
        updated_at timestamptz,
        last_sign_in_at timestamptz,
        is_anonymous boolean DEFAULT false,
        is_sso_user boolean DEFAULT false
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS airports (
        id uuid PRIMARY KEY,
        iata_code text NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS lounges (
        id uuid PRIMARY KEY,
        airport_id uuid NOT NULL REFERENCES airports(id),
        slug text NOT NULL,
        rating numeric(3,2),
        review_count integer DEFAULT 0,
        updated_at timestamptz DEFAULT now()
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS profiles (
        id uuid PRIMARY KEY REFERENCES auth.users(id),
        display_name text,
        avatar_url text,
        home_airport text,
        bio text,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz DEFAULT now()
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS reviews (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        lounge_id uuid NOT NULL REFERENCES lounges(id),
        user_id uuid NOT NULL REFERENCES auth.users(id),
        title text NOT NULL,
        body text NOT NULL,
        overall_rating smallint NOT NULL,
        food_rating smallint,
        cleanliness_rating smallint,
        staff_rating smallint,
        wifi_rating smallint,
        visit_date date NOT NULL,
        visit_type text,
        access_method text,
        pros text,
        cons text,
        would_return boolean,
        helpful_count integer,
        is_verified boolean,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz DEFAULT now(),
        UNIQUE (lounge_id, user_id)
      )
    `
    await sql`INSERT INTO airports (id, iata_code) VALUES (${airportId}, 'YVR') ON CONFLICT (id) DO NOTHING`
    await sql`
      INSERT INTO lounges (id, airport_id, slug) VALUES (${loungeId}, ${airportId}, 'skyteam-lounge-yvr')
      ON CONFLICT (id) DO NOTHING
    `
    await sql`TRUNCATE reviews, profiles, auth.users CASCADE`

    const dry = await applyReviewCopy(sql, batch, false)
    assert.equal(dry.wrote, false)
    assert.equal(dry.source.reviews, 1)
    const [stillEmpty] = await sql<Array<{ reviews: number }>>`SELECT COUNT(*)::int AS reviews FROM reviews`
    assert.equal(stillEmpty.reviews, 0)

    await applyReviewCopy(sql, batch, true)
    await applyReviewCopy(sql, {
      ...batch,
      reviews: [{ ...batch.reviews[0], title: 'Updated title', overall_rating: 5 }],
    }, true)

    const [review] = await sql<Array<{ id: string; user_id: string; title: string; visit_date: string }>>`
      SELECT id, user_id, title, to_char(visit_date, 'YYYY-MM-DD') AS visit_date FROM reviews
    `
    assert.equal(review.id, batch.reviews[0].id)
    assert.equal(review.user_id, batch.users[0].id)
    assert.equal(review.title, 'Updated title')
    assert.equal(review.visit_date, '2026-01-15')

    const [user] = await sql<Array<{ email: string; has_password: boolean }>>`
      SELECT email, false AS has_password FROM auth.users
    `
    assert.equal(user.email, 'ada@example.com')

    const [lounge] = await sql<Array<{ review_count: number; rating: string }>>`
      SELECT review_count, rating::text AS rating FROM lounges WHERE id = ${loungeId}
    `
    assert.equal(lounge.review_count, 1)
    assert.equal(Number(lounge.rating), 5)

    const [count] = await sql<Array<{ reviews: number }>>`SELECT COUNT(*)::int AS reviews FROM reviews`
    assert.equal(count.reviews, 1)

    const parsed = parseReviewInput({
      lounge_id: loungeId,
      title: 'Second visit',
      body: 'Still good.',
      overall_rating: 3,
      food_rating: 0,
      visit_date: '2026-02-02',
      visit_type: '',
      access_method: '',
      pros: '',
      cons: '',
      would_return: false,
    })
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return
    const created = await upsertReview(sql, {
      id: '55555555-5555-4555-8555-555555555555',
      email: 'bea@example.com',
      displayName: 'Bea',
    }, parsed.value)
    assert.equal(created.profile?.display_name, 'Bea')
    assert.equal(created.would_return, false)
    const listed = await listLoungeReviews(sql, loungeId)
    assert.equal(listed.length, 2)
    assert.equal(listed.some(review => review.id === batch.reviews[0].id), true)
  } finally {
    await sql.end({ timeout: 5 })
  }
})
