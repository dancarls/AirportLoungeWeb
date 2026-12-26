'use client'

// Test page with made-up flights. Never merge.
import { useEffect, useState } from 'react'
import DepartureBoard from '@/components/DepartureBoard'
import FlightStatusWidget from '@/components/FlightStatusWidget'

const mk = (n: string, status: string, delay: number | null, sched: string, rev: string | null) => ({
  flightNumber: n, airline: 'Test Air', status, aircraft: 'Airbus A220',
  departure: { airport: 'Toronto Pearson', iata: 'YYZ', scheduledTime: `2026-12-26 ${sched}-05:00`, actualTime: null, estimatedTime: rev && `2026-12-26 ${rev}-05:00`, gate: 'D37', terminal: '1', delay },
  arrival: { airport: 'Vancouver', iata: 'YVR', scheduledTime: '2026-12-26 20:10-08:00', actualTime: null, estimatedTime: null, gate: null, terminal: 'M', delay: null },
})

export default function Page() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const real = window.fetch
    window.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('iata=YYZ')) return Response.json([mk('TA 1', 'Expected', null, '18:00', null), mk('TA 2', 'Expected', 40, '18:05', '18:45'), mk('TA 3', 'Boarding', 5, '17:40', '17:45'), mk('TA 4', 'Canceled', null, '19:00', null), mk('TA 5', 'CanceledUncertain', null, '19:10', null), mk('TA 6', 'Unknown', null, '19:20', null)])
      if (url.includes('iata=YQR')) return Response.json([])
      if (url.includes('flight=TA2')) return Response.json(mk('TA 2', 'Expected', 40, '18:05', '18:45'))
      if (url.includes('flight=TA9')) return Response.json({ error: 'Flight not found' }, { status: 404 })
      return real(input, init)
    }
    setReady(true)
    return () => { window.fetch = real }
  }, [])
  if (!ready) return null
  return (
    <div className="max-w-5xl mx-auto p-6 grid md:grid-cols-2 gap-6">
      <DepartureBoard iata="YYZ" /><DepartureBoard iata="YQR" /><DepartureBoard iata="YOW" /><FlightStatusWidget />
    </div>
  )
}
