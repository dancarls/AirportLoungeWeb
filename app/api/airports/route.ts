import { NextRequest, NextResponse } from 'next/server'
import { FlightServiceError, getAirportDepartures } from '@/lib/flights'

export async function GET(request: NextRequest) {
  const iata = request.nextUrl.searchParams.get('iata')
  if (!iata) return NextResponse.json({ error: 'Missing iata parameter' }, { status: 400 })

  try {
    return NextResponse.json(await getAirportDepartures(iata))
  } catch (err) {
    if (!(err instanceof FlightServiceError)) throw err
    return NextResponse.json({ error: 'Flight data service unavailable' }, { status: 503 })
  }
}
