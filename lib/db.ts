import 'server-only'
import fixture from '@/lib/test-fixture.json'
import postgres from 'postgres'
import type { Sql } from 'postgres'
import { after } from 'next/server'
import { parsePgNumeric } from '@/lib/pg-numeric'
import { PG_POOL } from '@/lib/pg-pool'
import { createIdleCloser } from '@/lib/pool-lease'

/**
 * Postgres client for AirportLounges — Contabo VPS (port 5501).
 *
 * Numeric columns are parsed as JS numbers. postgres.js returns `numeric`
 * as text by default; PostgREST returned JSON numbers, and the pages call
 * `rating.toFixed` and filter coordinates with `typeof === 'number'`.
 *
 * Pool: one connection per isolate. A query holds that client until its
 * promise settles, and `end()` runs only when nothing is in flight. In a
 * request the close is awaited from `after()` so it finishes before Vercel
 * freezes the isolate. A bare timer does not: the isolate is suspended first
 * and the socket stays open. `prepare: false` avoids prepared-statement
 * caches across invocations. TLS: the Contabo cert is self-signed, so Node
 * must not require a CA.
 */

let _sql: Sql | null = null

function endIfIdle(): Promise<void> {
  if (queries.size !== 0) return Promise.resolve()
  const client = _sql
  if (!client) return Promise.resolve()
  _sql = null
  return client.end({ timeout: 1 }).then(() => undefined, () => undefined)
}

const queries = createIdleCloser(endIfIdle, (run) => {
  try {
    // Awaited after the response is sent and before Vercel freezes the isolate.
    // A bare timer never runs once the isolate is suspended.
    after(async () => {
      await run()
    })
  } catch {
    // `unstable_cache` background refresh has no request `after()` scope.
    // The query promise awaits this return value, so the socket is closed
    // before that task finishes. `run` rechecks the in-flight count.
    return run()
  }
})

/**
 * Register an idle close on the current request. Call this from the request
 * that starts a cached read, outside the `unstable_cache` callback, so the
 * close still runs when the loader itself cannot call `after()`.
 */
export function bindPoolToRequest(): void {
  try {
    after(async () => {
      await endIfIdle()
    })
  } catch {
    // Already outside a request. Query settlement closes the idle client.
  }
}

/** Close the shared client when no query is in flight. */
export function endPoolIfIdle(): Promise<void> {
  return endIfIdle()
}

function createClient(): Sql {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. Set it in Vercel (preview + prod scopes) to the VPS Postgres connection string with ?sslmode=require.',
    )
  }
  return postgres(connectionString, {
    max: PG_POOL.max,
    idle_timeout: PG_POOL.idleTimeoutSeconds,
    max_lifetime: PG_POOL.maxLifetimeSeconds,
    connect_timeout: PG_POOL.connectTimeoutSeconds,
    prepare: false,
    ssl: 'require',
    types: {
      numeric: {
        to: 1700,
        from: [1700],
        serialize: (value: number | string) => String(value),
        parse: parsePgNumeric,
      },
    },
  })
}

/**
 * Lazy singleton accessor.
 *   const rows = await sql()`SELECT 1`
 */
export function sql(): Sql {
  if (!_sql) _sql = createClient()
  return _sql
}

function callClient(name: 'json' | 'unsafe' | 'array') {
  return (...args: unknown[]) => {
    const client = sql() as unknown as Record<string, (...a: unknown[]) => unknown>
    return client[name](...args)
  }
}

/**
 * Callable tagged-template entry point so callers can write:
 *   await db`SELECT * FROM airports WHERE iata_code = ${code}`
 *
 * This is a real function (not a Proxy) so bundler transforms preserve the
 * callable semantics. `json` / `unsafe` / `array` are forwarded to the client.
 */
function isConnectTimeout(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'CONNECT_TIMEOUT'
}

/** TEST BRANCH ONLY: answers reads from saved public lounge records. Never merge. */
function fixtureRead(strings: readonly string[], values: unknown[]): unknown[] {
  const text = strings.join('?')
  const lounges = fixture as unknown as Array<Record<string, any>>
  const airports = [...new Map(lounges.map(l => [l.airport_id, {
    id: l.airport_id, is_active: true, country: 'Canada', country_code: 'CA', timezone: 'America/Toronto',
    latitude: l.latitude, longitude: l.longitude, terminal_map_url: null, website: null, ...l.airport,
  }])).values()]
  if (/INSERT|UPDATE|DELETE/.test(text)) throw new Error('fixture is read-only')
  if (/SELECT COUNT/.test(text)) return [{ count: String(/FROM lounges/.test(text) ? 56 : 22) }]
  if (/to_regclass/.test(text)) return [{ reviews: true, profiles: true, users: true }]
  if (/FROM (reviews|profiles|saved)/.test(text)) return []
  const has = (v: unknown) => values.some(x => x === v || (Array.isArray(x) && x.includes(v)))
  if (/^\s*SELECT[\s\S]*?FROM airports/.test(text) && !/^[\s\S]*FROM lounges l\s+JOIN/.test(text)) {
    const list = /iata_code = \?/.test(text) ? airports.filter(a => has(a.iata_code)) : airports
    return list.map(a => ({ ...a, lounges: lounges.filter(l => l.airport_id === a.id) }))
  }
  if (/FROM lounges/.test(text)) {
    let list = lounges.map(l => ({ ...l, airport: airports.find(a => a.id === l.airport_id), google_place_data: null }))
    if (values.some(v => lounges.some(l => l.slug === v))) list = list.filter(l => has((l as any).slug))
    else if (values.some(v => airports.some(a => has(a.id)))) list = list.filter(l => has((l as any).airport_id))
    const limit = text.match(/LIMIT (\d+)\s*$/)
    return limit ? list.slice(0, Number(limit[1])) : list
  }
  return []
}

const dbCall = (...args: unknown[]) => {
  if (Array.isArray(args[0])) return Promise.resolve(fixtureRead(args[0] as string[], args.slice(1)))
  const run = () => {
    const client = sql()
    const release = queries.begin()
    try {
      // The query promise is what holds the client. Releasing in finally covers
      // both a normal request and a background revalidation where `after()` is
      // not available. The closer will not end the socket while `queries.size`
      // is still above zero.
      // @ts-expect-error — postgres client is callable as a tagged template
      const query = client(...args) as Promise<unknown>
      return query.finally(() => release())
    } catch (err) {
      release()
      throw err
    }
  }

  return run().catch(err => {
    // The handshake never finished, so the statement did not run. Drop the
    // client and try once more. A second failure propagates.
    if (!isConnectTimeout(err)) throw err
    const failed = _sql
    _sql = null
    if (failed) void failed.end({ timeout: 1 }).then(() => undefined, () => undefined)
    return run()
  })
}

export const db = Object.assign(dbCall, {
  json: callClient('json'),
  unsafe: callClient('unsafe'),
  array: callClient('array'),
}) as unknown as Sql
