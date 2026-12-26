export type FlightTone = 'ontime' | 'delay' | 'board' | 'depart' | 'cancel' | 'sched'

const LABELS: Record<string, { label: string; tone: FlightTone }> = {
  expected:          { label: 'On time',          tone: 'ontime' },
  checkin:           { label: 'Check-in open',    tone: 'ontime' },
  boarding:          { label: 'Boarding',         tone: 'board' },
  gateclosed:        { label: 'Gate closed',      tone: 'board' },
  departed:          { label: 'Departed',         tone: 'depart' },
  enroute:           { label: 'In flight',        tone: 'depart' },
  approaching:       { label: 'Landing soon',     tone: 'depart' },
  arrived:           { label: 'Landed',           tone: 'depart' },
  delayed:           { label: 'Delayed',          tone: 'delay' },
  canceled:          { label: 'Cancelled',        tone: 'cancel' },
  diverted:          { label: 'Diverted',         tone: 'cancel' },
  canceleduncertain: { label: 'May be cancelled', tone: 'delay' },
}

/** AeroDataBox status plus departure delay, as the words and colour we show. */
export function flightStatusLabel(status: string, delayMinutes: number | null): { label: string; tone: FlightTone } {
  const known = LABELS[status.toLowerCase()] ?? { label: 'Scheduled', tone: 'sched' as const }
  const notLeftYet = known.tone === 'ontime' || known.tone === 'sched' || known.label === 'Delayed'
  if (notLeftYet && delayMinutes !== null && delayMinutes >= 15) {
    return { label: `Delayed ${delayMinutes}m`, tone: 'delay' }
  }
  return known
}

/** HH:MM as written by the service, which is already the airport's local time. */
export function flightClock(local: string | null | undefined): string {
  return local?.match(/\d{2}:\d{2}/)?.[0] ?? '—'
}
