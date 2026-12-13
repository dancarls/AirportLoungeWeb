import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * Checks internal links in published content against the app router and the
 * offline lounge directory. Lounge rows live in Postgres; this module never
 * connects to it. `data/lounge-directory.json` is the active directory
 * (slug + airport) so the check can run in CI and `next build` with no
 * database and no secrets.
 */

export type LinkIssue = {
  file: string
  line: number
  href: string
  message: string
}

export type ScanResult = {
  issues: LinkIssue[]
  files: number
  links: number
}

export type LinkCheckContext = {
  airports: Set<string>
  lounges: Map<string, string>
  blogSlugs: Set<string>
  frenchBlogSlugs: Set<string>
  collectionSlugs: Set<string>
  redirects: Set<string>
}

type RouteNode = {
  endpoint: boolean
  staticChildren: Map<string, RouteNode>
  dynamic: { name: string; node: RouteNode } | null
}

const CONTENT_DIRS = ['app', 'components', 'lib', 'content']
const CONTENT_EXT = new Set(['.ts', '.tsx', '.md', '.mdx'])
const ASSET = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|eot|mp4|webm|pdf)$/i
const DYNAMIC = '__dyn__'
const INTERNAL_ORIGIN = /^https?:\/\/(?:www\.)?airportlounges\.ca(?=[/#?]|$)/i
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const METADATA: Record<string, string> = {
  'robots.ts': 'robots.txt',
  'robots.js': 'robots.txt',
  'sitemap.ts': 'sitemap.xml',
  'sitemap.js': 'sitemap.xml',
  'manifest.ts': 'manifest.webmanifest',
  'manifest.js': 'manifest.webmanifest',
}

function emptyNode(): RouteNode {
  return { endpoint: false, staticChildren: new Map(), dynamic: null }
}

function lineAt(source: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) line++
  }
  return line
}

