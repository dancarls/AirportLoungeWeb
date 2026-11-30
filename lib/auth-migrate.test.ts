import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyAuthUsers } from './auth-migrate.ts'
import { hashPassword, verifyPassword } from './password.ts'

test('auth user copy keeps bcrypt hashes and does not wipe them', { skip: !process.env.REVIEW_TEST_DATABASE_URL }, async () => {
  const postgres = (await import('postgres')).default
  const sql = postgres(process.env.REVIEW_TEST_DATABASE_URL!, { max: 1, prepare: false })
  const id = '66666666-6666-4666-8666-666666666666'
  const hash = await hashPassword('correct horse')
  try {
    await sql`CREATE SCHEMA IF NOT EXISTS auth`
    await sql`DROP TABLE IF EXISTS profiles CASCADE`
    await sql`DROP TABLE IF EXISTS auth.users CASCADE`
    await sql`
      CREATE TABLE auth.users (
        id uuid PRIMARY KEY,
        aud varchar,
        role varchar,
        email varchar,
        encrypted_password varchar,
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
    const dry = await applyAuthUsers(sql, [{
      id,
      email: 'ada@example.com',
      encrypted_password: hash,
      raw_user_meta_data: { name: 'Ada' },
    }], false)
    assert.equal(dry.wrote, false)
    assert.equal(dry.withPassword, 1)

    await applyAuthUsers(sql, [{
      id,
      email: 'ada@example.com',
      encrypted_password: hash,
    }], true)
    await applyAuthUsers(sql, [{
      id,
      email: 'ada@example.com',
      encrypted_password: null,
    }], true)

    const [row] = await sql<Array<{ email: string; encrypted_password: string }>>`
      SELECT email, encrypted_password FROM auth.users WHERE id = ${id}
    `
    assert.equal(row.email, 'ada@example.com')
    assert.equal(row.encrypted_password, hash)
    assert.equal(await verifyPassword('correct horse', hash), true)
  } finally {
    await sql.end({ timeout: 5 })
  }
})
