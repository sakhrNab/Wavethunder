/** What sessions really did, one line each, the fullest first, and the wall that would have stopped them. The wall can be moved. */
import { type KeyboardEvent, type PointerEvent, useRef } from 'react'
import './wall.css'

export interface Run { id: string; n: number; text: string; /** It was stopped on the way, which its bright end shows. */ ended: boolean }
interface Props {
  label: string
  runs: readonly Run[]
  /** Only a few lines, so a low one. */
  low: boolean
  top: number
  steps: readonly number[]
  say: (n: number) => string
  at: number
  /** Where it stood before. */
  was: number | null
  /** The person set it here. */
  mine: boolean
  waits: boolean
  held: boolean
  least: number
  most: number
  step: number
  /** So much beyond the wall still counts as at the wall. */
  loose: number
  /** It is moved, by the pointer or a key, and then let go. `null`: it goes back. */
  hold: (n: number | null) => void
  drop: () => void
}

export function Wall({ label, runs, low, top, steps, say, at, was, mine, waits, held, least, most, step, loose, hold, drop }: Props) {
  const plot = useRef<HTMLDivElement>(null)
  const last = Math.min(most, top)
  const fit = (n: number) => Math.min(last, Math.max(least, Math.round(n / step) * step))
  const x = (n: number) => `${Math.min(100, (n / top) * 100)}%`
  const under = (e: PointerEvent) => { const b = plot.current!.getBoundingClientRect(); return fit(((e.clientX - b.left) / b.width) * top) }
  const grab = (e: PointerEvent<HTMLElement>) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); hold(under(e)) }
  const move = (e: PointerEvent) => { if (held) hold(under(e)) }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && held) return hold(null)
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key]
    if (by === undefined && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    hold(by === undefined ? (e.key === 'Home' ? fit(least) : last) : fit(at + by * step))
  }
  const over = runs.filter((r) => r.n > at + loose).length
  const drag = { onPointerDown: grab, onPointerMove: move, onPointerUp: drop, onPointerCancel: () => hold(null) }
  return (
    <div className={`wall${low ? ' low' : ''}${mine ? ' mine' : ''}${waits ? ' waits' : ''}${held ? ' held' : ''}`} ref={plot}>
      <div className="wall-rail" {...drag} />
      {steps.map((n) => <i key={n} className="wall-line" style={{ left: x(n) }} />)}
      <ul aria-label={`${label}: past sessions, the fullest first`}>
        {runs.map((r) => (
          <li key={r.id} data-tip={r.text} aria-label={r.text}>
            <i style={{ width: x(Math.min(r.n, at)) }} />
            {r.n > at + loose && <i className="beyond" style={{ left: x(at), width: `calc(${x(r.n)} - ${x(at)})` }} />}
            {r.ended && <i className="ended" style={{ left: x(r.n) }} />}
          </li>
        ))}
      </ul>
      {was !== null && was !== at && <i className="wall-was" style={{ left: x(was) }} aria-hidden="true" />}
      <div className="wall-now" style={{ left: x(at) }} {...drag}>
        <button
          type="button" role="slider" aria-label={label} aria-valuemin={least} aria-valuemax={last} aria-valuenow={at}
          aria-valuetext={`${say(at)}, ${over} of ${runs.length} sessions went past it`}
          onKeyDown={key} onKeyUp={drop} onBlur={drop}
        ><i aria-hidden="true" />{say(at)}</button>
      </div>
      <div className="wall-steps" aria-hidden="true"><span style={{ left: 0 }}>0</span>{steps.map((n) => <span key={n} style={{ left: x(n) }}>{say(n)}</span>)}</div>
    </div>
  )
}
