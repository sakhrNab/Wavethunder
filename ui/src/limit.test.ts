import { expect, test } from 'vitest'
import { COMPACT, FORCE, LAYERS, type Limit, MODEL, fromSetting, optionsOf, room, toSetting, valueOf, voiceOf } from './limit'
import { GLOBAL, type Project, type Switch, flipOne, pick, refName, reset, sayState, stateOf, totals } from './model'
import { differing, forOne, groundForOne, picksOf, projectForOne, since } from './alone'

const limit = (o: Partial<Limit>): Limit => ({ control: 'limit', key: LAYERS, own: 'inherit', inherited: 'inherit', shared: false, choices: ['inherit'], kind: 'number', least: 1, most: 3, usual: 3, ...o })
const sw = (o: Partial<Switch>): Switch => ({ control: 'skill', key: 'x', own: 'inherit', inherited: 'on', shared: false, choices: ['inherit', 'on', 'name', 'manual', 'off'], ...o })

test('compacting is said as the size at which it happens, and written as the room Claude Code wants', () => {
  expect(toSetting(COMPACT, 150_000)).toBe('=183000')
  expect(fromSetting(COMPACT, '=183000')).toBe(150_000)
  expect(sayState({ control: 'limit', key: COMPACT }, '=183000')).toBe('150k tokens')
  expect(sayState({ control: 'limit', key: MODEL }, '=haiku')).toBe('Haiku')
  expect(sayState({ control: 'limit', key: MODEL }, 'other')).toBe('Set by hand')
  expect(refName({ control: 'limit', key: COMPACT })).toBe('Compact at')
})

test('a limit nobody set is left to Claude Code, also when a global one is taken back', () => {
  const l = limit({ inherited: '=2' })
  expect([valueOf(l, 'p', {}), voiceOf(l, 'p', {})]).toEqual([2, 'above'])
  const d = { [GLOBAL]: { [`limit:${LAYERS}`]: 'inherit' as const } }
  expect([stateOf(l, 'p', d), valueOf(l, 'p', d), voiceOf(l, 'p', d)]).toEqual(['inherit', 3, 'claude'])
  expect(voiceOf(limit({ own: '=1' }), 'p', {})).toBe('here')
  expect(reset({}, { p: [{ control: 'limit', key: LAYERS, state: '=1' }] }, ['p'])).toEqual({ p: { [`limit:${LAYERS}`]: 'inherit' } })
})

test('the buttons of a limit name what holds anyway first, and never twice', () => {
  const labels = (l: Limit, one = false) => optionsOf(l, 'p', {}, one).map((o) => o.label)
  expect(labels(limit({}))).toEqual(['Default: 3', '1', '2'])
  expect(labels(limit({ inherited: '=2' }))).toEqual(['Global: 2', '1'])
  expect(labels(limit({ inherited: '=2' }), true)).toEqual(['Project: 2', '1'])
  expect(labels(limit({ key: MODEL, kind: 'model', usual: null }))).toEqual(['Claude decides', 'Haiku', 'Sonnet', 'Opus', 'Fable'])
  expect(labels(limit({ key: COMPACT, usual: 400_000, own: '=273000' }))).toEqual(['Default: 367k', '100k', '150k', '200k', '240k', '300k', '500k', '967k'])
})

test('the axis is the whole room, and only longer where a session was', () => {
  expect(room(9_000)).toEqual({ top: 1_000_000, steps: [200_000, 400_000, 600_000, 800_000, 1_000_000] })
  expect(room(1_020_000).top).toBe(1_200_000)
})

test('for one session the project is the default, and what it blocks for good offers no choice', () => {
  expect(forOne(sw({ own: 'off' }))).toMatchObject({ own: 'inherit', inherited: 'off' })
  const back = flipOne({}, 'p', forOne(sw({ own: 'off' })), true)
  expect(back).toEqual({ p: { 'skill:x': 'on' } })
  expect(flipOne(back, 'p', forOne(sw({ own: 'off' })), false)).toEqual({ p: { 'skill:x': 'off' } })
  const server = sw({ control: 'server', own: 'off', choices: ['inherit', 'off'] })
  expect(forOne(server).choices).toEqual([])
  expect(flipOne({}, 'p', forOne(server), true)).toEqual({})
  expect(forOne(sw({ control: 'server', choices: ['inherit', 'off'] })).choices).toEqual(['inherit', 'off'])
})

test('only what really differs from the project is kept for a session', () => {
  const ground = groundForOne({ set: { [GLOBAL]: [{ control: 'skill', key: 'a', state: 'off' }], p: [{ control: 'limit', key: LAYERS, state: '=2' }] }, size: () => 0, loaded: () => 0 }, 'p', [sw({ key: 'b', own: 'name' })])
  expect(differing({ 'skill:a': 'off', 'skill:b': 'name', 'skill:c': 'on', [`limit:${LAYERS}`]: '=2', [`limit:${FORCE}`]: 'on', 'skill:d': 'off' }, ground)).toEqual({ [`limit:${FORCE}`]: 'on', 'skill:d': 'off' })
})

test('one session weighs less only by its own choices, and a limit weighs nothing', () => {
  const item = { id: 'x', kind: 'skill' as const, name: 'x', scope: 'global' as const, when: 'startup' as const, chars: 0, tokens: 100, count: 1, used: 0, builtin: false, why: null, switch: sw({}) }
  const p = projectForOne({ id: 'p', name: 'p', path: '', exists: true, worktree: false, temporary: false, sessions: 1, last_used: 0, version: null, start_tokens: 1000, unexplained_tokens: 0, use_sessions: 1, items: [item], timeline: [], timeline_messages: 0, compactions: [] } satisfies Project)
  expect(totals(p, { p: { 'skill:x': 'off', [`limit:${FORCE}`]: 'on' } })).toMatchObject({ after: 900, unknown: 0 })
  expect(pick({}, 'p', limit({}), '=1')).toEqual({ p: { [`limit:${LAYERS}`]: '=1' } })
})

test('a choice made after a session was opened is not in it yet', () => {
  const own = { session: 's', project: 'p', made_at: 1, started: true, command: '', picks: [{ control: 'skill' as const, key: 'a', state: 'off' as const, at: 5 }, { control: 'skill' as const, key: 'b', state: 'off' as const, at: 20 }] }
  expect([since(own, 10), since(own, 30), since(undefined, 0)]).toEqual([1, 0, 0])
  // The guard reads its lines at every call.
  expect(since({ ...own, picks: [{ control: 'limit', key: 'WAVETHUNDER_WEEK_PAUSE', state: '=97', at: 20 }] }, 10)).toBe(0)
  expect(picksOf(own)).toEqual({ 'skill:a': 'off', 'skill:b': 'off' })
})
