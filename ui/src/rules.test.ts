import { expect, test } from 'vitest'
import { type GuardData, KEY, type Rules, type Watched, apart, fateOf, leaveAsIs, numberOf, putInPlace, reaches, rulesOf, rulesWith, span, stepOf, tokens, weekCurve, crossed, half } from './rules'
import { type Limit, optionsOf } from './limit'
import { GLOBAL, refName, sayState } from './model'

const rules: Rules = { note: 60, save: 70, warn: 85, pause: 90, context_warn: 200_000, context_stop: 400_000, per_hour: 8, wait: 240, ask: false, at_once: null, small: false }
const gate = (o: Partial<Limit> = {}): Limit => ({ control: 'limit', key: KEY.pause, own: 'inherit', inherited: 'inherit', shared: false, choices: ['inherit'], kind: 'number', least: 1, most: 100, usual: 90, off: true, ...o })
const one = (o: Partial<Watched>) => ({ stopped: false, alone: false, context: 0, rules, ...o }) as Watched

test('what happens to a session is said in the order of the engine', () => {
  const say = (o: Partial<Watched>, percent: number | null, r = rules) => fateOf(one(o), r, percent)
  expect([say({}, 89.9), say({}, 90), say({ alone: true }, 96), say({ stopped: true }, 96)]).toEqual(['free', 'refused', 'waits', 'still'])
  expect([say({ context: 200_000 }, 10), say({ context: 400_000 }, 10), say({ context: 400_000 }, 95)]).toEqual(['noted', 'handover', 'refused'])
  expect([say({}, 99, { ...rules, pause: null }), say({}, null)]).toEqual(['free', 'free'])
  expect([stepOf(rules, 59), stepOf(rules, 72), stepOf(rules, 88)]).toEqual([null, 'save', 'warn'])
})

test('a line can be moved or switched off, and a session with its own keeps it', () => {
  const by = new Map([[KEY.pause, gate()]])
  const draft = (s: '=97' | 'off') => ({ [GLOBAL]: { [`limit:${KEY.pause}`]: s } })
  expect(numberOf(gate(), GLOBAL, {})).toBe(90)
  expect(numberOf(gate(), GLOBAL, draft('off'))).toBeNull()
  const then = rulesWith(rules, by, GLOBAL, draft('=97'))
  expect(then.pause).toBe(97)
  expect(rulesOf(one({}), rules, then).pause).toBe(97)
  expect(rulesOf(one({ rules: { ...rules, pause: 50 } }), rules, then).pause).toBe(50)
  expect(optionsOf(gate({ key: KEY.per_hour, usual: 8 }), GLOBAL, {}, false).map((o) => o.label)).toEqual(['Usual: 8', '4', '12', '20', 'Off'])
  expect([sayState(gate(), 'inherit'), sayState(gate(), 'off'), sayState(gate(), '=97')]).toEqual(['As usual, at 90%', 'Off', 'at 97%'])
})

test('the curve ends at the number that was read and passes through the ones before', () => {
  const week = { percent: 80, resets_at: 7 * 86_400, read_at: 4000 }
  const curve: [number, number][] = [[600, 1], [1200, 1], [2400, 2], [3600, 0]]
  expect(weekCurve({ week, points: [], curve })).toEqual([[0, 0], [600, 20], [1200, 40], [2400, 80], [3600, 80], [4000, 80]])
  expect(weekCurve({ week, points: [[2000, 10]], curve })).toEqual([[0, 0], [600, 5], [1200, 10], [2000, 10], [2400, 80], [3600, 80], [4000, 80]])
  expect(weekCurve({ week: null, points: [], curve })).toEqual([])
  const line: [number, number][] = [[0, 0], [100_000, 50]]
  expect(reaches(line, 100, { ...week, resets_at: 300_000 })).toBe(200_000)
  expect(reaches(line, 100, { ...week, resets_at: 150_000 })).toBeNull()
  expect(reaches(line, 40, { ...week, resets_at: 300_000 })).toBeNull()
})

test('labels never lie on each other and stay inside', () => {
  expect(apart([26, 40, 79, 106], 60, 264)).toEqual([24, 84, 144, 204])
  expect(apart([0, 0, 0], 60, 264)).toEqual([0, 60, 120])
  expect(apart([250, 255, 260], 60, 264)).toEqual([84, 144, 204])
})

test('this guard takes the place of another as a whole, and leaves a status line that is no guard', () => {
  const part = (control: 'hook' | 'job', key: string, own: 'on' | 'off') => ({ control, key, name: key, own, runs: true })
  const g = { in_place: false, status: false, other_line: true, rival: { hooks: [part('hook', 'python3 a/old.py', 'on')], jobs: [part('job', 'com.a', 'on'), part('job', 'com.b', 'off')], status: true, off: null } } as unknown as GuardData
  const all = { 'guard:status': 'on', 'guard:calls': 'on', 'hook:python3 a/old.py': 'off', 'job:com.a': 'off' }
  expect(putInPlace({}, g)[GLOBAL]).toEqual(all)
  expect(leaveAsIs({ [GLOBAL]: { ...all, 'skill:x': 'off' } } as never, g)[GLOBAL]).toEqual({ 'skill:x': 'off' })
  expect(putInPlace({}, { ...g, rival: { hooks: [], jobs: [], status: false, off: null } })[GLOBAL]).toEqual({ 'guard:calls': 'on' })
  expect([refName({ control: 'hook', key: 'python3 a/old.py --x' }), refName({ control: 'guard', key: 'calls' })]).toEqual(['old.py', 'Usage guard'])
})

test('times and amounts are said in words', () => {
  expect([20, 60, 1740, 7200, 3 * 86_400 + 7200].map(span)).toEqual(['less than a minute', '1 minute', '29 minutes', '2 hours', '3 days and 2 hours'])
  expect([1_076_616_049, 368_000_000, 1200].map(tokens)).toEqual(['1.1 billion', '368 million', '1 thousand'])
})

test('a time never says 24 hours beside its days', () => {
  expect([20, 3000, 3 * 3600, 3 * 86_400 - 20, 4 * 86_400 + 3700].map(span)).toEqual(['less than a minute', '50 minutes', '3 hours', '3 days', '4 days and 1 hour'])
})

test('a line is crossed between two known numbers', () => {
  const way: [number, number][] = [[0, 0], [100, 50], [200, 50], [300, 90]]
  expect([25, 50, 70, 95].map((n) => crossed(way, n))).toEqual([50, 100, 250, null])
  expect(half(3700)).toBe(3600)
})
