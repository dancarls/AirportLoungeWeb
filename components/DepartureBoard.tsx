'use client'

import { useState } from 'react'
import { flightClock, flightStatusLabel, type FlightTone } from '@/lib/flight-status-label'
import type { FlightStatus } from '@/lib/types'

const TONES: Record<FlightTone, string> = {
  ontime: 'bg-emerald-100 text-emerald-800',
  delay:  'bg-amber-100 text-amber-800',
  board:  'bg-blue-100 text-blue-800',
  depart: 'bg-slate-200 text-slate-700',
  cancel: 'bg-red-100 text-red-700',
  sched:  'bg-slate-100 text-slate-600',
}

type State =
  | { step: 'closed' | 'loading' | 'failed' }
  | { step: 'open'; departures: FlightStatus[] }

/**
 * Next departures for an airport page, fetched when the visitor asks for them.
 *
 * Every lookup is paid for from a monthly allowance. When the page itself
 * fetched departures, each page refresh and crawler visit used some, and the
 * month's allowance was gone within hours.
 */
export default function DepartureBoard({ iata }: { iata: string }) {
  const [state, setState] = useState<State>({ step: 'closed' })

  const load = async () => {
    setState({ step: 'loading' })
    try {
      const res = await fetch(`/api/airports?iata=${iata}`)
      if (!res.ok) throw new Error(String(res.status))
      setState({ step: 'open', departures: await res.json() })
    } catch {
      setState({ step: 'failed' })
    }
  }

  if (state.step === 'open' && state.departures.length > 0) {
    return <Board iata={iata} rows={state.departures.slice(0, 10)} />
  }

  return (
    <div className="bg-surface border border-sand-dark/10 p-6 shadow-sm">
      <h4 className="font-label-caps text-label-caps text-sand-dark mb-2">DEPARTURES · {iata}</h4>
      <p className="text-sm text-secondary leading-relaxed" role="status">
        {state.step === 'failed' && 'Live departures are down right now. FlightAware has the current board.'}
        {state.step === 'open' && 'No departures found in the next 8 hours.'}
        {(state.step === 'closed' || state.step === 'loading') && `See the next flights leaving ${iata}, with gates and delays.`}
      </p>
      {(state.step === 'closed' || state.step === 'loading') && (
        <button
          type="button"
          onClick={load}
          disabled={state.step === 'loading'}
          className="w-full mt-4 border border-primary/20 text-primary py-3 font-label-caps text-label-caps hover:bg-champagne-glint transition-all disabled:opacity-60"
        >
          {state.step === 'loading' ? 'LOADING…' : 'SHOW LIVE DEPARTURES'}
        </button>
      )}
      {(state.step === 'failed' || state.step === 'open') && (
        <a
          href={`https://www.flightaware.com/live/airport/${iata}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 mt-3 text-xs font-semibold text-primary hover:underline"
        >
          Open FlightAware
          <span className="material-symbols-outlined" style={{ fontSize: '14px' }}>open_in_new</span>
        </a>
      )}
    </div>
  )
}

function Board({ iata, rows }: { iata: string; rows: FlightStatus[] }) {
  return (
    <div className="bg-surface border border-sand-dark/10 shadow-sm">
      <div className="flex items-center justify-between p-4 border-b border-outline-variant/20">
        <h4 className="font-label-caps text-label-caps text-sand-dark">DEPARTURES · {iata}</h4>
        <span className="text-[10px] text-secondary uppercase tracking-widest">Next {rows.length}</span>
      </div>
      <ul className="divide-y divide-outline-variant/10">
        {rows.map((f, i) => {
          const status = flightStatusLabel(f.status, f.departure.delay)
          const scheduled = flightClock(f.departure.scheduledTime)
          const revised = f.departure.estimatedTime ? flightClock(f.departure.estimatedTime) : scheduled
          const struck = status.tone === 'cancel' || (status.tone === 'delay' && revised !== scheduled)
          return (
            <li key={`${f.flightNumber}-${i}`} className="p-3 flex items-center gap-3">
              <div className="w-14 shrink-0 text-center">
                <p className={`text-sm font-bold ${struck ? 'text-secondary line-through' : 'text-primary'}`}>
                  {scheduled}
                </p>
                {revised !== scheduled && (
                  <p className={`text-[10px] font-bold ${status.tone === 'delay' ? 'text-amber-700' : 'text-primary'}`}>
                    → {revised}
                  </p>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-primary truncate">
                  {f.arrival.iata || f.arrival.airport || 'Destination TBA'}
                  {f.arrival.airport && f.arrival.iata && (
                    <span className="text-secondary font-normal"> · {f.arrival.airport}</span>
                  )}
                </p>
                <p className="text-[11px] text-secondary truncate">
                  {f.airline}
                  {f.flightNumber && ` · ${f.flightNumber}`}
                  {f.departure.terminal && ` · T${f.departure.terminal}`}
                  {f.departure.gate && ` · Gate ${f.departure.gate}`}
                </p>
              </div>
              <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-1 shrink-0 rounded ${TONES[status.tone]}`}>
                {status.label}
              </span>
            </li>
          )
        })}
      </ul>
      <div className="p-3 border-t border-outline-variant/20 text-center">
        <a
          href={`https://www.flightaware.com/live/airport/${iata}`}
          target="_blank"
          rel="noreferrer"
          className="text-[10px] font-label-caps uppercase tracking-widest text-primary hover:underline"
        >
          Full board on FlightAware →
        </a>
      </div>
    </div>
  )
}
