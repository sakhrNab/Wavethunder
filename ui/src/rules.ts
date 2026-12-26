/** The usage guard as the pages see it. The rules themselves are kept in the engine (`guard.rs`); what is said here about an
 *  open session only has to follow a line while it is dragged. */
import type { Running } from './api'
import { type Limit, usualOf } from './limit'
import { type Drafts, GLOBAL, type State, type Switch, amount, pick, refId, stateOf } from './model'

export interface Rules { note: number | null; save: number | null; warn: number | null; pause: number | null; context_warn: number | null; context_stop: number | null; per_hour: number | null; wait: number | null; ask: boolean; at_once: number | null; small: boolean }
export interface Week { percent: number; resets_at: number; read_at: number }
export interface Part { control: 'hook' | 'job'; key: string; name: string; own: State; runs: boolean }
export interface GuardData {
  now: number
  in_place: boolean
  /** Our line in the terminal, or whether one of somebody else stands there. */
  status: boolean
  other_line: boolean
  rules: Rules
  /** Helpers at once and in an hour while the week runs low, and after the last warning. */
  saving: [number, number]
  last: [number, number]
  week: Week | null
  asking: boolean
  points: [number, number][]
  curve: [number, number][]
  /** 0: the logs were not read yet. */
  read_at: number
  /** Switched off until then, `0` until it is switched on again. */
  off: number | null
  first: string | null
  passes: Record<string, { calls: number; until: number }>
  rival: { hooks: Part[]; jobs: Part[]; status: boolean; off: string | null }
  said: { at: number; session: string; rule: string; how: 'no' | 'word' | 'hold' | 'pass' }[]
}
export type Tone = 'fine' | 'mind' | 'stop' | 'dim'
export interface Watched extends Running {
  context: number
  model: string
  helpers: number
  begun: number
  /** A `claude -p` run. */
  alone: boolean
  /** Another program made it stand still. */
  stopped: boolean
  held: number | null
  rules: Rules
  line: [Tone, string][]
}

export const GATES = ['pause', 'warn', 'save', 'note'] as const
export type Gate = (typeof GATES)[number]
export type Line = Gate | 'context_warn' | 'context_stop' | 'per_hour' | 'wait'
export const KEY: Readonly<Record<Line | 'ask' | 'hourly', string>> = {
  note: 'WAVETHUNDER_WEEK_NOTE', save: 'WAVETHUNDER_WEEK_SAVE', warn: 'WAVETHUNDER_WEEK_WARN', pause: 'WAVETHUNDER_WEEK_PAUSE',
  context_warn: 'WAVETHUNDER_CONTEXT_WARN', context_stop: 'WAVETHUNDER_CONTEXT_STOP', per_hour: 'WAVETHUNDER_HELPERS_PER_HOUR', wait: 'WAVETHUNDER_SHORTEST_WAIT',
  ask: 'WAVETHUNDER_ASK_FOR_WEEK', hourly: 'WAVETHUNDER_HOURLY_NOTE',
}
const LINES: readonly Line[] = [...GATES, 'context_warn', 'context_stop', 'per_hour', 'wait']

/** The number that holds in a setup with the waiting choices, or nothing where that line is switched off. */
export function numberOf(l: Limit, setup: string, drafts: Drafts): number | null {
  const s = stateOf(l, setup, drafts)
  return s === 'off' ? null : amount(s) ?? usualOf(l)
}

/** The numbers of a setup as they would be after Apply, and with the line that is being dragged. */
export function rulesWith(now: Rules, by: ReadonlyMap<string, Limit>, setup: string, drafts: Drafts, held: Partial<Rules> = {}): Rules {
  const out: Rules = { ...now }
  for (const x of LINES) { const l = by.get(KEY[x]); if (l) out[x] = numberOf(l, setup, drafts) }
  return { ...out, ...held }
}
/** What holds for one session: a number of its own stays, one that only follows moves along. */
export const rulesOf = (s: Watched, now: Rules, then: Rules): Rules => Object.fromEntries(Object.entries(s.rules).map(([x, v]) => [x, v === now[x as keyof Rules] ? then[x as keyof Rules] : v])) as unknown as Rules

export const stepOf = (r: Rules, percent: number | null): Gate | null => GATES.find((g) => r[g] !== null && percent !== null && percent >= r[g]) ?? null

export type Fate = 'still' | 'refused' | 'waits' | 'handover' | 'noted' | 'free'
/** What happens at the next tool call of a session. The order is that of the engine. */
export function fateOf(s: Pick<Watched, 'stopped' | 'alone' | 'context'>, r: Rules, percent: number | null): Fate {
  if (s.stopped) return 'still'
  if (stepOf(r, percent) === 'pause') return s.alone ? 'waits' : 'refused'
  if (r.context_stop !== null && s.context >= r.context_stop) return 'handover'
  return r.context_warn !== null && s.context >= r.context_warn ? 'noted' : 'free'
}

