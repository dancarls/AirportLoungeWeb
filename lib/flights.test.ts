import { afterEach, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { FlightServiceError, getAirportDepartures, getFlightStatus, normaliseFlightNumber } from './flights.ts'
import { flightClock, flightStatusLabel } from './flight-status-label.ts'

const NOW = Date.parse('2026-12-27T02:30:00Z') // 9:30 PM on the 26th in Toronto
const realFetch = globalThis.fetch
let requested: string[] = []

function serviceAnswers(status: number, body: unknown = null) {
  globalThis.fetch = (async (url: string | URL | Request) => {
    requested.push(String(url))
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    return new Response(status === 204 ? null : text, { status })
  }) as typeof fetch
}

function flight(number: string, depUtc: string, depLocal: string, extra: Record<string, unknown> = {}) {
  return {
    number, status: 'Expected', airline: { name: 'Air Canada' },
    departure: { airport: { iata: 'YYZ', name: 'Toronto' }, scheduledTime: { utc: depUtc, local: depLocal }, ...extra },
    arrival: { airport: { iata: 'YVR', name: 'Vancouver' }, scheduledTime: { utc: depUtc, local: depLocal } },
  }
}

beforeEach(() => {
  requested = []
  process.env.AERODATABOX_API_KEY = 'test-key'
  mock.method(console, 'error', () => {})
})
afterEach(() => { globalThis.fetch = realFetch; mock.restoreAll() })

test('a used-up allowance is reported as the service being down, not as a missing flight', async () => {
  serviceAnswers(429, { message: 'You have exceeded the MONTHLY quota' })
  await assert.rejects(getFlightStatus('AC123'), (e: unknown) => e instanceof FlightServiceError && e.status === 429)
  await assert.rejects(getAirportDepartures('YYZ'), FlightServiceError)
})

test('the failure is logged without the key', async () => {
  serviceAnswers(429, { message: 'You have exceeded the MONTHLY quota' })
  await getFlightStatus('AC123').catch(() => {})
  const calls = (console.error as unknown as { mock: { calls: { arguments: unknown[] }[] } }).mock.calls
  const line = String(calls[0].arguments[0])
  assert.match(line, /429.*MONTHLY quota/)
  assert.doesNotMatch(line, /test-key/)
})

test('a missing key and a network failure are service failures too', async () => {
  delete process.env.AERODATABOX_API_KEY
  await assert.rejects(getFlightStatus('AC123'), FlightServiceError)
  process.env.AERODATABOX_API_KEY = 'test-key'
  globalThis.fetch = (async () => { throw new Error('socket closed') }) as typeof fetch
  await assert.rejects(getFlightStatus('AC123'), FlightServiceError)
})

test('an empty answer means no such flight, and does not crash', async () => {
  serviceAnswers(204)
  assert.equal(await getFlightStatus('AC9999'), null)
  assert.deepEqual(await getAirportDepartures('YYZ'), [])
})

test('text that cannot be a flight number costs no lookup', async () => {
  serviceAnswers(200, [])
  for (const input of ['hello', '123', 'AC', 'AC12345', '../airports']) {
    assert.equal(await getFlightStatus(input), null, input)
  }
  assert.deepEqual(await getAirportDepartures('../x'), [])
  assert.deepEqual(requested, [])
})

test('flight numbers are accepted however people type them', () => {
  assert.equal(normaliseFlightNumber('ac 123'), 'AC123')
  assert.equal(normaliseFlightNumber('WS-700'), 'WS700')
  assert.equal(normaliseFlightNumber('5T 211'), '5T211')
  assert.equal(normaliseFlightNumber('ACA870'), 'ACA870')
})

test('a flight search asks for no date and shows the departure closest to now', async () => {
  serviceAnswers(200, [
    flight('AC 123', '2026-12-26 01:00Z', '2026-12-25 20:00-05:00'),
    flight('AC 123', '2026-12-27 03:00Z', '2026-12-26 22:00-05:00', {
      revisedTime: { utc: '2026-12-27 03:40Z', local: '2026-12-26 22:40-05:00' }, gate: 'D37',
    }),
  ])
  const result = await getFlightStatus('ac 123', NOW)
  assert.match(requested[0], /\/flights\/number\/AC123$/)
  assert.equal(flightClock(result?.departure.scheduledTime), '22:00')
  assert.equal(result?.departure.delay, 40)
  assert.equal(result?.departure.gate, 'D37')
})

test('departures use one address per airport, so an answer can be reused', async () => {
  serviceAnswers(200, { departures: [] })
  await getAirportDepartures('yyz', NOW)
  await getAirportDepartures('YYZ', NOW + 10 * 60_000)
  assert.equal(requested[0], requested[1])
  assert.match(requested[0], /\/iata\/YYZ\?offsetMinutes=0&durationMinutes=480&/)
})

test('departures drop flights that have left and keep late ones', async () => {
  serviceAnswers(200, { departures: [
    flight('AC 1', '2026-12-27 02:00Z', '2026-12-26 21:00-05:00'),
    flight('AC 2', '2026-12-27 02:00Z', '2026-12-26 21:00-05:00', {
      revisedTime: { utc: '2026-12-27 03:00Z', local: '2026-12-26 22:00-05:00' },
    }),
    flight('AC 3', '2026-12-27 04:00Z', '2026-12-26 23:00-05:00'),
  ] })
  const rows = await getAirportDepartures('YYZ', NOW)
  assert.deepEqual(rows.map(r => r.flightNumber), ['AC 2', 'AC 3'])
  assert.equal(rows[0].departure.delay, 60)
})

test('every status the service sends has its own words', () => {
  assert.equal(flightStatusLabel('Expected', null).label, 'On time')
  assert.equal(flightStatusLabel('Expected', 40).label, 'Delayed 40m')
  assert.equal(flightStatusLabel('Delayed', null).label, 'Delayed')
  assert.equal(flightStatusLabel('Canceled', 40).label, 'Cancelled')
  assert.equal(flightStatusLabel('CanceledUncertain', null).label, 'May be cancelled')
  assert.equal(flightStatusLabel('EnRoute', 40).label, 'In flight')
  assert.equal(flightStatusLabel('Arrived', null).label, 'Landed')
  assert.equal(flightStatusLabel('Unknown', null).label, 'Scheduled')
})
