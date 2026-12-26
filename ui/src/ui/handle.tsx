/** A line a person can take hold of: a number that moves along an axis, by the pointer or by the keys. */
import { type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, useRef } from 'react'
import './handle.css'

interface Props {
  label: string
  /** What the number means now, for those who hear it. */
  says: string
  children: ReactNode
  /** Where the axis is drawn, and how much of the number its whole length is. */
  plot: RefObject<HTMLElement | null>
  range: number
  up?: boolean
  at: number
  least: number
  most: number
  step: number
  /** The person set it. */
  mine: boolean
  held: boolean
  hold: (n: number | null) => void
  drop: () => void
}
export function Handle({ label, says, children, plot, range, up, at, least, most, step, mine, held, hold, drop }: Props) {
  const from = useRef({ at: 0, x: 0 })
  const fit = (n: number) => Math.min(most, Math.max(least, Math.round(n / step) * step))
  const along = (e: PointerEvent) => (up ? -e.clientY : e.clientX)
  const grab = (e: PointerEvent<HTMLElement>) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); from.current = { at, x: along(e) }; hold(at) }
  const move = (e: PointerEvent) => {
    const box = held && plot.current?.getBoundingClientRect()
    if (box) hold(fit(from.current.at + ((along(e) - from.current.x) / (up ? box.height : box.width)) * range))
  }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && held) return hold(null)
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[e.key]
    if (by === undefined && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    hold(by === undefined ? (e.key === 'Home' ? least : most) : fit(at + by * step))
  }
  return (
    <button
      type="button" role="slider" className={`handle${up ? ' up' : ''}${mine ? ' mine' : ''}${held ? ' held' : ''}`} aria-label={label} aria-orientation={up ? 'vertical' : 'horizontal'}
      aria-valuemin={least} aria-valuemax={most} aria-valuenow={at} aria-valuetext={says}
      onPointerDown={grab} onPointerMove={move} onPointerUp={drop} onPointerCancel={() => hold(null)} onKeyDown={key} onKeyUp={drop} onBlur={() => { if (held) drop() }}
    ><i aria-hidden="true" />{children}</button>
  )
}
