/** Turns what every session loaded into a story: what came on or went off, where, and between which days. */
import type { Family, Lane, Seen } from './model'

/** One day with sessions: its first and last start, and all that loaded that day. */
export interface Day { day: number; first: number; last: number; on: Set<number> }
export interface Moment {
  id: string
  /** The first session that showed it. The change itself came some time before. */
  at: number
  on: boolean
  /** Missing only on the newest day so far, so it may just be a session that loads less. */
  unsure: boolean
  things: number[]
  projects: string[]
  /** The same change fits several projects at one moment, so it was most likely made globally. */
  wide: boolean
  family: Family
}

export const middle = (list: readonly number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0
/** Far above the usual start, so most likely a resumed session. */
export const OUT = 2.2
/** A round number at or above the largest usual start, and the steps up to it. */
export function scaleFor(max: number): number[] {
  const rough = max / 3
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, rough)))
  const step = [1, 2, 2.5, 5, 10].map((x) => x * unit).find((x) => x >= rough)!
  return [3, 2, 1, 0].map((x) => x * step)
}

export const dayOf = (t: number) => new Date(t * 1000).setHours(0, 0, 0, 0) / 1000
export const familyOfKind = (kind: string): Family => (kind === 'connector' || kind === 'mcp' ? 'tools' : kind === 'skill' || kind === 'agent' ? 'skills' : kind === 'hook' ? 'hooks' : kind === 'tool' ? 'core' : 'rules')

/** Sessions of one day count together, and a thing missing on a single day between two others is no
 *  change: some sessions, such as scripted ones, load less on purpose. */
export function daysOf(lane: Lane): Day[] {
  const out: Day[] = []
  for (const [at, , things] of lane.sessions) {
    const day = dayOf(at)
    const last = out.at(-1)
    if (last?.day === day) { last.last = at; for (const t of things) last.on.add(t) } else out.push({ day, first: at, last: at, on: new Set(things) })
  }
  const seen = out.map((d) => new Set(d.on))
  for (let i = 1; i < out.length - 1; i++) for (const t of seen[i - 1]!) if (seen[i + 1]!.has(t)) out[i]!.on.add(t)
  return out
}

interface Step { thing: number; on: boolean; unsure: boolean; project: string; after: number; at: number }
function stepsOf(project: string, days: Day[]): Step[] {
  return days.slice(1).flatMap((d, i) => {
    const before = days[i]!
    const step = (on: boolean) => (thing: number): Step => ({ thing, on, unsure: !on && i === days.length - 2, project, after: before.last, at: d.first })
    return [...[...d.on].filter((t) => !before.on.has(t)).map(step(true)), ...[...before.on].filter((t) => !d.on.has(t)).map(step(false))]
  })
}

/** Newest first. Changes of one day, one kind and one place are told together. */
export function momentsOf(lanes: { id: string; days: Day[] }[], things: Seen[], isGlobal: (thing: number) => boolean): Moment[] {
  const by = new Map<string, Step[]>()
  for (const l of lanes) for (const s of stepsOf(l.id, l.days)) by.set(`${s.thing}:${s.on}`, [...(by.get(`${s.thing}:${s.on}`) ?? []), s])
  const out = new Map<string, Moment>()
  const tell = (s: Step, projects: string[], wide: boolean, unsure = s.unsure) => {
    const family = familyOfKind(things[s.thing]!.kind)
    const id = `${dayOf(s.at)}:${s.on}:${unsure}:${family}:${wide ? 'global' : projects[0]}`
    const m = out.get(id)
    if (!m) { out.set(id, { id, at: s.at, on: s.on, unsure, things: [s.thing], projects, wide, family }); return }
    m.things.push(s.thing)
    m.at = Math.min(m.at, s.at)
    m.projects = [...new Set([...m.projects, ...projects])]
  }
  for (const steps of by.values()) {
    let left = steps.sort((a, b) => a.at - b.at)
    while (left[0]) {
      const first = left[0]
      const same = isGlobal(first.thing) ? left.filter((s) => s.after < first.at) : [first]
      const projects = [...new Set(same.map((s) => s.project))]
      if (projects.length > 1) tell(first, projects, true, same.every((s) => s.unsure))
      else for (const s of same) tell(s, [s.project], false)
      left = left.filter((s) => !same.includes(s))
    }
  }
  return [...out.values()].sort((a, b) => b.at - a.at)
}

/** A day on the line of one project on which something changed. */
export interface Stop {
  day: number
  /** Its last usual start, and the last one known before that day. */
  size: number | null
  before: number | null
  /** The day of that one. */
  since: number | null
  came: number[]
  gone: number[]
  /** What is gone is missing only in the newest sessions so far. */
  unsure: boolean
  /** The first day known: all it loaded counts as come. */
  first: boolean
  /** Sessions between this stop and the older one, in which nothing changed. */
  quiet: number
}
/** Newest first. `keep` are days that stay on the line even if nothing came or went. */
export function stopsOf(lane: Lane, keep: ReadonlySet<number>, jump = 1000): Stop[] {
  const days = daysOf(lane)
  const usual = middle(lane.sessions.map((s) => s[1])) * OUT
  const [size, held] = [new Map<number, number>(), new Map<number, number>()]
  for (const [at, n] of lane.sessions) { const d = dayOf(at); held.set(d, (held.get(d) ?? 0) + 1); if (n <= usual) size.set(d, n) }
  const steps = stepsOf(lane.id, days)
  const out: Stop[] = []
  let [before, since, quiet]: [number | null, number | null, number] = [null, null, 0]
  for (const day of [...new Set([...days.map((d) => d.day), ...keep])].sort((a, b) => a - b)) {
    const mine = steps.filter((s) => dayOf(s.at) === day)
    const first = day === days[0]?.day
    const now = size.get(day) ?? null
    const stop: Stop = { day, size: now, before, since, came: first ? [...days[0]!.on] : mine.filter((s) => s.on).map((s) => s.thing), gone: mine.filter((s) => !s.on).map((s) => s.thing), unsure: mine.some((s) => s.unsure), first, quiet }
    if (first || mine.length || keep.has(day) || day === days.at(-1)?.day || (now !== null && before !== null && Math.abs(now - before) >= jump)) { out.push(stop); quiet = 0 } else quiet += held.get(day) ?? 0
    if (now !== null) { before = now; since = day }
  }
  return out.reverse()
}

/** One line of the picture: from when to when a thing was on. */
export function stretches(days: Day[], thing: number): { from: number; to: number; on: boolean }[] {
  const out: { from: number; to: number; on: boolean }[] = []
  for (const d of days) {
    const on = d.on.has(thing)
    const last = out.at(-1)
    if (last) last.to = last.on === on ? d.last : d.first
    if (last?.on !== on) out.push({ from: d.first, to: d.last, on })
  }
  return out
}
