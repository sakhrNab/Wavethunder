/** What sessions really did, one line each, and the wall that would have stopped them. The wall can be moved. */
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react'
import './wall.css'

export interface Run { id: string; n: number; /** Beside its line, for some of them. */ mark: string; text: string }
interface Props {
  label: string
  runs: readonly Run[]
  top: number
  steps: readonly number[]
  say: (n: number) => string
  /** Where the wall stands. `null`: there is none. */
  at: number | null
  /** What stands at the right end where there is no wall. */
  none: string
  /** Where it stood before the choice that waits. */
  was: number | null
  /** The person set it here. */
  mine: boolean
  waits: boolean
  least: number
  most: number
  step: number
  set: (n: number) => void
}

export function Wall({ label, runs, top, steps, say, at, none, was, mine, waits, least, most, step, set }: Props) {
  const plot = useRef<HTMLDivElement>(null)
  /** Held by the pointer or a key, and only a choice once it is let go. */
  const [held, setHeld] = useState<number | null>(null)
  const last = Math.min(most, top)
  const fit = (n: number) => Math.min(last, Math.max(least, Math.round(n / step) * step))
  const now = held ?? at
  const there = now !== null && now <= top
  const x = (n: number) => `${Math.min(100, (n / top) * 100)}%`
  const under = (e: PointerEvent) => { const b = plot.current!.getBoundingClientRect(); return fit(((e.clientX - b.left) / b.width) * top) }
  const grab = (e: PointerEvent<HTMLElement>) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); setHeld(under(e)) }
  const move = (e: PointerEvent) => { if (held !== null) setHeld(under(e)) }
  const drop = () => { if (held !== null && held !== at) set(held); setHeld(null) }
  const key = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key]
    if (by === undefined && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    setHeld(by === undefined ? (e.key === 'Home' ? fit(least) : last) : fit((now ?? last) + by * step))
  }
  const over = there ? runs.filter((r) => r.n > now).length : 0
  const drag = { onPointerDown: grab, onPointerMove: move, onPointerUp: drop, onPointerCancel: () => setHeld(null) }
  return (
    <div className={`wall${mine || held !== null ? ' mine' : ''}${waits || held !== null ? ' waits' : ''}${held !== null ? ' held' : ''}`}>
      <div className="wall-marks" aria-hidden="true">{runs.map((r) => <span key={r.id}>{r.mark}</span>)}</div>
      <div className="wall-plot" ref={plot}>
        <div className="wall-rail" {...drag} />
        {steps.map((n) => <i key={n} className="wall-line" style={{ left: x(n) }} />)}
        <ul aria-label={`${label}: past sessions, newest first`}>
          {runs.map((r) => (
            <li key={r.id} data-tip={r.text} aria-label={r.text}>
              <i style={{ width: x(there ? Math.min(r.n, now) : r.n) }} />
              {there && r.n > now && <i className="beyond" style={{ left: x(now), width: `calc(${x(r.n)} - ${x(now)})` }} />}
            </li>
          ))}
        </ul>
        {was !== null && was !== now && was <= top && <i className="wall-was" style={{ left: x(was) }} aria-hidden="true" />}
        <div className={`wall-now${there ? '' : ' away'}`} style={{ left: there ? x(now) : '100%' }} {...drag}>
          <button
            type="button" role="slider" aria-label={label} aria-valuemin={least} aria-valuemax={last} aria-valuenow={now ?? last}
            aria-valuetext={there ? `${say(now)}, ${over} of ${runs.length} sessions went past it` : none}
            onKeyDown={key} onKeyUp={drop} onBlur={drop}
          ><i aria-hidden="true" />{there ? say(now) : none}</button>
        </div>
        <div className="wall-steps" aria-hidden="true"><span style={{ left: 0 }}>0</span>{steps.map((n) => <span key={n} style={{ left: x(n) }}>{say(n)}</span>)}</div>
      </div>
    </div>
  )
}
