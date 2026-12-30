import type { NextConfig } from 'next'
import { withSentryConfig } from '@sentry/nextjs'

// Airports that appear as a lounge-slug suffix. Kept in sync with the
// directory, plus YHZ which already has a short URL below.
const LOUNGE_IATAS = [
  'YEG', 'YHZ', 'YOW', 'YQB', 'YQR', 'YTZ', 'YUL', 'YVR', 'YWG', 'YXE', 'YYC', 'YYT', 'YYZ',
] as const

function iataOtherThan(code: string): string {
  const letters = code.split('').map((letter) => `[${letter}${letter.toLowerCase()}]`).join('')
  return `(?!${letters})[^/]+`
}

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
]

const nextConfig: NextConfig = {
  async headers() {
    return [
      // `/:path*` matches nested routes; `/` is listed separately so the
      // homepage is covered on every Next 15 path-matcher.
      { source: '/', headers: securityHeaders },
      { source: '/:path*', headers: securityHeaders },
    ]
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'cdn.airportlounges.ca',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
    ],
  },
  async redirects() {
    return [
      // Short IATA code URLs → airport pages
      { source: '/yvr', destination: '/airports/YVR', permanent: true },
      { source: '/yyz', destination: '/airports/YYZ', permanent: true },
      { source: '/yyc', destination: '/airports/YYC', permanent: true },
      { source: '/yul', destination: '/airports/YUL', permanent: true },
      { source: '/yeg', destination: '/airports/YEG', permanent: true },
      { source: '/yow', destination: '/airports/YOW', permanent: true },
      { source: '/ywg', destination: '/airports/YWG', permanent: true },
      { source: '/yyt', destination: '/airports/YYT', permanent: true },
      { source: '/yhz', destination: '/airports/YHZ', permanent: true },
      { source: '/ytz', destination: '/airports/YTZ', permanent: true },
      { source: '/yxe', destination: '/airports/YXE', permanent: true },
      { source: '/yqr', destination: '/airports/YQR', permanent: true },
      { source: '/yqb', destination: '/airports/YQB', permanent: true },
      // City name shortcuts
      { source: '/vancouver',   destination: '/airports/YVR', permanent: true },
      { source: '/toronto',     destination: '/airports/YYZ', permanent: true },
      { source: '/calgary',     destination: '/airports/YYC', permanent: true },
      { source: '/montreal',    destination: '/airports/YUL', permanent: true },
      { source: '/edmonton',    destination: '/airports/YEG', permanent: true },
      { source: '/ottawa',      destination: '/airports/YOW', permanent: true },
      { source: '/winnipeg',    destination: '/airports/YWG', permanent: true },
      { source: '/halifax',     destination: '/airports/YHZ', permanent: true },
      { source: '/stjohns',     destination: '/airports/YYT', permanent: true },
      { source: '/saskatoon',   destination: '/airports/YXE', permanent: true },
      { source: '/regina',      destination: '/airports/YQR', permanent: true },
      { source: '/quebec-city', destination: '/airports/YQB', permanent: true },
      { source: '/quebeccity',  destination: '/airports/YQB', permanent: true },
      // Blog-slug rescues — variants used in early emails, older sitemaps,
      // Pending-Tasks docs, or plausible mis-typings from external sources.
      // Every entry maps a plausible-but-wrong slug to the canonical post so
      // GSC's Not-found (404) count stays clean.
      { source: '/blog/priority-pass-canada',                 destination: '/blog/priority-pass-lounges-canada',            permanent: true },
      { source: '/blog/priority-pass-lounges',                destination: '/blog/priority-pass-lounges-canada',            permanent: true },
      { source: '/blog/amex-platinum-canada-lounge-access',   destination: '/blog/amex-platinum-airport-lounge-access-canada', permanent: true },
      { source: '/blog/amex-platinum-lounge-access',          destination: '/blog/amex-platinum-airport-lounge-access-canada', permanent: true },
      { source: '/blog/amex-platinum-canada',                 destination: '/blog/amex-platinum-airport-lounge-access-canada', permanent: true },
      { source: '/blog/aeroplan-cards-lounge-access-compared',destination: '/blog/best-aeroplan-credit-card-airport-lounge-access', permanent: true },
      { source: '/blog/aeroplan-cards-compared',              destination: '/blog/best-aeroplan-credit-card-airport-lounge-access', permanent: true },
      { source: '/blog/best-aeroplan-card',                   destination: '/blog/best-aeroplan-credit-card-airport-lounge-access', permanent: true },
      { source: '/blog/guest-fees-canadian-lounges',          destination: '/blog/airport-lounge-guest-fees-canada',        permanent: true },
      { source: '/blog/canadian-airport-lounge-guest-fees',   destination: '/blog/airport-lounge-guest-fees-canada',        permanent: true },
      { source: '/blog/sleep-pods-canadian-airports',         destination: '/blog/canadian-airport-lounges-sleep-pods',     permanent: true },
      { source: '/blog/sleep-pods',                           destination: '/blog/canadian-airport-lounges-sleep-pods',     permanent: true },
      { source: '/blog/shower-access-canadian-airports',      destination: '/blog/canadian-airport-lounges-shower-access',  permanent: true },
      { source: '/blog/canadian-lounges-showers',             destination: '/blog/canadian-airport-lounges-shower-access',  permanent: true },
      { source: '/blog/remote-work-lounges',                  destination: '/blog/best-airport-lounges-remote-work-canada', permanent: true },
      { source: '/blog/best-lounges-remote-work',             destination: '/blog/best-airport-lounges-remote-work-canada', permanent: true },
      // Leftover printable duplicate of the Priority Pass blog post. It was
      // indexable and self-canonical, and it is not in the sitemap.
      { source: '/guides/priority-pass-canada-2026', destination: '/blog/priority-pass-lounges-canada', statusCode: 301 },
      // /contact has never had a page. About is the contact surface.
      { source: '/contact', destination: '/about', statusCode: 301 },
      { source: '/contact-us', destination: '/about', statusCode: 301 },
      // No /guides index. The printable guide above stays the more specific rule.
      { source: '/guides', destination: '/blog', statusCode: 301 },
      { source: '/login', destination: '/auth/login', statusCode: 301 },
      { source: '/signin', destination: '/auth/login', statusCode: 301 },
      // /fr itself has no page. French hubs are /fr/blog and
      // /fr/airports/{YUL,YYZ,YVR}, so this does not send /fr to /.
      { source: '/fr', destination: '/fr/blog', statusCode: 301 },
      // Retired Plaza Premium slugs from early guides. Listed before the
      // suffix rules so a wrong airport in the path still lands on the
      // current lounge in one hop. statusCode 301 — `permanent: true` is 308.
      { source: '/airports/:iata/lounges/plaza-premium-pier-b-yvr', destination: '/airports/YVR/lounges/plaza-premium-domestic-yvr', statusCode: 301 },
      { source: '/airports/:iata/lounges/plaza-premium-pier-c-yvr', destination: '/airports/YVR/lounges/plaza-premium-domestic-pier-c-yvr', statusCode: 301 },
      { source: '/airports/:iata/lounges/plaza-premium-pier-e-yvr', destination: '/airports/YVR/lounges/plaza-premium-us-yvr', statusCode: 301 },
      { source: '/airports/:iata/lounges/plaza-premium-international-24h-yvr', destination: '/airports/YVR/lounges/plaza-premium-international-yvr', statusCode: 301 },
      { source: '/airports/:iata/lounges/plaza-premium-landmark-yyz', destination: '/airports/YYZ/lounges/plaza-premium-international-t3-yyz', statusCode: 301 },
      // Lounge slugs that end in an airport code are that airport's page.
      // A different IATA in the path used to 200 and self-canonical
      // (the French YUL hub linked all 13 YVR lounges this way). statusCode
      // 301 is explicit — `permanent: true` on this Next version is 308.
      // The negative lookahead leaves the correct airport, including
      // lowercase, on the page. Slugs that do not end in the code
      // (yyc-quiet-space, aspire-lounge-yyc-international) are handled in
      // the lounge page lookup.
      ...LOUNGE_IATAS.map((code) => ({
        source: `/airports/:iata(${iataOtherThan(code)})/lounges/:slug(.+-${code.toLowerCase()})`,
        destination: `/airports/${code}/lounges/:slug`,
        statusCode: 301 as const,
      })),
    ]
  },
}

// Wrap with Sentry only when a DSN is configured — keeps local dev fast.
export default process.env.NEXT_PUBLIC_SENTRY_DSN
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: !process.env.CI,
      widenClientFileUpload: true,
      disableLogger: true,
      automaticVercelMonitors: true,
      sourcemaps: { disable: false },
    })
  : nextConfig
