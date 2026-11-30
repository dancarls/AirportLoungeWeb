import type { Sql } from 'postgres'

/**
 * Copy Supabase Auth users onto the VPS `auth.users` table.
 *
 * Password hashes are bcrypt (`$2a$` / `$2b$`) and only exist in the Supabase
 * Postgres database, not in the Auth admin HTTP API. Pass `SUPABASE_DB_URL`
 * to copy `encrypted_password` so existing passwords keep working. Without
 * that URL the script still copies ids and emails, and those people need a
 * new password. This app has no OAuth buttons; a user with a null hash cannot
 * sign in until a password is set.
 *
 * Tokens, recovery secrets, and phone-change secrets are never copied.
 */

export interface MigratedUser {
  id: string
  email?: string | null
  encrypted_password?: string | null
  aud?: string | null
  role?: string | null
  raw_app_meta_data?: unknown
  raw_user_meta_data?: unknown
  email_confirmed_at?: string | null
  created_at?: string | null
  updated_at?: string | null
  last_sign_in_at?: string | null
  is_anonymous?: boolean | null
  is_sso_user?: boolean | null
}

export interface AuthMigrationReport {
  execute: boolean
  source: number
  withPassword: number
  withoutPassword: number
  wrote: boolean
}

function jsonOrNull(value: unknown): string | null {
  if (value == null) return null
  return JSON.stringify(value)
}

export async function applyAuthUsers(
  sql: Sql,
  users: MigratedUser[],
  execute: boolean,
): Promise<AuthMigrationReport> {
  const withPassword = users.filter(user => !!user.encrypted_password).length
  const report: AuthMigrationReport = {
    execute,
    source: users.length,
    withPassword,
    withoutPassword: users.length - withPassword,
    wrote: false,
  }
  if (!execute) return report

  await sql.begin(async (tx) => {
    for (const user of users) {
      await tx`
        INSERT INTO auth.users (
          id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data,
          created_at, updated_at, last_sign_in_at,
          is_anonymous, is_sso_user
        ) VALUES (
          ${user.id},
          ${user.aud ?? 'authenticated'},
          ${user.role ?? 'authenticated'},
          ${user.email ?? null},
          ${user.encrypted_password ?? null},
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
          email = COALESCE(EXCLUDED.email, auth.users.email),
          encrypted_password = COALESCE(EXCLUDED.encrypted_password, auth.users.encrypted_password),
          email_confirmed_at = COALESCE(EXCLUDED.email_confirmed_at, auth.users.email_confirmed_at),
          raw_app_meta_data = COALESCE(EXCLUDED.raw_app_meta_data, auth.users.raw_app_meta_data),
          raw_user_meta_data = COALESCE(EXCLUDED.raw_user_meta_data, auth.users.raw_user_meta_data),
          last_sign_in_at = COALESCE(EXCLUDED.last_sign_in_at, auth.users.last_sign_in_at),
          is_anonymous = EXCLUDED.is_anonymous,
          is_sso_user = EXCLUDED.is_sso_user,
          updated_at = COALESCE(EXCLUDED.updated_at, NOW())
      `
    }
  })
  report.wrote = true
  return report
}
