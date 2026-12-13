/**
 * Path a lounge URL should permanently move to when the airport in the path
 * is not the lounge's airport. Null when the URL is already that airport,
 * or when the pieces are not safe to place in a Location header.
 *
 * Slugs are unique. The page lookup uses this so `/airports/YUL/lounges/…-yvr`
 * cannot 200 with a canonical that repeats the wrong airport.
 */
const IATA = /^[A-Za-z0-9]{3}$/
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// Same airports as LOUNGE_IATAS in next.config.ts. Those edge rules already
// 301 a slug that ends in one of these codes. The page must not redirect
// them again: if the database airport ever disagreed with the suffix, the
// two redirects would chase each other.
const EDGE_SUFFIX = /-(yeg|yhz|yow|yqb|yqr|ytz|yul|yvr|ywg|yxe|yyc|yyt|yyz)$/

export function loungeCanonicalPath(
  requestedIata: string,
  actualIata: string | null | undefined,
  slug: string,
): string | null {
  if (!actualIata || !IATA.test(actualIata) || !SLUG.test(slug)) return null
  const actual = actualIata.toUpperCase()
  if (requestedIata.toUpperCase() === actual) return null
  return `/airports/${actual}/lounges/${slug}`
}

/**
 * Airport page for a lounge URL whose slug is not in the directory.
 * Null when the airport code is not safe to put in a Location header.
 * The page still checks that the airport exists before redirecting.
 */
export function unknownLoungeAirportPath(requestedIata: string): string | null {
  if (!IATA.test(requestedIata)) return null
  return `/airports/${requestedIata.toUpperCase()}`
}

/** Redirect issued from the lounge page. Null when the edge rules own it. */
export function loungePageRedirect(
  requestedIata: string,
  actualIata: string | null | undefined,
  slug: string,
): string | null {
  if (EDGE_SUFFIX.test(slug)) return null
  return loungeCanonicalPath(requestedIata, actualIata, slug)
}
