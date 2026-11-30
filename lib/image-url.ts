/**
 * Public image URLs. Objects live in the MinIO bucket served at
 * cdn.airportlounges.ca. NEXT_PUBLIC_IMAGE_BASE_URL overrides the host.
 * Paths are the object key (`airports/yul/hero.jpg`, `<slug>/01.jpg`).
 */

const DEFAULT_BASE = 'https://cdn.airportlounges.ca'

export function imageUrl(storagePath: string): string {
  const normalized = storagePath.replace(/^\/+/, '')
  const base = (process.env.NEXT_PUBLIC_IMAGE_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '')
  return `${base}/${normalized}`
}

export const IMAGE_BASE = (process.env.NEXT_PUBLIC_IMAGE_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '')
