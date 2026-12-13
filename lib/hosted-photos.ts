/**
 * Self-hosted lounge photos.
 *
 * Each lounge stores copies of its photos on cdn.airportlounges.ca under
 * google_place_data.hosted_photos. Full-size files are up to 1600px wide;
 * thumbnails are 640px wide. The private `source` object on each photo holds
 * the original Google photo name and must never be rendered or sent to the
 * browser. The legacy google_place_data.photos array stays in the database
 * and is not used for rendering.
 *
 * Real hosted photos rank above AI-generated local images. When a lounge has
 * neither hosted photos nor a local upload, callers show the existing
 * placeholder. Nothing here builds a Google photo URL.
 */

const CDN_HOST = 'cdn.airportlounges.ca'

// Same host rule as lib/image-url.ts. Inlined so this module can run under
// node:test without the Next.js import alias.
function localImageUrl(storagePath: string): string {
  const normalized = storagePath.replace(/^\/+/, '')
  const base = (process.env.NEXT_PUBLIC_IMAGE_BASE_URL || `https://${CDN_HOST}`).replace(/\/+$/, '')
  return `${base}/${normalized}`
}

export interface LocalLoungeImage {
  storage_path: string
  alt_text?: string | null
  is_primary?: boolean
  sort_order?: number | null
  is_ai_generated?: boolean
}

export interface DisplayPhoto {
  /** Full-size URL. Heroes, Open Graph, and large gallery images. */
  url: string
  /** Thumbnail URL. Cards and small gallery images. */
  thumbUrl: string
  alt: string
  width: number | null
  height: number | null
  provenance: 'hosted' | 'local' | 'ai'
  /** Contributor display names only. Never a Google photo resource name. */
  attribution: string | null
}

interface RawAttribution {
  displayName?: unknown
}

interface RawHostedPhoto {
  url?: unknown
  thumb_url?: unknown
  width?: unknown
  height?: unknown
  thumb_width?: unknown
  thumb_height?: unknown
  index?: unknown
  attribution?: unknown
  source?: {
    authorAttributions?: RawAttribution[]
  } | null
}

function cdnUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.hostname !== CDN_HOST) return null
  return parsed.toString()
}

function positiveInt(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n)
}

function attributionFrom(photo: RawHostedPhoto): string | null {
  if (typeof photo.attribution === 'string' && photo.attribution.trim()) {
    return photo.attribution.trim()
  }
  const names = photo.source?.authorAttributions
    ?.map(entry => (typeof entry?.displayName === 'string' ? entry.displayName.trim() : ''))
    .filter(name => name.length > 0) ?? []
  const unique = [...new Set(names)]
  return unique.length > 0 ? unique.join(', ') : null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function hostedArray(googlePlaceData: unknown): unknown[] {
  const place = asRecord(googlePlaceData)
  if (!place) return []
  return Array.isArray(place.hosted_photos) ? place.hosted_photos : []
}

/**
 * Public hosted photos for one lounge, in stored order. The returned objects
 * have no `source` field and no Google photo URL.
 */
export function listHostedPhotos(googlePlaceData: unknown): Array<Omit<DisplayPhoto, 'alt' | 'provenance'> & { index: number }> {
  const photos: Array<Omit<DisplayPhoto, 'alt' | 'provenance'> & { index: number }> = []
  hostedArray(googlePlaceData).forEach((entry, position) => {
    const photo = asRecord(entry) as RawHostedPhoto | null
    if (!photo) return
    const url = cdnUrl(photo.url)
    const thumbUrl = cdnUrl(photo.thumb_url) ?? url
    const fullUrl = url ?? thumbUrl
    if (!fullUrl || !thumbUrl) return
    const index = positiveInt(photo.index) ?? position + 1
    photos.push({
      url: fullUrl,
      thumbUrl,
      width: positiveInt(photo.width),
      height: positiveInt(photo.height),
      attribution: attributionFrom(photo),
      index,
    })
  })
  photos.sort((a, b) => a.index - b.index)
  return photos
}

export function photoAlt(loungeName: string, airport?: string | null, index = 1): string {
  const name = loungeName.trim() || 'Airport lounge'
  const place = airport?.trim() ? `${name} at ${airport.trim()}` : name
  return index > 1 ? `${place}, photo ${index}` : place
}

function orderLocal(images: LocalLoungeImage[]): LocalLoungeImage[] {
  return images
    .filter(image => typeof image?.storage_path === 'string' && image.storage_path.trim().length > 0)
    .map((image, position) => ({ image, position }))
    .sort((a, b) => {
      const primary = Number(b.image.is_primary) - Number(a.image.is_primary)
      if (primary !== 0) return primary
      const order = (a.image.sort_order ?? 99) - (b.image.sort_order ?? 99)
      if (order !== 0) return order
      return a.position - b.position
    })
    .map(entry => entry.image)
}

/**
 * Photos a page may render, real ones first.
 * Hosted CDN photos, then non-AI local uploads, then AI-generated local images.
 * An empty list means the caller should render the placeholder.
 */
export function loungePhotos(options: {
  googlePlaceData: unknown
  images?: LocalLoungeImage[] | null
  loungeName: string
  airport?: string | null
}): DisplayPhoto[] {
  const hosted = listHostedPhotos(options.googlePlaceData).map((photo, i) => ({
    url: photo.url,
    thumbUrl: photo.thumbUrl,
    alt: photoAlt(options.loungeName, options.airport, i + 1),
    width: photo.width,
    height: photo.height,
    provenance: 'hosted' as const,
    attribution: photo.attribution,
  }))

  const locals = orderLocal(options.images ?? []).map(image => {
    const url = localImageUrl(image.storage_path)
    const ai = image.is_ai_generated === true
    const baseAlt = photoAlt(options.loungeName, options.airport)
    const storedAlt = image.alt_text?.trim() ?? ''
    const alt = !storedAlt
      ? baseAlt
      : storedAlt.toLowerCase().includes(options.loungeName.trim().toLowerCase())
        ? storedAlt
        : `${baseAlt} — ${storedAlt}`
    return {
      url,
      thumbUrl: url,
      alt,
      width: null,
      height: null,
      provenance: ai ? 'ai' as const : 'local' as const,
      attribution: null,
      ai,
    }
  })

  const realLocal = locals.filter(photo => !photo.ai).map(({ ai: _ai, ...photo }) => photo)
  const aiLocal = locals.filter(photo => photo.ai).map(({ ai: _ai, ...photo }) => photo)
  return [...hosted, ...realLocal, ...aiLocal]
}

/**
 * Place payload safe to hand to a component. Hosted photos keep their CDN
 * URLs, sizes, and contributor names. The private `source` object and the
 * legacy `photos` names are removed.
 */
export function publicPlaceData<T>(googlePlaceData: T): T {
  const place = asRecord(googlePlaceData)
  if (!place) return googlePlaceData
  const hosted_photos = listHostedPhotos(place).map(photo => ({
    url: photo.url,
    thumb_url: photo.thumbUrl,
    width: photo.width,
    height: photo.height,
    index: photo.index,
    attribution: photo.attribution,
  }))
  const { photos: _photos, hosted_photos: _hosted, ...rest } = place
  return { ...rest, hosted_photos } as T
}

/**
 * Drop the private Google photo payload before a lounge row is passed to a
 * Client Component. Rendering uses `loungePhotos`, which never reads this.
 */
export function omitPrivatePlaceData<T extends object>(lounge: T): T {
  if (!('google_place_data' in lounge)) return lounge
  const copy = { ...lounge }
  delete (copy as { google_place_data?: unknown }).google_place_data
  return copy
}
