/**
 * Audit every lounge's primary image URL and report which ones 404.
 *
 * Uses the same photo choice as the site: a hosted CDN thumbnail, then a
 * real local upload, then an AI-generated local image. Google photo URLs
 * are not requested.
 *
 * Reports a table of lounge name, source, status, and the failing URL.
 * No writes — purely diagnostic.
 *
 * Run: node --experimental-strip-types --env-file=.env.local scripts/audit-lounge-images.mjs
 */

import { createClient } from './vps-db.mjs'
import { loungePhotos } from '../lib/hosted-photos.ts'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Maintenance scripts use the VPS database.')
  process.exit(1)
}

const sb = createClient()

async function check(url) {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow' })
    return { ok: res.ok, status: res.status, final: res.url !== url ? res.url : null }
  } catch (e) {
    return { ok: false, status: 0, error: e.message }
  }
}

async function main() {
  console.log('Fetching all active lounges + their images...')
  const { data: lounges, error } = await sb
    .from('lounges')
    .select('id, name, slug, airport_id, google_place_data, airports(iata_code, name), images:lounge_images(storage_path, is_primary, sort_order, alt_text, is_ai_generated)')
    .eq('is_active', true)
    .order('name')

  if (error) {
    console.error('Query failed:', error.message)
    process.exit(1)
  }

  console.log(`Loaded ${lounges.length} active lounges\n`)

  const results = []

  for (const l of lounges) {
    const iata = l.airports?.iata_code ?? '???'
    const label = `[${iata}] ${l.name}`
    const airport = l.airports?.name ? `${l.airports.name} (${iata})` : iata
    const photo = loungePhotos({
      googlePlaceData: l.google_place_data,
      images: l.images,
      loungeName: l.name,
      airport,
    })[0]

    if (!photo) {
      results.push({ label, source: 'none', status: '—', note: 'no image source' })
      continue
    }

    const url = photo.provenance === 'hosted' ? photo.thumbUrl : photo.url
    const r = await check(url)
    results.push({
      label,
      source: photo.provenance,
      status: r.ok ? '✓ ' + r.status : '✗ ' + (r.status || r.error),
      url: r.ok ? null : url,
    })
  }

  // Print grouped by status
  const ok = results.filter(r => r.status.startsWith('✓'))
  const fail = results.filter(r => r.status.startsWith('✗'))
  const none = results.filter(r => r.status === '—')

  console.log('='.repeat(80))
  console.log(`OK:       ${ok.length}`)
  console.log(`FAILING:  ${fail.length}`)
  console.log(`NO IMAGE: ${none.length}`)
  console.log('='.repeat(80))

  if (fail.length) {
    console.log('\n--- FAILING ---')
    for (const r of fail) {
      console.log(`${r.status.padEnd(8)} ${r.source.padEnd(10)} ${r.label}`)
      console.log(`         URL: ${r.url}`)
    }
  }

  if (none.length) {
    console.log('\n--- NO IMAGE SOURCE ---')
    for (const r of none) {
      console.log(`${r.label}  (${r.note})`)
    }
  }

  // Summary by source
  const bySource = {}
  for (const r of results) {
    const key = `${r.source}-${r.status.startsWith('✓') ? 'ok' : r.status === '—' ? 'none' : 'fail'}`
    bySource[key] = (bySource[key] ?? 0) + 1
  }
  console.log('\n--- BREAKDOWN ---')
  for (const [k, v] of Object.entries(bySource).sort()) {
    console.log(`${k.padEnd(20)} ${v}`)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
