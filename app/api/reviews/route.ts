import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { displayNameForUser, parseReviewInput } from '@/lib/review-input'
import { findLoungeForReview, saveReview } from '@/lib/reviews'

interface PgError extends Error {
  code?: string
}

const USER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !USER_ID_RE.test(user.id)) {
    return NextResponse.json({ error: 'Sign in to review.' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid review.' }, { status: 400 })
  }

  const parsed = parseReviewInput(body)
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 })
  }

  const target = await findLoungeForReview(parsed.value.loungeId)
  if (!target) {
    return NextResponse.json({ error: 'That lounge could not be found.' }, { status: 404 })
  }

  try {
    await saveReview({
      id: user.id,
      email: user.email ?? null,
      displayName: displayNameForUser(user),
    }, parsed.value)
  } catch (err) {
    const pgErr = err as PgError
    console.error('review save failed', { code: pgErr.code })
    if (pgErr.code === '23503') {
      return NextResponse.json({ error: 'That lounge could not be found.' }, { status: 404 })
    }
    if (pgErr.code === '23514') {
      return NextResponse.json({ error: 'That review is not valid.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Could not save that review. Please try again.' }, { status: 500 })
  }

  revalidatePath(`/airports/${target.iata}/lounges/${target.slug}`)
  revalidatePath('/account')
  return NextResponse.json({ ok: true })
}
