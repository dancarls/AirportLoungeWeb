import type { Sql } from 'postgres'
import type { Profile, Review } from './types'
import type { ReviewInput } from './review-input'

/**
 * Reviews live in the production Postgres database.
 *
 * `reviews.user_id` and `profiles.id` reference `auth.users`. Those tables
 * are empty on the VPS until `scripts/copy-reviews-from-supabase.ts` is run
 * by hand. This module does not insert historical rows and does not drop
 * foreign keys. A new review upserts the signed-in Supabase user id first so
 * the foreign key still holds. Auth itself stays on Supabase.
 */

interface ReviewRow {
  id: string
  lounge_id: string
  user_id: string
  title: string
  body: string
  overall_rating: number
  food_rating: number | null
  cleanliness_rating: number | null
  staff_rating: number | null
  wifi_rating: number | null
  visit_date: string
  visit_type: string | null
  access_method: string | null
  pros: string | null
  cons: string | null
  would_return: boolean | null
  helpful_count: number | null
  is_verified: boolean | null
  created_at: Date | string
  display_name: string | null
  avatar_url: string | null
}

export interface ReviewerIdentity {
  id: string
  email: string | null
  displayName: string | null
}

function toReview(row: ReviewRow): Review {
  const created = row.created_at instanceof Date
    ? row.created_at.toISOString()
    : new Date(row.created_at).toISOString()
  const profile: Profile | undefined = (row.display_name || row.avatar_url)
    ? {
        id: row.user_id,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
        home_airport: null,
        bio: null,
      }
    : undefined
  return {
    id: row.id,
    lounge_id: row.lounge_id,
    user_id: row.user_id,
    title: row.title,
    body: row.body,
    overall_rating: row.overall_rating,
    food_rating: row.food_rating,
    cleanliness_rating: row.cleanliness_rating,
    staff_rating: row.staff_rating,
    wifi_rating: row.wifi_rating,
    visit_date: row.visit_date,
    visit_type: row.visit_type,
    access_method: row.access_method,
    pros: row.pros,
    cons: row.cons,
    would_return: row.would_return !== false,
    helpful_count: row.helpful_count ?? 0,
    is_verified: Boolean(row.is_verified),
    created_at: created,
    profile,
  }
}

export async function prepareReviewTables(sql: Sql): Promise<void> {
  const [row] = await sql<Array<{ reviews: boolean; profiles: boolean; users: boolean }>>`
    SELECT
      to_regclass('public.reviews') IS NOT NULL AS reviews,
      to_regclass('public.profiles') IS NOT NULL AS profiles,
      to_regclass('auth.users') IS NOT NULL AS users
  `
  if (!row?.reviews || !row.profiles || !row.users) {
    throw new Error(
      'public.reviews, public.profiles, or auth.users is missing. The copy script does not create these tables and does not invent rows.',
    )
  }
}

export async function listLoungeReviews(sql: Sql, loungeId: string): Promise<Review[]> {
  const rows = await sql<ReviewRow[]>`
    SELECT
      r.id, r.lounge_id, r.user_id, r.title, r.body,
      r.overall_rating, r.food_rating, r.cleanliness_rating, r.staff_rating, r.wifi_rating,
      to_char(r.visit_date, 'YYYY-MM-DD') AS visit_date,
      r.visit_type, r.access_method, r.pros, r.cons, r.would_return,
      r.helpful_count, r.is_verified, r.created_at,
      p.display_name, p.avatar_url
    FROM reviews r
    LEFT JOIN profiles p ON p.id = r.user_id
    WHERE r.lounge_id = ${loungeId}
    ORDER BY r.created_at DESC, r.id ASC
    LIMIT 20
  `
  return rows.map(toReview)
}

export async function listUserReviews(sql: Sql, userId: string): Promise<Review[]> {
  const rows = await sql<ReviewRow[]>`
    SELECT
      r.id, r.lounge_id, r.user_id, r.title, r.body,
      r.overall_rating, r.food_rating, r.cleanliness_rating, r.staff_rating, r.wifi_rating,
      to_char(r.visit_date, 'YYYY-MM-DD') AS visit_date,
      r.visit_type, r.access_method, r.pros, r.cons, r.would_return,
      r.helpful_count, r.is_verified, r.created_at,
      p.display_name, p.avatar_url
    FROM reviews r
    LEFT JOIN profiles p ON p.id = r.user_id
    WHERE r.user_id = ${userId}
    ORDER BY r.created_at DESC, r.id ASC
    LIMIT 100
  `
  return rows.map(toReview)
}