/** Root-relative path, or null when the value is not an internal page link. */
export function toInternalPath(raw: string): string | null {
  let href = raw.trim().replace(/&amp;/g, '&')
  if (!href) return null
  if (/^(?:#|mailto:|tel:|sms:|javascript:)/i.test(href)) return null
  if (href.startsWith('//')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    if (!INTERNAL_ORIGIN.test(href)) return null
    href = href.replace(INTERNAL_ORIGIN, '')
  } else if (!href.startsWith('/')) {
    return null
  }
  const cut = href.search(/[?#]/)
  if (cut >= 0) href = href.slice(0, cut)
  if (!href) href = '/'
  if (href.length > 1 && href.endsWith('/')) href = href.slice(0, -1)
  try {
    href = decodeURIComponent(href)
  } catch {
    return null
  }
  if (!href.startsWith('/')) return null
  if (href.includes('${')) href = href.replace(/\$\{[^}]*\}/g, DYNAMIC)
  if (ASSET.test(href)) return null
  return href
}

export function extractLinks(source: string): { href: string; line: number }[] {
  const found: { href: string; line: number }[] = []
  const hrefRe = /(?<![\w-])href\s*(?:=|:)\s*(?:"([^"]*)"|'([^']*)'|\{\s*"([^"]*)"\s*\}|\{\s*'([^']*)'\s*\}|\{\s*`([^`$]*)`\s*\})/g
  for (const match of source.matchAll(hrefRe)) {
    const href = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? ''
    if (!href) continue
    found.push({ href, line: lineAt(source, match.index ?? 0) })
  }
  const markdownRe = /(?<!!)\[[^\]]*\]\(\s*<?([^)\s>]+)>?/g
  for (const match of source.matchAll(markdownRe)) {
    const href = match[1]
    if (!href) continue
    found.push({ href, line: lineAt(source, match.index ?? 0) })
  }
  return found
}

export function parseSlugFields(source: string): Set<string> {
  const slugs = new Set<string>()
  const re = /^\s*slug:\s*(['"])([^'"]+)\1/gm
  for (const match of source.matchAll(re)) {
    if (SLUG.test(match[2])) slugs.add(match[2])
  }
  return slugs
}

export function parseRedirectLiterals(source: string): {
  sources: string[]
  destinations: { href: string; line: number }[]
} {
  const sources: string[] = []
  const destinations: { href: string; line: number }[] = []
  const re = /\b(source|destination):\s*(['"])(\/[^'"]*)\2/g
  for (const match of source.matchAll(re)) {
    const raw = match[3]
    if (raw.includes(':') || raw.includes('${')) continue
    const pathname = toInternalPath(raw)
    if (!pathname) continue
    if (match[1] === 'source') sources.push(pathname)
    else destinations.push({ href: pathname, line: lineAt(source, match.index ?? 0) })
  }
  return { sources, destinations }
}

export function loadLoungeDirectory(data: unknown): { airports: Set<string>; lounges: Map<string, string> } {
  if (!data || typeof data !== 'object') throw new Error('lounge directory is not an object')
  const record = data as { airports?: unknown; lounges?: unknown }
  if (!Array.isArray(record.airports) || !Array.isArray(record.lounges)) {
    throw new Error('lounge directory is missing airports or lounges')
  }
  const airports = new Set<string>()
  for (const code of record.airports) {
    if (typeof code !== 'string' || !/^[A-Za-z0-9]{3}$/.test(code)) {
      throw new Error(`lounge directory has an invalid airport code: ${String(code)}`)
    }
    airports.add(code.toUpperCase())
  }
  const lounges = new Map<string, string>()
  for (const entry of record.lounges) {
    if (!entry || typeof entry !== 'object') throw new Error('lounge directory has a non-object lounge')
    const { slug, iata } = entry as { slug?: unknown; iata?: unknown }
    if (typeof slug !== 'string' || !SLUG.test(slug)) {
      throw new Error(`lounge directory has an invalid slug: ${String(slug)}`)
    }
    if (typeof iata !== 'string' || !/^[A-Za-z0-9]{3}$/.test(iata)) {
      throw new Error(`lounge directory slug ${slug} has an invalid airport`)
    }
    const code = iata.toUpperCase()
    if (!airports.has(code)) throw new Error(`lounge ${slug} airport ${code} is not in the airport list`)
    if (lounges.has(slug)) throw new Error(`lounge slug ${slug} is listed twice`)
    lounges.set(slug, code)
  }
  if (airports.size === 0 || lounges.size === 0) throw new Error('lounge directory is empty')
  return { airports, lounges }
}

export function indexAppRoutes(appDir: string): RouteNode {
  const root = emptyNode()
  walkRoutes(appDir, root)
  return root
}

function walkRoutes(dir: string, node: RouteNode): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name.startsWith('_') || entry.name.startsWith('@')) continue
      if (entry.name.startsWith('(') && entry.name.endsWith(')')) {
        walkRoutes(full, node)
        continue
      }
      if (entry.name.includes('...')) {
        throw new Error(`link check does not understand the route folder ${entry.name}`)
      }
      if (entry.name.startsWith('[') && entry.name.endsWith(']')) {
        if (node.dynamic) {
          throw new Error(`link check found two dynamic routes in one folder, including ${entry.name}`)
        }
        const child = emptyNode()
        node.dynamic = { name: entry.name.slice(1, -1), node: child }
        walkRoutes(full, child)
        continue
      }
      let child = node.staticChildren.get(entry.name)
      if (!child) {
        child = emptyNode()
        node.staticChildren.set(entry.name, child)
      }
      walkRoutes(full, child)
      continue
    }
    if (/^page\.[jt]sx?$/.test(entry.name) || /^route\.[jt]sx?$/.test(entry.name)) {
      node.endpoint = true
      continue
    }
    const metadata = METADATA[entry.name]
    if (!metadata) continue
    let child = node.staticChildren.get(metadata)
    if (!child) {
      child = emptyNode()
      node.staticChildren.set(metadata, child)
    }
    child.endpoint = true
  }
}

function routeMissing(segments: string[]): string {
  const pathname = segments.length === 0 ? '/' : `/${segments.join('/')}`
  return `internal route does not exist: ${pathname}`
}

function dynamic(value: string): boolean {
  return value.includes(DYNAMIC)
}

function validateParam(name: string, value: string, trail: string[], ctx: LinkCheckContext): string | null {
  if (name === 'iata') {
    if (dynamic(value)) return null
    const code = value.toUpperCase()
    if (!ctx.airports.has(code)) return `airport code "${code}" does not exist`
    return null
  }
  if (name === 'slug' && trail.length >= 3 && trail[trail.length - 3] === 'airports' && trail[trail.length - 1] === 'lounges') {
    if (dynamic(value)) return null
    const requested = trail[trail.length - 2]
    const actual = ctx.lounges.get(value)
    if (!actual) return `lounge slug "${value}" does not exist`
    if (dynamic(requested)) return null
    if (actual !== requested.toUpperCase()) return `lounge "${value}" is at ${actual}, not ${requested.toUpperCase()}`
    return null
  }
  if (name === 'slug' && trail.length === 1 && trail[0] === 'blog') {
    if (dynamic(value)) return null
    if (!ctx.blogSlugs.has(value)) return `blog post "${value}" does not exist`
    return null
  }
  if (name === 'slug' && trail.length === 2 && trail[0] === 'fr' && trail[1] === 'blog') {
    if (dynamic(value)) return null
    if (!ctx.frenchBlogSlugs.has(value)) return `French blog post "${value}" does not exist`
    return null
  }
  if (name === 'collection' && trail.length === 1 && trail[0] === 'lounges') {
    if (dynamic(value)) return null
    if (!ctx.collectionSlugs.has(value)) return `lounge collection "${value}" does not exist`
    return null
  }
  return null
}

function matchSegments(segments: string[], node: RouteNode, trail: string[], ctx: LinkCheckContext): string | null {
  if (segments.length === 0) {
    if (node.endpoint) return null
    return routeMissing(trail)
  }
  const [head, ...rest] = segments
  const child = node.staticChildren.get(head)
  if (child) return matchSegments(rest, child, [...trail, head], ctx)
  if (node.dynamic) {
    const problem = validateParam(node.dynamic.name, head, trail, ctx)
    if (problem) return problem
    return matchSegments(rest, node.dynamic.node, [...trail, head], ctx)
  }
  return routeMissing([...trail, ...segments])
}

export function checkPath(pathname: string, tree: RouteNode, ctx: LinkCheckContext): string | null {
  if (ctx.redirects.has(pathname)) return null
  const segments = pathname === '/' ? [] : pathname.split('/').filter(Boolean)
  return matchSegments(segments, tree, [], ctx)
}

export function issuesInSource(file: string, source: string, tree: RouteNode, ctx: LinkCheckContext): LinkIssue[] {
  const issues: LinkIssue[] = []
  const seen = new Set<string>()
  for (const link of extractLinks(source)) {
    const pathname = toInternalPath(link.href)
    if (!pathname) continue
    const message = checkPath(pathname, tree, ctx)
    if (!message) continue
    const key = `${file}:${link.line}:${link.href}`
    if (seen.has(key)) continue
    seen.add(key)
    issues.push({ file, line: link.line, href: link.href, message })
  }
  return issues
}

function readRequired(root: string, rel: string): string {
  const full = path.join(root, rel)
  try {
    return readFileSync(full, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new Error(`link check could not read ${rel}`)
    throw err
  }
}

function contentFiles(root: string): string[] {
  const out: string[] = []
  for (const dir of CONTENT_DIRS) {
    const full = path.join(root, dir)
    if (!existsSync(full) || !statSync(full).isDirectory()) continue
    walkContent(full, out)
  }
  return out.sort()
}

function walkContent(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkContent(full, out)
      continue
    }
    if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) continue
    if (!CONTENT_EXT.has(path.extname(entry.name))) continue
    out.push(full)
  }
}

