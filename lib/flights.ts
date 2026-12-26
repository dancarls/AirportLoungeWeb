import type { FlightEndpoint, FlightStatus } from './types'

const HOST = 'aerodatabox.p.rapidapi.com'

// How long one answer is reused for every visitor. Each lookup costs 2 of the
// plan's monthly API units, so these are the main control on what we spend.
const STATUS_REVALIDATE = 300
const DEPARTURES_REVALIDATE = 900

const DEPARTURES_WINDOW_MINUTES = 480
const DEPARTURES_LIMIT = 20

/**
 * The flight data service could not answer: monthly allowance used up, key
 * rejected, or service down. Kept apart from "no such flight" so the site
 * never tells a visitor their flight does not exist when we could not look.
 */
export class FlightServiceError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'FlightServiceError'
    this.status = status
  }
}

/** "ac 123" -> "AC123". Null when it cannot be a flight number. */
export function normaliseFlightNumber(input: string): string | null {
  const compact = input.toUpperCase().replace(/[\s-]/g, '')
  // Two-character airline code (at least one letter) or three letters, then 1-4 digits.
  return /^(?:[A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})\d{1,4}[A-Z]?$/.test(compact) ? compact : null
}

/** Returns null when the service answers that it has nothing for this request. */
async function request(path: string, revalidate: number): Promise<unknown> {
  const key = process.env.AERODATABOX_API_KEY
  if (!key) throw reportFailure(0, 'AERODATABOX_API_KEY is not set')

  let res: Response
  try {
    res = await fetch(`https://${HOST}${path}`, {
      headers: { 'x-rapidapi-host': HOST, 'x-rapidapi-key': key },
      next: { revalidate },
    } as RequestInit)
  } catch (err) {
    throw reportFailure(0, err instanceof Error ? err.message : 'network error')
  }

  // 204: no data. 400: the service rejects the number or airport code.
  if (res.status === 204 || res.status === 400 || res.status === 404) return null
  if (!res.ok) throw reportFailure(res.status, await res.text().catch(() => ''))
  return res.json()
}

function reportFailure(status: number, detail: string): FlightServiceError {
  const message = `AeroDataBox ${status || 'unreachable'}: ${detail.replace(/\s+/g, ' ').slice(0, 300)}`
  console.error(`[flights] ${message}`)
  return new FlightServiceError(status, message)
}

interface ApiTime { utc?: string; local?: string }
interface ApiMovement {
  airport?: { name?: string; iata?: string | null }
  scheduledTime?: ApiTime
  revisedTime?: ApiTime
  runwayTime?: ApiTime
  terminal?: string | null
  gate?: string | null
}
interface ApiFlight {
  number?: string
  status?: string
  airline?: { name?: string }
  aircraft?: { model?: string | null }
  departure?: ApiMovement
  arrival?: ApiMovement
}

/** The service writes "2026-12-04 15:21Z"; make it parseable everywhere. */
function utcMs(time: ApiTime | undefined): number | null {
  if (!time?.utc) return null
  const ms = Date.parse(time.utc.replace(' ', 'T'))
  return Number.isNaN(ms) ? null : ms
}

function toEndpoint(m: ApiMovement | undefined, fallbackIata = ''): FlightEndpoint {
  const scheduled = utcMs(m?.scheduledTime)
  const revised = utcMs(m?.revisedTime)
  const delay = scheduled !== null && revised !== null ? Math.round((revised - scheduled) / 60_000) : null
  return {
    airport: m?.airport?.name ?? fallbackIata,
    iata: m?.airport?.iata ?? fallbackIata,
    scheduledTime: m?.scheduledTime?.local ?? '',
    actualTime: m?.runwayTime?.local ?? null,
    estimatedTime: m?.revisedTime?.local ?? null,
    gate: m?.gate ?? null,
    terminal: m?.terminal ?? null,
    delay,
  }
}

function toFlightStatus(f: ApiFlight, fallbackNumber: string, departureIata = ''): FlightStatus {
  return {
    flightNumber: f.number ?? fallbackNumber,
    airline: f.airline?.name ?? '',
    status: f.status ?? 'Unknown',
    departure: toEndpoint(f.departure, departureIata),
    arrival: toEndpoint(f.arrival),
    aircraft: f.aircraft?.model ?? null,
  }
}

export async function getFlightStatus(input: string, now = Date.now()): Promise<FlightStatus | null> {
  const number = normaliseFlightNumber(input)
  if (!number) return null

  // No date: the service returns the flights nearest to now. A date would have
  // to be the airport's own, and ours is UTC, which is tomorrow in Canada
  // every evening.
  const data = await request(`/flights/number/${number}`, STATUS_REVALIDATE)
  const flights = (Array.isArray(data) ? data : data ? [data] : []) as ApiFlight[]
  if (flights.length === 0) return null

  // A number can cover several legs or days. Show the departure closest to now.
  const distance = (f: ApiFlight) => {
    const ms = utcMs(f.departure?.scheduledTime)
    return ms === null ? Infinity : Math.abs(ms - now)
  }
  const nearest = flights.reduce((best, f) => (distance(f) < distance(best) ? f : best))
  return toFlightStatus(nearest, number)
}

export async function getAirportDepartures(iataCode: string, now = Date.now()): Promise<FlightStatus[]> {
  const iata = iataCode.toUpperCase()
  if (!/^[A-Z]{3}$/.test(iata)) return []

  // Minutes from now at the airport, so no time zone is involved, and the
  // address stays the same from one visitor to the next, so the answer can be
  // reused. withLeg=true is what fills in the destination.
  const query = new URLSearchParams({
    offsetMinutes: '0',
    durationMinutes: String(DEPARTURES_WINDOW_MINUTES),
    direction: 'Departure',
    withLeg: 'true',
    withCancelled: 'true',
    withCodeshared: 'false',
    withCargo: 'false',
    withPrivate: 'false',
  })
  const data = await request(`/flights/airports/iata/${iata}?${query}`, DEPARTURES_REVALIDATE)
  const departures = ((data as { departures?: ApiFlight[] } | null)?.departures ?? [])

  // A reused answer can be a few minutes old: drop flights that have left.
  return departures
    .filter(f => {
      const leaves = utcMs(f.departure?.revisedTime) ?? utcMs(f.departure?.scheduledTime)
      return leaves === null || leaves >= now
    })
    .slice(0, DEPARTURES_LIMIT)
    .map(f => toFlightStatus(f, '', iata))
}
