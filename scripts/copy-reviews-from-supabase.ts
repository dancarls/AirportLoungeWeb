#!/usr/bin/env node
/**
 * Copy reviews, profiles, and the user fields those rows reference from
 * Supabase project ixgbdmrembkrpbkjhtfi into the database named by DATABASE_URL.
 *
 * Dry-run is the default. Nothing is written unless you pass --execute.
 * The script refuses to start when VERCEL, CI, or GITHUB_ACTIONS is set, so
 * a deploy or an automated agent cannot run it. Do not point it at production
 * until you have read the dry-run counts and you mean to write.
 *
 * Order, once you are ready:
 *   1. Dry-run and read the counts.
 *   2. Run again with --execute. It is safe to repeat: rows upsert on their
 *      existing ids, and passwords are never copied.
 *   3. Deploy the app change that reads and writes reviews through Postgres.
 *   4. Open a lounge page and an account review. Confirm the copied rows.
 *   5. Only then remove Supabase variables that are no longer referenced.
 *
 * Required environment (shell or .env.local, never committed):
 *   DATABASE_URL
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SECRET_KEY or SUPABASE_SERVICE_KEY
 *
 *   node --experimental-strip-types scripts/copy-reviews-from-supabase.ts
 *   node --experimental-strip-types scripts/copy-reviews-from-supabase.ts --execute
 */

import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import {
  applyReviewCopy,
  assertNotAutomated,
  databaseHost,
  executionMode,
  type CopyProfile,
  type CopyReview,
  type CopyUser,
} from '../lib/review-copy.ts'

function required(name: string, value: string | undefined): string {
  if (!value) {
    console.error(`Missing ${name}`)
    process.exit(1)
  }
  return value
}

async function fetchAll<T>(
  load: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const page = 1000
  const rows: T[] = []
  for (let from = 0; ; from += page) {
    const { data, error } = await load(from, from + page - 1)
    if (error) throw new Error(error.message)
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < page) return rows
  }
}

async function main() {
  assertNotAutomated()
  const execute = executionMode(process.argv.slice(2)) === 'execute'
  const databaseUrl = required('DATABASE_URL', process.env.DATABASE_URL)
  const supabaseUrl = required('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL)
  const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!serviceKey) {
    console.error('Missing SUPABASE_SECRET_KEY or SUPABASE_SERVICE_KEY')
    process.exit(1)
  }

  const host = databaseHost(databaseUrl)
  console.log(`${execute ? 'execute' : 'dry-run'} destination host ${host}`)

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const profiles = await fetchAll<CopyProfile>((from, to) =>
    supabase.from('profiles').select('id, display_name, avatar_url, home_airport, bio, created_at, updated_at').order('id').range(from, to),
  )
  const reviews = await fetchAll<CopyReview>((from, to) =>
    supabase.from('reviews').select('id, lounge_id, user_id, title, body, overall_rating, food_rating, cleanliness_rating, staff_rating, wifi_rating, visit_date, visit_type, access_method, pros, cons, would_return, helpful_count, is_verified, created_at, updated_at').order('id').range(from, to),
  )

  const users: CopyUser[] = []
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error(error.message)
    for (const user of data.users) {
      users.push({
        id: user.id,
        aud: user.aud,
        role: user.role,
        email: user.email ?? null,
        email_confirmed_at: user.email_confirmed_at ?? null,
        raw_app_meta_data: user.app_metadata ?? null,
        raw_user_meta_data: user.user_metadata ?? null,
        created_at: user.created_at,
        updated_at: user.updated_at ?? null,
        last_sign_in_at: user.last_sign_in_at ?? null,
        is_anonymous: user.is_anonymous ?? false,
        is_sso_user: user.is_sso_user ?? false,
      })
    }
    if (data.users.length < 1000) break
  }

  const known = new Set(users.map(user => user.id))
  for (const id of [...profiles.map(profile => profile.id), ...reviews.map(review => review.user_id)]) {
    if (!known.has(id)) {
      known.add(id)
      users.push({ id, aud: 'authenticated', role: 'authenticated' })
    }
  }

  const sql = postgres(databaseUrl, { max: 1, prepare: false, ssl: 'require' })
  try {
    const report = await applyReviewCopy(sql, { users, profiles, reviews }, execute)
    console.log(JSON.stringify({
      mode: execute ? 'execute' : 'dry-run',
      host,
      source: report.source,
      destinationBefore: report.destinationBefore,
      wrote: report.wrote,
    }))
  } finally {
    await sql.end({ timeout: 5 })
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : 'copy failed')
  process.exit(1)
})
