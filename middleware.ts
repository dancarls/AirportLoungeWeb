import { getToken } from 'next-auth/jwt'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  const token = await getToken({ req: request, secret: process.env.AUTH_SECRET })

  // Lounge layout kill-switch (?v=v1 / ?v=v2) is rewritten to a dynamic
  // preview route so the public lounge URL can stay ISR-cached.
  const layout = request.nextUrl.searchParams.get('v')
  if (
    (layout === 'v1' || layout === 'v2') &&
    /^\/airports\/[^/]+\/lounges\/[^/]+$/.test(request.nextUrl.pathname)
  ) {
    const url = request.nextUrl.clone()
    url.pathname = `${request.nextUrl.pathname}/preview`
    return NextResponse.rewrite(url)
  }

  if (!token && request.nextUrl.pathname.startsWith('/account')) {
    const url = request.nextUrl.clone()
    url.pathname = '/auth/login'
    url.searchParams.set('redirectTo', request.nextUrl.pathname)
    return NextResponse.redirect(url)
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
