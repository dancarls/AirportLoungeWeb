import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import {
  checkPath,
  extractLinks,
  formatIssues,
  indexAppRoutes,
  issuesInSource,
  loadLoungeDirectory,
  parseSlugFields,
  scanRepository,
  toInternalPath,
  type LinkCheckContext,
} from './internal-link-check.ts'

const root = path.resolve(import.meta.dirname, '..')
const tree = indexAppRoutes(path.join(root, 'app'))

function context(overrides: Partial<LinkCheckContext> = {}): LinkCheckContext {
  return {
    airports: new Set(['YHZ', 'YUL', 'YVR', 'YYZ']),
    lounges: new Map([
      ['skyteam-lounge-yvr', 'YVR'],
      ['national-bank-lounge-yul', 'YUL'],
    ]),
    blogSlugs: new Set(['priority-pass-lounges-canada']),
    frenchBlogSlugs: new Set(['best-credit-card-montreal-yul-airport-lounge-access']),
    collectionSlugs: new Set(['with-showers']),
    redirects: new Set(['/blog/priority-pass-canada', '/contact', '/yvr']),
    ...overrides,
  }
}

test('ignores external, affiliate, hash, mail, and asset links', () => {
  assert.equal(toInternalPath('https://www.finlywealth.com/credit-cards/reviews/amex-platinum'), null)
  assert.equal(toInternalPath('mailto:hello@airportlounges.ca'), null)
  assert.equal(toInternalPath('#overview'), null)
  assert.equal(toInternalPath('/blog/hero.png'), null)
  assert.equal(toInternalPath('https://cdn.airportlounges.ca/airports/yvr/hero.jpg'), null)
})

test('keeps site links and strips query, hash, and trailing slash', () => {
  assert.equal(toInternalPath('/lounges?access=Priority+Pass'), '/lounges')
  assert.equal(toInternalPath('/about#sourcing'), '/about')
  assert.equal(toInternalPath('https://www.airportlounges.ca/airports/YVR/'), '/airports/YVR')
  assert.equal(toInternalPath('https://airportlounges.ca/fr/blog'), '/fr/blog')
})

test('extracts html, object, and markdown links with line numbers', () => {
  const source = [
    '<p><a href="/airports/YUL/lounges/skyteam-lounge-yvr">bad</a></p>',
    "const item = { href: '/airports/YVR' }",
    '[guide](/blog/missing-post)',
    '<a href="https://www.finlywealth.com/credit-cards/reviews/amex-platinum">card</a>',
  ].join('\n')
  const links = extractLinks(source).sort((a, b) => a.line - b.line)
  assert.deepEqual(links, [
    { href: '/airports/YUL/lounges/skyteam-lounge-yvr', line: 1 },
    { href: '/airports/YVR', line: 2 },
    { href: '/blog/missing-post', line: 3 },
    { href: 'https://www.finlywealth.com/credit-cards/reviews/amex-platinum', line: 4 },
  ])
})

test('slug fields ignore the type declaration', () => {
  const slugs = parseSlugFields("export interface Post {\n  slug: string\n}\nconst post = {\n  slug: 'real-post',\n}\n")
  assert.deepEqual([...slugs], ['real-post'])
})

test('a guessed lounge slug fails', () => {
  const message = checkPath('/airports/YVR/lounges/plaza-premium-lounge-yvr', tree, context())
  assert.equal(message, 'lounge slug "plaza-premium-lounge-yvr" does not exist')
})

test('a lounge URL with the wrong airport fails, including the French hub case', () => {
  const source = '<a href="/airports/YUL/lounges/skyteam-lounge-yvr">Salon SkyTeam</a>\n'
  const issues = issuesInSource('app/fr/airports/YUL/page.tsx', source, tree, context())
  assert.equal(issues.length, 1)
  assert.equal(issues[0].line, 1)
  assert.equal(issues[0].message, 'lounge "skyteam-lounge-yvr" is at YVR, not YUL')
})

test('runtime interpolations are not literal slugs', () => {
  const popup = '<a href="/airports/${airport.iata_code}/lounges/${lounge.slug}">View</a>\n'
  assert.deepEqual(issuesInSource('components/TerminalMapSection.tsx', popup, tree, context()), [])
  const hardcodedAirport = '<a href="/airports/ZZZ/lounges/${lounge.slug}">View</a>\n'
  const issues = issuesInSource('components/TerminalMapSection.tsx', hardcodedAirport, tree, context())
  assert.equal(issues.length, 1)
  assert.equal(issues[0].message, 'airport code "ZZZ" does not exist')
})

test('lowercase airport codes are accepted when they match the lounge', () => {
  assert.equal(checkPath('/airports/yvr/lounges/skyteam-lounge-yvr', tree, context()), null)
})

test('an unknown airport code fails', () => {
  assert.equal(checkPath('/airports/ZZZ', tree, context()), 'airport code "ZZZ" does not exist')
})

test('a path with no page fails, and a redirect source does not', () => {
  assert.equal(checkPath('/guides/not-a-guide', tree, context()), 'internal route does not exist: /guides/not-a-guide')
  assert.equal(checkPath('/blog/priority-pass-canada', tree, context()), null)
  assert.equal(checkPath('/contact', tree, context()), null)
  assert.equal(checkPath('/about', tree, context()), null)
})

test('blog, french blog, and collection slugs are checked', () => {
  assert.equal(checkPath('/blog/priority-pass-lounges-canada', tree, context()), null)
  assert.equal(checkPath('/blog/not-a-post', tree, context()), 'blog post "not-a-post" does not exist')
  assert.equal(
    checkPath('/fr/blog/best-credit-card-montreal-yul-airport-lounge-access', tree, context()),
    null,
  )
  assert.equal(checkPath('/fr/blog/not-a-post', tree, context()), 'French blog post "not-a-post" does not exist')
  assert.equal(checkPath('/lounges/with-showers', tree, context()), null)
  assert.equal(checkPath('/lounges/not-a-collection', tree, context()), 'lounge collection "not-a-collection" does not exist')
})

test('a real airport without a French hub is a missing route', () => {
  assert.equal(checkPath('/airports/YHZ', tree, context()), null)
  assert.equal(checkPath('/fr/airports/YUL', tree, context()), null)
  assert.equal(checkPath('/fr/airports/YHZ', tree, context()), 'internal route does not exist: /fr/airports/YHZ')
})

test('the directory rejects a duplicate slug and a YVR lounge placed under YUL', () => {
  assert.throws(
    () => loadLoungeDirectory({
      airports: ['YVR'],
      lounges: [
        { slug: 'skyteam-lounge-yvr', iata: 'YVR' },
        { slug: 'skyteam-lounge-yvr', iata: 'YVR' },
      ],
    }),
    /listed twice/,
  )
  const result = scanRepository(root)
  const directory = loadLoungeDirectory(
    JSON.parse(readFileSync(path.join(root, 'data/lounge-directory.json'), 'utf8')),
  )
  assert.equal(directory.lounges.get('skyteam-lounge-yvr'), 'YVR')
  assert.equal(directory.lounges.get('national-bank-lounge-yul'), 'YUL')
  assert.equal(directory.lounges.has('plaza-premium-lounge-yvr'), false)
  assert.equal(
    checkPath('/airports/YUL/lounges/skyteam-lounge-yvr', tree, {
      ...context(),
      airports: directory.airports,
      lounges: directory.lounges,
    }),
    'lounge "skyteam-lounge-yvr" is at YVR, not YUL',
  )
  assert.deepEqual(result.issues, [], formatIssues(result.issues))
})
