/** One day before: what loaded then with its weight, and how that differs from the newest day. */
import type { Lane } from './model'
import { OUT, dayOf, daysOf, middle } from './story'

/** Sessions oldest first: when, start size, and each thing with its tokens where they are known. */
export type Past = [number, number, [number, number | null][]][]
export interface PastDay {
  day: number
  /** The last usual start of that day. */
  size: number
  /** Everything that loaded, with its weight in the last session of that day that shows it. */
  on: ReadonlyMap<number, number>
}

/** Oldest first. A thing whose weight was not kept takes `known`, its weight in the newest sessions. */
export function pastDays(past: Past, known: (thing: number) => number): PastDay[] {
  const lane: Lane = { id: '', sessions: past.map(([at, size, on]) => [at, size, on.map(([t]) => t)]) }
  const usual = middle(past.map((s) => s[1])) * OUT
  const sizes = new Map<number, number>()
  const weights = new Map<number, Map<number, number>>()
  for (const [at, size, on] of past) {
    const day = dayOf(at)
    if (size <= usual || !sizes.has(day)) sizes.set(day, size)
    const mine = weights.get(day) ?? new Map<number, number>()
    weights.set(day, mine)
    for (const [t, n] of on) if (n !== null) mine.set(t, n)
  }
  const last = new Map<number, number>()
  return daysOf(lane).map((d) => {
    const on = new Map([...d.on].map((t): [number, number] => {
      const n = weights.get(d.day)?.get(t) ?? last.get(t) ?? known(t)
      last.set(t, n)
      return [t, n]
    }))
    return { day: d.day, size: sizes.get(d.day)!, on }
  })
}

/** What changed from that day until `now`: gone since, come since, and the same. */
export function since(then: PastDay, now: PastDay): { gone: number[]; came: number[]; same: number[] } {
  return {
    gone: [...then.on.keys()].filter((t) => !now.on.has(t)),
    came: [...now.on.keys()].filter((t) => !then.on.has(t)),
    same: [...then.on.keys()].filter((t) => now.on.has(t)),
  }
}

/** Where each day stands on a line of this width. Days are as far apart as they were in time. */
export function places(days: readonly PastDay[], width: number, edge: number): number[] {
  const [from, to] = [days[0]?.day ?? 0, days.at(-1)?.day ?? 0]
  return days.map((d) => (to === from ? width - edge : edge + ((d.day - from) / (to - from)) * (width - 2 * edge)))
}
export const nearest = (at: readonly number[], x: number): number => at.reduce((best, p, i) => (Math.abs(p - x) < Math.abs(at[best]! - x) ? i : best), 0)

/** The river lying down: as thick as the start of each day was large. */
export function banks(days: readonly PastDay[], at: readonly number[], middle: number, widest: number, width: number): string {
  const top = Math.max(1, ...days.map((d) => d.size))
  const half = days.map((d) => Math.max(2, (d.size / top) * widest) / 2)
  const [first, last] = [half[0] ?? 0, half.at(-1) ?? 0]
  const upper = [`0,${middle - first}`, ...at.map((x, i) => `${x},${middle - half[i]!}`), `${width},${middle - last}`]
  const lower = [`0,${middle + first}`, ...at.map((x, i) => `${x},${middle + half[i]!}`), `${width},${middle + last}`]
  return [...upper, ...lower.reverse()].join(' ')
}