export async function getReviewProfile(sql: Sql, userId: string): Promise<Profile | null> {
  const rows = await sql<Profile[]>`
    SELECT id, display_name, avatar_url, home_airport, bio
    FROM profiles
    WHERE id = ${userId}
    LIMIT 1
  `
  return rows[0] ?? null
}

export async function loungeReviewTarget(
  sql: Sql,
  loungeId: string,
): Promise<{ iata: string; slug: string } | null> {
  const rows = await sql<Array<{ iata: string; slug: string }>>`
    SELECT upper(a.iata_code) AS iata, l.slug
    FROM lounges l
    JOIN airports a ON a.id = l.airport_id
    WHERE l.id = ${loungeId}
    LIMIT 1
  `
  const row = rows[0]
  if (!row) return null
  if (!/^[A-Z0-9]{3,4}$/.test(row.iata)) return null
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug)) return null
  return row
}

export async function upsertReview(
  sql: Sql,
  reviewer: ReviewerIdentity,
  input: ReviewInput,
): Promise<Review> {
  const userId = reviewer.id
  const displayName = reviewer.displayName
  const meta = displayName ? { name: displayName } : {}
  // Keep the existing auth.users foreign keys. Passwords stay in Supabase Auth.
  await sql`
    INSERT INTO auth.users (
      id, aud, role, email, raw_user_meta_data, created_at, updated_at, is_anonymous, is_sso_user
    ) VALUES (
      ${userId},
      'authenticated',
      'authenticated',
      ${reviewer.email},
      ${JSON.stringify(meta)}::jsonb,
      NOW(),
      NOW(),
      false,
      false
    )
    ON CONFLICT (id) DO UPDATE SET
      email = COALESCE(auth.users.email, EXCLUDED.email),
      raw_user_meta_data = COALESCE(auth.users.raw_user_meta_data, EXCLUDED.raw_user_meta_data),
      updated_at = NOW()
  `
  await sql`
    INSERT INTO profiles (id, display_name)
    VALUES (${userId}, ${displayName})
    ON CONFLICT (id) DO UPDATE
    SET display_name = COALESCE(NULLIF(profiles.display_name, ''), EXCLUDED.display_name),
        updated_at = NOW()
  `
  const rows = await sql<ReviewRow[]>`
    WITH saved AS (
      INSERT INTO reviews (
        lounge_id, user_id, title, body, overall_rating,
        food_rating, cleanliness_rating, staff_rating, wifi_rating,
        visit_date, visit_type, access_method, pros, cons, would_return
      ) VALUES (
        ${input.loungeId}, ${userId}, ${input.title}, ${input.body}, ${input.overallRating},
        ${input.foodRating}, ${input.cleanlinessRating}, ${input.staffRating}, ${input.wifiRating},
        ${input.visitDate}, ${input.visitType}, ${input.accessMethod}, ${input.pros}, ${input.cons},
        ${input.wouldReturn}
      )
      ON CONFLICT (lounge_id, user_id) DO UPDATE SET
        title = EXCLUDED.title,
        body = EXCLUDED.body,
        overall_rating = EXCLUDED.overall_rating,
        food_rating = EXCLUDED.food_rating,
        cleanliness_rating = EXCLUDED.cleanliness_rating,
        staff_rating = EXCLUDED.staff_rating,
        wifi_rating = EXCLUDED.wifi_rating,
        visit_date = EXCLUDED.visit_date,
        visit_type = EXCLUDED.visit_type,
        access_method = EXCLUDED.access_method,
        pros = EXCLUDED.pros,
        cons = EXCLUDED.cons,
        would_return = EXCLUDED.would_return,
        updated_at = NOW()
      RETURNING *
    )
    SELECT
      s.id, s.lounge_id, s.user_id, s.title, s.body,
      s.overall_rating, s.food_rating, s.cleanliness_rating, s.staff_rating, s.wifi_rating,
      to_char(s.visit_date, 'YYYY-MM-DD') AS visit_date,
      s.visit_type, s.access_method, s.pros, s.cons, s.would_return,
      s.helpful_count, s.is_verified, s.created_at,
      p.display_name, p.avatar_url
    FROM saved s
    LEFT JOIN profiles p ON p.id = s.user_id
  `
  return toReview(rows[0])
}
