import { NextResponse } from 'next/server'

/** Old Supabase confirmation links land here. Sign-in no longer uses them. */
export function GET(req: Request) {
  const url = new URL('/auth/login', req.url)
  url.searchParams.set('notice', 'Sign in with your password. Email confirmation links are no longer used.')
  return NextResponse.redirect(url)
}
