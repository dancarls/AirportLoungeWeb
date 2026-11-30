import 'server-only'
import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'

export class DuplicateEmailError extends Error {
  constructor() {
    super('An account with that email already exists.')
    this.name = 'DuplicateEmailError'
  }
}

export interface AuthAccount {
  id: string
  email: string
  encrypted_password: string | null
  display_name: string | null
}

export async function findAccountByEmail(email: string): Promise<AuthAccount | null> {
  const normalized = email.trim().toLowerCase()
  const rows = await db<AuthAccount[]>`
    SELECT u.id, u.email, u.encrypted_password,
           p.display_name
    FROM auth.users u
    LEFT JOIN profiles p ON p.id = u.id
    WHERE lower(u.email) = ${normalized}
    LIMIT 1
  `
  return rows[0] ?? null
}

export async function createAccount(input: {
  email: string
  password: string
  name: string
}): Promise<{ id: string; email: string }> {
  const email = input.email.trim().toLowerCase()
  const name = input.name.trim().slice(0, 80)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email.')
  }
  if (input.password.length < 8) {
    throw new Error('Password must be at least 8 characters.')
  }
  const existing = await findAccountByEmail(email)
  if (existing) throw new DuplicateEmailError()

  const passwordHash = await hashPassword(input.password)
  const meta = JSON.stringify({ name })
  const rows = await db<Array<{ id: string }>>`
    INSERT INTO auth.users (
      id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_user_meta_data, created_at, updated_at, is_anonymous, is_sso_user
    ) VALUES (
      gen_random_uuid(),
      'authenticated',
      'authenticated',
      ${email},
      ${passwordHash},
      NOW(),
      ${meta}::jsonb,
      NOW(),
      NOW(),
      false,
      false
    )
    RETURNING id
  `
  const id = rows[0]?.id
  if (!id) throw new Error('Could not create that account.')
  await db`
    INSERT INTO profiles (id, display_name)
    VALUES (${id}, ${name || null})
    ON CONFLICT (id) DO UPDATE
    SET display_name = COALESCE(NULLIF(profiles.display_name, ''), EXCLUDED.display_name),
        updated_at = NOW()
  `
  return { id, email }
}
