/** The river of the Timeline lying down: every day of a project from left to right, as thick as its start was large, with
 *  one handle that stands on a day. */
import { type KeyboardEvent, type PointerEvent, useId } from 'react'
import { type PastDay, banks, nearest } from '../past'
import './river.css'

export const RIVER = { height: 92, middle: 56, widest: 44, edge: 46 }
const short = (t: number) => new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })

interface Props {
  label: string
  days: readonly PastDay[]
  /** Where each day stands. */
  at: readonly number[]
  width: number
  value: number
  /** Something came or went on that day. */
  turned: (day: number) => boolean
  say: (day: number) => string
  onChange: (day: number) => void
}
export function River({ label, days, at, width, value, turned, say, onChange }: Props) {
  const id = useId()
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId)
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const to = nearest(at, e.clientX - e.currentTarget.getBoundingClientRect().left)
    if (to !== value) onChange(to)
  }
  const keys = (e: KeyboardEvent) => {
    const to = { ArrowLeft: value - 1, ArrowDown: value - 1, ArrowRight: value + 1, ArrowUp: value + 1, PageDown: value - 7, PageUp: value + 7, Home: 0, End: days.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    onChange(Math.min(days.length - 1, Math.max(0, to)))
  }
  const x = at[value] ?? 0
  /** Dates along the top, as many as have room, and none under the flag. */
  const dates: number[] = []
  for (let i = days.length - 1; i >= 0; i--) if (dates.length === 0 || at[dates.at(-1)!]! - at[i]! > 96) dates.push(i)
  return (
    <div className="river-lying" style={{ height: RIVER.height }} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={days.length - 1} aria-valuenow={value} aria-valuetext={say(value)}
      onPointerDown={move} onPointerMove={move} onKeyDown={keys}>
      <svg width={width} height={RIVER.height} aria-hidden="true">
        <defs><linearGradient id={id}><stop offset="0" stopColor="#36525d" /><stop offset=".6" stopColor="#6b919e" /><stop offset="1" stopColor="#dfe8da" /></linearGradient></defs>
        <polygon points={banks(days, at, RIVER.middle, RIVER.widest, width)} fill={`url(#${id})`} />
        {days.map((d, i) => turned(i) && i !== value && <circle key={d.day} cx={at[i]} cy={RIVER.middle} r="4" />)}
      </svg>
      {dates.map((i) => Math.abs(at[i]! - x) > 78 && <i key={i} className="river-date" style={{ left: at[i] }}>{i === days.length - 1 ? 'Newest' : short(days[i]!.day)}</i>)}
      <span className="river-hand" style={{ left: x }}><b>{value === days.length - 1 ? 'Newest day' : short(days[value]!.day)}</b><i /></span>
    </div>
  )
}
