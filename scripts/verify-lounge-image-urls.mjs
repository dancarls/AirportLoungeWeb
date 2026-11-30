#!/usr/bin/env node
/**
 * Check that every lounge image URL resolves 200 from the MinIO CDN.
 *
 * Paths come from lounge_images.storage_path. Full image URLs stored in
 * public text columns, and lounge image URLs written in the repo, are
 * checked too. Supabase storage URLs are rewritten to
 * https://cdn.airportlounges.ca/<key> before the request.
 *
 *   DATABASE_URL=... node scripts/verify-lounge-image-urls.mjs
 *
 * Exits 1 if any URL is not 200. Does not upload or write.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import postgres from 'postgres'

const CDN = 'https://cdn.airportlounges.ca'
const SOURCE = 'https://ixgbdmrembkrpbkjhtfi.supabase.co/storage/v1/object/public/lounge-images/'
const ROOT = path.resolve(import.meta.dirname, '..')
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'coverage'])

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else if (/\.(tsx?|jsx?|mjs|md|html|css)$/.test(name)) out.push(full)
  }
  return out
}

function cdnUrl(value) {
  const raw = String(value).trim()
  if (!raw) return null
  if (raw.startsWith(SOURCE)) return `${CDN}/${raw.slice(SOURCE.length).replace(/^\/+/, '')}`
  if (raw.startsWith(`${CDN}/`)) return raw.split('?')[0]
  if (/^https?:\/\//.test(raw)) return null
  return `${CDN}/${raw.replace(/^\/+/, '')}`
}

async function contentUrls(db) {
  const columns = await db`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type IN ('text', 'character varying')
      AND table_name NOT IN ('lounge_images')
  `
  const found = []
  for (const column of columns) {
    const table = column.table_name
    const name = column.column_name
    if (!/^[a-z_][a-z0-9_]*$/i.test(table) || !/^[a-z_][a-z0-9_]*$/i.test(name)) continue
    const rows = await db.unsafe(
      `SELECT ${name} AS value FROM ${table} WHERE ${name}::text LIKE '%cdn.airportlounges.ca/%' OR ${name}::text LIKE '%supabase.co/storage/v1/object/public/lounge-images/%'`,
    )
    for (const row of rows) {
      const matches = String(row.value).match(/https?:\/\/[^\s"'<>]+/g) ?? []
      for (const match of matches) {
        const url = cdnUrl(match)
        if (url) found.push({ url, from: `${table}.${name}` })
      }
    }
  }
  return found
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('Missing DATABASE_URL')
    process.exit(1)
  }
  const db = postgres(process.env.DATABASE_URL, { max: 1, prepare: false, ssl: 'require' })
  const targets = new Map()
  try {
    const images = await db`SELECT storage_path FROM lounge_images WHERE storage_path IS NOT NULL`
    for (const row of images) {
      const url = cdnUrl(row.storage_path)
      if (url) targets.set(url, 'lounge_images.storage_path')
    }
    for (const item of await contentUrls(db)) {
      if (!targets.has(item.url)) targets.set(item.url, item.from)
    }
  } finally {
    await db.end({ timeout: 5 })
  }

  for (const file of walk(ROOT, [])) {
    const text = readFileSync(file, 'utf8')
    const matches = text.match(/https?:\/\/(?:cdn\.airportlounges\.ca|ixgbdmrembkrpbkjhtfi\.supabase\.co\/storage\/v1\/object\/public\/lounge-images)\/[^\s"'`)]+/g) ?? []
    for (const match of matches) {
      const url = cdnUrl(match)
      if (url && !targets.has(url)) targets.set(url, path.relative(ROOT, file))
    }
  }

  const failures = []
  for (const [url, from] of targets) {
    const res = await fetch(url, { method: 'HEAD', redirect: 'follow' })
    if (res.status !== 200) failures.push({ url, status: res.status, from })
  }
  console.log(JSON.stringify({ checked: targets.size, ok: targets.size - failures.length, failed: failures.length }))
  for (const failure of failures) {
    console.error(`${failure.status} ${failure.url} (${failure.from})`)
  }
  if (failures.length) process.exit(1)
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : 'verify failed')
  process.exit(1)
})
