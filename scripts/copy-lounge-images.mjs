#!/usr/bin/env node
/**
 * Copy lounge image objects onto the MinIO CDN (cdn.airportlounges.ca).
 *
 * Dry-run unless --execute. Refuses VERCEL, CI, and GITHUB_ACTIONS.
 * Do not run this from an agent or a deploy.
 *
 * Lists every object in the public Supabase bucket lounge-images (119 files,
 * about 96 MiB) and uploads any key the CDN does not already serve into the
 * MinIO bucket airportlounges-images.
 *
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SECRET_KEY or SUPABASE_SERVICE_KEY
 *   MINIO_ENDPOINT     e.g. http://127.0.0.1:9000
 *   MINIO_ACCESS_KEY
 *   MINIO_SECRET_KEY
 *   MINIO_BUCKET       default airportlounges-images
 *
 *   node scripts/copy-lounge-images.mjs
 *   node scripts/copy-lounge-images.mjs --execute
 */

import { createHash, createHmac } from 'node:crypto'

const CDN = (process.env.NEXT_PUBLIC_IMAGE_BASE_URL || 'https://cdn.airportlounges.ca').replace(/\/+$/, '')
const BUCKET = 'lounge-images'
const MINIO_BUCKET = process.env.MINIO_BUCKET || 'airportlounges-images'

function refuseAutomation() {
  if (process.env.VERCEL || process.env.CI || process.env.GITHUB_ACTIONS) {
    console.error('Refusing to copy images from Vercel or CI.')
    process.exit(1)
  }
}

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest()
}

async function putObject(key, body, contentType) {
  const endpoint = new URL(process.env.MINIO_ENDPOINT)
  const bucket = MINIO_BUCKET
  const accessKey = process.env.MINIO_ACCESS_KEY
  const secretKey = process.env.MINIO_SECRET_KEY
  const region = process.env.MINIO_REGION || 'us-east-1'
  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const payloadHash = createHash('sha256').update(body).digest('hex')
  const canonicalUri = `/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`
  const host = endpoint.host
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date'
  const canonical = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${dateStamp}/${region}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonical).digest('hex')].join('\n')
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, dateStamp), region), 's3'), 'aws4_request')
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex')
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  const res = await fetch(`${endpoint.origin}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      authorization,
      'content-type': contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    },
    body,
  })
  if (!res.ok) throw new Error(`MinIO upload failed for ${key} (${res.status})`)
}

async function listBucket(supabaseUrl, serviceKey, prefix = '') {
  const keys = []
  let offset = 0
  for (;;) {
    const res = await fetch(`${supabaseUrl}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        prefix,
        limit: 1000,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      }),
    })
    if (!res.ok) throw new Error(`Bucket list failed (${res.status})`)
    const items = await res.json()
    if (!Array.isArray(items) || items.length === 0) break
    for (const item of items) {
      const name = prefix ? `${prefix}/${item.name}` : item.name
      if (item.id == null) keys.push(...await listBucket(supabaseUrl, serviceKey, name))
      else keys.push(name)
    }
    if (items.length < 1000) break
    offset += items.length
  }
  return keys
}

async function main() {
  refuseAutomation()
  const execute = process.argv.includes('--execute')
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!supabaseUrl || !serviceKey) {
    console.error('Need NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY or SUPABASE_SERVICE_KEY to list the bucket.')
    process.exit(1)
  }
  const sourceBase = `${supabaseUrl}/storage/v1/object/public/${BUCKET}`
  const paths = await listBucket(supabaseUrl, serviceKey)
  let present = 0
  const missing = []
  for (const path of paths) {
    const head = await fetch(`${CDN}/${path}`, { method: 'HEAD' })
    if (head.ok) present += 1
    else missing.push(path)
  }
  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    bucket: MINIO_BUCKET,
    objects: paths.length,
    alreadyOnCdn: present,
    toUpload: missing.length,
  }))
  if (!execute || missing.length === 0) return
  if (!process.env.MINIO_ENDPOINT || !process.env.MINIO_ACCESS_KEY || !process.env.MINIO_SECRET_KEY) {
    console.error(`Missing MinIO credentials. Nothing uploaded to ${MINIO_BUCKET}.`)
    process.exit(2)
  }
  for (const path of missing) {
    const source = await fetch(`${sourceBase}/${path}`)
    if (!source.ok) {
      console.error(`source missing ${path} (${source.status})`)
      continue
    }
    const body = Buffer.from(await source.arrayBuffer())
    const type = source.headers.get('content-type') || 'application/octet-stream'
    await putObject(path, body, type)
    console.log(`uploaded ${path}`)
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : 'image copy failed')
  process.exit(1)
})