/** The week so far in per cent. The logs of this computer give its shape, and every number that was read holds it in place. */
export function weekCurve({ week, points, curve }: Pick<GuardData, 'week' | 'points' | 'curve'>): [number, number][] {
  if (!week) return []
  const begin = week.resets_at - 7 * 86_400
  const known: [number, number][] = [[begin, 0], ...points.filter(([t]) => t > begin && t < week.read_at), [week.read_at, week.percent]]
  let total = 0
  const sums = curve.map(([t, w]): [number, number] => [t, (total += w)])
  const upTo = (t: number) => { let s = 0; for (const [x, sum] of sums) { if (x >= t) break; s = sum } return s }
  const out: [number, number][] = [known[0]!]
  for (let i = 1; i < known.length; i++) {
    const [[t0, p0], [t1, p1]] = [known[i - 1]!, known[i]!]
    const [w0, w1] = [upTo(t0), upTo(t1)]
    if (w1 > w0) for (const [t, s] of sums) if (t > t0 && t < t1) out.push([t, p0 + ((s - w0) / (w1 - w0)) * (p1 - p0)])
    out.push([t1, p1])
  }
  return out
}

/** When a line is reached if it goes on like in the last day. Nothing where that is after the reset. */
export function reaches(line: readonly [number, number][], at: number, week: Week): number | null {
  const [t, p] = line.at(-1) ?? [0, 0]
  const day = line.findLast(([x]) => x <= t - 86_400) ?? line[0]
  if (!day || t - day[0] < 3600 || p >= at) return null
  const pace = (p - day[1]) / (t - day[0])
  const then = t + (at - p) / pace
  return pace > 0 && then < week.resets_at ? then : null
}

/** Places labels beside their lines without one lying on another. `at` is where each wants to be, from the top down. */
export function apart(at: readonly number[], tall: number, room: number): number[] {
  const out = at.map((y) => y)
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i]!, i ? out[i - 1]! + tall : 0)
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i]!, i === out.length - 1 ? room - tall : out[i + 1]! - tall)
  return out
}

export const CALLS = 'guard:calls'
const own = (control: Switch['control'], key: string, state: State): Switch => ({ control, key, own: state, inherited: 'off', shared: false, choices: [] })
export const callsOf = (g: GuardData) => own('guard', 'calls', g.in_place ? 'on' : 'inherit')
export const lineOf = (g: GuardData) => own('guard', 'status', g.status ? 'on' : 'inherit')
/** All of the other guard that has to go when this one comes: two would get in each other's way. */
export const partsOf = (g: GuardData) => [...g.rival.hooks, ...g.rival.jobs].filter((p) => p.own === 'on').map((p) => own(p.control, p.key, p.own))

/** Puts this guard in place and takes the other one out, as choices that wait for Apply. A status line that is nobody's guard stays. */
export function putInPlace(drafts: Drafts, g: GuardData): Drafts {
  const line = g.rival.status || !g.other_line ? pick(drafts, GLOBAL, lineOf(g), 'on') : drafts
  return partsOf(g).reduce((d, s) => pick(d, GLOBAL, s, 'off'), pick(line, GLOBAL, callsOf(g), 'on'))
}
export function takeOut(drafts: Drafts, g: GuardData): Drafts {
  return pick(pick(drafts, GLOBAL, callsOf(g), 'inherit'), GLOBAL, lineOf(g), 'inherit')
}
/** Forgets the waiting choices about guards. */
export const leaveAsIs = (drafts: Drafts, g: GuardData): Drafts => [callsOf(g), lineOf(g), ...partsOf(g)].reduce((d, s) => pick(d, GLOBAL, s, s.own), drafts)
export const waitsForPlace = (drafts: Drafts) => drafts[GLOBAL]?.[CALLS]
export const isGuards = (ref: string) => ref.startsWith('limit:WAVETHUNDER_')
export const refOf = (x: Line | 'ask' | 'hourly') => refId({ control: 'limit', key: KEY[x] })

/** When the way up passed this line. */
export function crossed(line: readonly [number, number][], at: number): number | null {
  const i = line.findIndex(([, p]) => p >= at)
  if (i < 1) return null
  const [[t0, p0], [t1, p1]] = [line[i - 1]!, line[i]!]
  return p1 === p0 ? t1 : t0 + ((at - p0) / (p1 - p0)) * (t1 - t0)
}
/** A time that is only an estimate says no more than half hours. */
export const half = (t: number) => Math.round(t / 1800) * 1800

/** How long until then or since, in the words of a person. */
export function span(secs: number): string {
  const [m, h] = [Math.round(secs / 60), Math.round(secs / 3600)]
  const [d, rest] = [Math.floor(h / 24), h % 24]
  if (m < 1) return 'less than a minute'
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'}`
  if (h < 48) return `${h} ${h === 1 ? 'hour' : 'hours'}`
  return `${d} days${rest > 0 ? ` and ${rest} ${rest === 1 ? 'hour' : 'hours'}` : ''}`
}
export const day = (t: number) => new Date(t * 1000).toLocaleString('en', { weekday: 'long', hour: 'numeric', minute: '2-digit' }).replace(' at ', ', ')

// ---- where the tokens go

export type Why = 'full' | 'waits' | 'looks' | 'helpers' | 'heavy'
export interface Spender { session: string; project: string; title: string | null; last: number; tokens: number; wasted: number; idle: number; answers: number; context: number; waits: number; short: number; looks: number; full: number; helpers: number; heavy: number; why: Why[] }
export interface Spent { read_at: number; count: number; tokens: number; wasted: number; idle: number; answers: number; sessions: Spender[] }

/** A large number as a person says it. */
export function tokens(n: number): string {
  if (n >= 999.5e6) return `${(n / 1e9).toFixed(1).replace('.0', '')} billion`
  if (n >= 1e6) return `${Math.round(n / 1e6)} million`
  return n >= 1000 ? `${Math.round(n / 1000)} thousand` : String(n)
}
