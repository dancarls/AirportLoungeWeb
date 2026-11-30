import bcrypt from 'bcryptjs'

/** Supabase Auth stores bcrypt hashes ($2a$). bcryptjs verifies those without a reset. */
export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10)
}

export function verifyPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) return Promise.resolve(false)
  return bcrypt.compare(password, hash)
}
