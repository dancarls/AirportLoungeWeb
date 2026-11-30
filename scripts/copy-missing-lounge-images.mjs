#!/usr/bin/env node
/**
 * Copy the few lounge_images rows that exist only in Supabase.
 *
 * Valid rows: Air Canada Café YYZ (ac-cafe-yyz/*) and Maple Leaf YUL
 * (ac-maple-leaf-lounge-yul/*). Skips ac-cafe-yul/*, which is attached to
 * the Aspire lounge and is stale.
 *
 * Compares storage_path on the VPS and inserts only missing rows, using the
 * VPS lounge id for that slug. Does not copy other tables.
 *
 * Dry-run unless --execute. Refuses VERCEL, CI, and GITHUB_ACTIONS.
 * Not for production runs from CI or an agent.
 *
 *   DATABASE_URL
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SECRET_KEY or SUPABASE_SERVICE_KEY
 *
 *   node scripts/copy-missing-lounge-images.mjs
 *   node scripts/copy-missing-lounge-images.mjs --execute
 *
 * After the rows exist, scripts/copy-lounge-images.mjs uploads any object
 * the CDN does not already have.
 */

import postgres from 'postgres'

const SKIP_PREFIX = 'ac-cafe-yul/'
const ALLOWED_SLUGS = new Set([
  'ac-cafe-yyz',
  'ac-maple-leaf-lounge-domestic-yul',
  'ac-maple-leaf-lounge-international-yul',
  'ac-maple-leaf-lounge-transborder-yul',
])

function refuseAutomation() {
  if (process.env.VERCEL || process.env.CI || process.env.GITHUB_ACTIONS) {
    console.error('Refusing to copy image rows from Vercel or CI.')
    process.exit(1)
  }
}

async function sourceRows(supabaseUrl, serviceKey) {
  const url = new URL(`${supabaseUrl}/rest/v1/lounge_images`)
  url.searchParams.set('select', 'id,lounge_id,storage_path,alt_text,is_primary,sort_order,is_ai_generated,lounges(slug)')
  url.searchParams.set('order', 'storage_path.asc')
  const res = await fetch(url, {
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
  })
  if (!res.ok) throw new Error(`lounge_images read failed (${res.status})`)
  const rows = await res.json()
  return rows.filter(row => {
    const path = String(row.storage_path || '')
    const slug = row.lounges?.slug
    return slug && ALLOWED_SLUGS.has(slug) && !path.startsWith(SKIP_PREFIX)
  })
}

async function main() {
  refuseAutomation()
  const execute = process.argv.includes('--execute')
  const databaseUrl = process.env.DATABASE_URL
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!databaseUrl || !supabaseUrl || !serviceKey) {
    console.error('Need DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, and a Supabase service key.')
    process.exit(1)
  }

  const source = await sourceRows(supabaseUrl, serviceKey)
  const db = postgres(databaseUrl, { max: 1, prepare: false, ssl: 'require' })
  try {
    const existing = await db`SELECT storage_path FROM lounge_images`
    const have = new Set(existing.map(row => row.storage_path))
    const missing = source.filter(row => !have.has(row.storage_path))
    console.log(JSON.stringify({
      mode: execute ? 'execute' : 'dry-run',
      considered: source.length,
      alreadyOnVps: source.length - missing.length,
      toInsert: missing.map(row => ({ slug: row.lounges.slug, path: row.storage_path })),
    }))
    if (!execute) return

    for (const row of missing) {
      const slug = row.lounges.slug
      const lounges = await db`SELECT id FROM lounges WHERE slug = ${slug} LIMIT 1`
      if (!lounges[0]) {
        console.error(`skip ${row.storage_path}: lounge ${slug} is not on the VPS`)
        continue
      }
      await db`
        INSERT INTO lounge_images (id, lounge_id, storage_path, alt_text, is_primary, sort_order, is_ai_generated)
        VALUES (
          ${row.id},
          ${lounges[0].id},
          ${row.storage_path},
          ${row.alt_text ?? null},
          ${row.is_primary ?? false},
          ${row.sort_order ?? 0},
          ${row.is_ai_generated ?? false}
        )
        ON CONFLICT (id) DO NOTHING
      `
    }
  } finally {
    await db.end({ timeout: 5 })
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : 'image row copy failed')
  process.exit(1)
})
