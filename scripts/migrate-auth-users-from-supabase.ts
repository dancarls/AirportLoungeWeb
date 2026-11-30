#!/usr/bin/env node
/**
 * Copy Supabase Auth users into the VPS `auth.users` table.
 *
 * Dry-run unless --execute. Refuses to start when VERCEL, CI, or
 * GITHUB_ACTIONS is set. Do not run this from an agent or a deploy.
 *
 * Password hashes are bcrypt and are NOT returned by the Auth admin API.
 * Set SUPABASE_DB_URL to the Supabase Postgres URI (session mode) to copy
 * encrypted_password. Existing passwords then keep working. Without that
 * URI, emails and ids are copied and those accounts need a new password.
 * There is no OAuth provider in this app. Null hashes cannot sign in.
 *
 *   node --experimental-strip-types scripts/migrate-auth-users-from-supabase.ts
 *   node --experimental-strip-types scripts/migrate-auth-users-from-supabase.ts --execute
 *
 * Environment:
 *   DATABASE_URL
 *   SUPABASE_DB_URL          preferred, includes password hashes
 *   NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY or SUPABASE_SERVICE_KEY
 *                            fallback when SUPABASE_DB_URL is unset (no hashes)
 */

import postgres from 'postgres'
import { applyAuthUsers, type MigratedUser } from '../lib/auth-migrate.ts'
import { assertNotAutomated, databaseHost, executionMode } from '../lib/review-copy.ts'

const USER_SQL = `
  SELECT id, email, encrypted_password, aud, role,
         raw_app_meta_data, raw_user_meta_data,
         email_confirmed_at, created_at, updated_at, last_sign_in_at,
         is_anonymous, is_sso_user
  FROM auth.users
  ORDER BY created_at NULLS LAST, id
`

async function fromDatabase(url: string): Promise<MigratedUser[]> {
  const sql = postgres(url, { max: 1, prepare: false, ssl: 'require' })
  try {
    return await sql.unsafe(USER_SQL)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

async function fromAdminApi(): Promise<MigratedUser[]> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('Set SUPABASE_DB_URL, or NEXT_PUBLIC_SUPABASE_URL plus a service key.')
  }
  const users: MigratedUser[] = []
  for (let page = 1; ; page += 1) {
    const res = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=1000`, {
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
    })
    if (!res.ok) throw new Error(`Auth admin list failed (${res.status})`)
    const body = await res.json() as { users?: Array<Record<string, unknown>> }
    const batch = body.users ?? []
    for (const user of batch) {
      if (typeof user.id !== 'string') continue
      users.push({
        id: user.id,
        email: typeof user.email === 'string' ? user.email : null,
        encrypted_password: null,
        aud: typeof user.aud === 'string' ? user.aud : 'authenticated',
        role: typeof user.role === 'string' ? user.role : 'authenticated',
        raw_app_meta_data: user.app_metadata ?? null,
        raw_user_meta_data: user.user_metadata ?? null,
        email_confirmed_at: typeof user.email_confirmed_at === 'string' ? user.email_confirmed_at : null,
        created_at: typeof user.created_at === 'string' ? user.created_at : null,
        updated_at: typeof user.updated_at === 'string' ? user.updated_at : null,
        last_sign_in_at: typeof user.last_sign_in_at === 'string' ? user.last_sign_in_at : null,
        is_anonymous: user.is_anonymous === true,
        is_sso_user: user.is_sso_user === true,
      })
    }
    if (batch.length < 1000) break
  }
  console.log('No SUPABASE_DB_URL. Password hashes were not copied. Those accounts need a new password.')
  return users
}

async function main() {
  assertNotAutomated()
  const execute = executionMode(process.argv.slice(2)) === 'execute'
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('Missing DATABASE_URL')
    process.exit(1)
  }
  const users = process.env.SUPABASE_DB_URL
    ? await fromDatabase(process.env.SUPABASE_DB_URL)
    : await fromAdminApi()
  const sql = postgres(databaseUrl, { max: 1, prepare: false, ssl: 'require' })
  try {
    const report = await applyAuthUsers(sql, users, execute)
    console.log(JSON.stringify({
      mode: execute ? 'execute' : 'dry-run',
      host: databaseHost(databaseUrl),
      source: report.source,
      withPassword: report.withPassword,
      withoutPassword: report.withoutPassword,
      wrote: report.wrote,
    }))
  } finally {
    await sql.end({ timeout: 5 })
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : 'auth migration failed')
  process.exit(1)
})
