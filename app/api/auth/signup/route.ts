import { NextRequest, NextResponse } from 'next/server'
import { DuplicateEmailError, createAccount } from '@/lib/users'

function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  const host = req.headers.get('host')
  if (!origin || !host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 403 })
  }
  let body: { email?: unknown; password?: unknown; name?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }
  const email = typeof body.email === 'string' ? body.email : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const name = typeof body.name === 'string' ? body.name : ''
  try {
    await createAccount({ email, password, name })
  } catch (err) {
    if (err instanceof DuplicateEmailError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    const message = err instanceof Error ? err.message : 'Could not create that account.'
    const status = message.startsWith('Enter') || message.startsWith('Password') ? 400 : 500
    if (status === 500) console.error('signup failed')
    return NextResponse.json({ error: status === 400 ? message : 'Could not create that account.' }, { status })
  }
  return NextResponse.json({ ok: true })
}
