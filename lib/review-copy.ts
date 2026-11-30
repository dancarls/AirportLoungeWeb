import type { Sql } from 'postgres'

/**
 * Idempotent copy of Supabase auth users, profiles, and reviews into the
 * VPS database. Preserves primary keys and inserts users before profiles
 * before reviews so the foreign keys hold.
 *
 * Passwords, recovery tokens, and confirmation tokens are not copied. Sign-in
 * stays on Supabase Auth. The user row exists so `profiles.id` and
 * `reviews.user_id` can reference `auth.users`.
 *
 * This module does not open connections and does not decide to run. The
 * script in `scripts/copy-reviews-from-supabase.mjs` is dry-run unless
 * `--execute` is passed, and it refuses to run on Vercel or in CI.
 */

export interface CopyUser {
  id: string
  aud?: string | null
  role?: string | null
  email?: string | null
  email_confirmed_at?: string | null
  raw_app_meta_data?: unknown
  raw_user_meta_data?: unknown
  created_at?: string | null
  updated_at?: string | null
  last_sign_in_at?: string | null
  is_anonymous?: boolean | null
  is_sso_user?: boolean | null
}

export interface CopyProfile {
  id: string
  display_name?: string | null
  avatar_url?: string | null
  home_airport?: string | null
  bio?: string | null
  created_at?: string | null
  updated_at?: string | null
}

export interface CopyReview {
  id: string
  lounge_id: string
  user_id: string
  title: string
  body: string
  overall_rating: number
  food_rating?: number | null
  cleanliness_rating?: number | null
  staff_rating?: number | null
  wifi_rating?: number | null
  visit_date: string
  visit_type?: string | null
  access_method?: string | null
  pros?: string | null
  cons?: string | null
  would_return?: boolean | null
  helpful_count?: number | null
  is_verified?: boolean | null
  created_at?: string | null
  updated_at?: string | null
}

export interface ReviewCopyBatch {
  users: CopyUser[]
  profiles: CopyProfile[]
  reviews: CopyReview[]
}

export interface ReviewCopyReport {
  execute: boolean
  source: { users: number; profiles: number; reviews: number }
  destinationBefore: { users: number; profiles: number; reviews: number }
  wrote: boolean
}

function jsonOrNull(value: unknown): string | null {
  if (value == null) return null
  return JSON.stringify(value)
}

export async function destinationCounts(sql: Sql): Promise<ReviewCopyReport['destinationBefore']> {
  const [row] = await sql<Array<{ users: number; profiles: number; reviews: number }>>`
    SELECT
      (SELECT COUNT(*)::int FROM auth.users) AS users,
      (SELECT COUNT(*)::int FROM public.profiles) AS profiles,
      (SELECT COUNT(*)::int FROM public.reviews) AS reviews
  `
  return row
}