export function scanRepository(root: string): ScanResult {
  const directory = loadLoungeDirectory(JSON.parse(readRequired(root, 'data/lounge-directory.json')))
  const blogSlugs = parseSlugFields(readRequired(root, 'lib/blog.ts'))
  const frenchBlogSlugs = parseSlugFields(readRequired(root, 'lib/blog-fr.ts'))
  const collectionSlugs = parseSlugFields(readRequired(root, 'lib/collections.ts'))
  const redirectFile = readRequired(root, 'next.config.ts')
  const redirects = parseRedirectLiterals(redirectFile)
  const tree = indexAppRoutes(path.join(root, 'app'))
  const ctx: LinkCheckContext = {
    airports: directory.airports,
    lounges: directory.lounges,
    blogSlugs,
    frenchBlogSlugs,
    collectionSlugs,
    redirects: new Set(redirects.sources),
  }
  const issues: LinkIssue[] = []
  const files = contentFiles(root)
  let links = 0
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    const rel = path.relative(root, file).split(path.sep).join('/')
    for (const link of extractLinks(source)) {
      if (toInternalPath(link.href)) links++
    }
    issues.push(...issuesInSource(rel, source, tree, ctx))
  }
  for (const dest of redirects.destinations) {
    links++
    const message = checkPath(dest.href, tree, ctx)
    if (!message) continue
    issues.push({ file: 'next.config.ts', line: dest.line, href: dest.href, message })
  }
  issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.href.localeCompare(b.href))
  return { issues, files: files.length, links }
}

export function formatIssues(issues: LinkIssue[]): string {
  return issues.map(issue => `${issue.file}:${issue.line}: ${issue.href}\n  ${issue.message}`).join('\n')
}