export async function applyReviewCopy(
  sql: Sql,
  batch: ReviewCopyBatch,
  execute: boolean,
): Promise<ReviewCopyReport> {
  const destinationBefore = await destinationCounts(sql)
  const report: ReviewCopyReport = {
    execute,
    source: {
      users: batch.users.length,
      profiles: batch.profiles.length,
      reviews: batch.reviews.length,
    },
    destinationBefore,
    wrote: false,
  }
  if (!execute) return report

  await sql.begin(async (tx) => {
    for (const user of batch.users) {
      await tx`
        INSERT INTO auth.users (
          id, aud, role, email, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data,
          created_at, updated_at, last_sign_in_at,
          is_anonymous, is_sso_user
        ) VALUES (
          ${user.id},
          ${user.aud ?? 'authenticated'},
          ${user.role ?? 'authenticated'},
          ${user.email ?? null},
          ${user.email_confirmed_at ?? null},
          ${jsonOrNull(user.raw_app_meta_data)}::jsonb,
          ${jsonOrNull(user.raw_user_meta_data)}::jsonb,
          ${user.created_at ?? null},
          ${user.updated_at ?? null},
          ${user.last_sign_in_at ?? null},
          ${user.is_anonymous ?? false},
          ${user.is_sso_user ?? false}
        )
        ON CONFLICT (id) DO UPDATE SET
          aud = EXCLUDED.aud,
          role = EXCLUDED.role,
          email = EXCLUDED.email,
          email_confirmed_at = EXCLUDED.email_confirmed_at,
          raw_app_meta_data = EXCLUDED.raw_app_meta_data,
          raw_user_meta_data = EXCLUDED.raw_user_meta_data,
          last_sign_in_at = EXCLUDED.last_sign_in_at,
          is_anonymous = EXCLUDED.is_anonymous,
          is_sso_user = EXCLUDED.is_sso_user,
          updated_at = COALESCE(EXCLUDED.updated_at, auth.users.updated_at)
      `
    }

    for (const profile of batch.profiles) {
      await tx`
        INSERT INTO public.profiles (
          id, display_name, avatar_url, home_airport, bio, created_at, updated_at
        ) VALUES (
          ${profile.id},
          ${profile.display_name ?? null},
          ${profile.avatar_url ?? null},
          ${profile.home_airport ?? null},
          ${profile.bio ?? null},
          COALESCE(${profile.created_at ?? null}::timestamptz, NOW()),
          COALESCE(${profile.updated_at ?? null}::timestamptz, NOW())
        )
        ON CONFLICT (id) DO UPDATE SET
          display_name = EXCLUDED.display_name,
          avatar_url = EXCLUDED.avatar_url,
          home_airport = EXCLUDED.home_airport,
          bio = EXCLUDED.bio,
          updated_at = EXCLUDED.updated_at
      `
    }

    for (const review of batch.reviews) {
      await tx`
        INSERT INTO public.reviews (
          id, lounge_id, user_id, title, body, overall_rating,
          food_rating, cleanliness_rating, staff_rating, wifi_rating,
          visit_date, visit_type, access_method, pros, cons, would_return,
          helpful_count, is_verified, created_at, updated_at
        ) VALUES (
          ${review.id},
          ${review.lounge_id},
          ${review.user_id},
          ${review.title},
          ${review.body},
          ${review.overall_rating},
          ${review.food_rating ?? null},
          ${review.cleanliness_rating ?? null},
          ${review.staff_rating ?? null},
          ${review.wifi_rating ?? null},
          ${review.visit_date},
          ${review.visit_type ?? null},
          ${review.access_method ?? null},
          ${review.pros ?? null},
          ${review.cons ?? null},
          ${review.would_return ?? true},
          ${review.helpful_count ?? 0},
          ${review.is_verified ?? false},
          COALESCE(${review.created_at ?? null}::timestamptz, NOW()),
          COALESCE(${review.updated_at ?? null}::timestamptz, NOW())
        )
        ON CONFLICT (id) DO UPDATE SET
          lounge_id = EXCLUDED.lounge_id,
          user_id = EXCLUDED.user_id,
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
          helpful_count = EXCLUDED.helpful_count,
          is_verified = EXCLUDED.is_verified,
          updated_at = EXCLUDED.updated_at
      `
    }

    if (batch.reviews.length > 0) {
      const loungeIds = [...new Set(batch.reviews.map(review => review.lounge_id))]
      await tx`
        UPDATE public.lounges AS l SET
          rating = sub.rating,
          review_count = sub.review_count,
          updated_at = NOW()
        FROM (
          SELECT lounge_id,
                 AVG(overall_rating)::decimal(3,2) AS rating,
                 COUNT(*)::int AS review_count
          FROM public.reviews
          WHERE lounge_id = ANY(${loungeIds}::uuid[])
          GROUP BY lounge_id
        ) AS sub
        WHERE l.id = sub.lounge_id
      `
    }
  })

  report.wrote = true
  return report
}

/** Host only, so logs never include a password. */
export function databaseHost(connectionString: string): string {
  const normalized = connectionString.replace(/^postgres(ql)?:\/\//, 'http://')
  return new URL(normalized).host
}

export function executionMode(argv: readonly string[]): 'dry-run' | 'execute' {
  return argv.includes('--execute') ? 'execute' : 'dry-run'
}

export function assertNotAutomated(): void {
  if (process.env.VERCEL || process.env.CI || process.env.GITHUB_ACTIONS) {
    throw new Error('Refusing to copy reviews from Vercel or CI. Run the script by hand.')
  }
}
