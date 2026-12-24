import { expect, test } from 'vitest'
import { type Item, type Project, type State, type TimelineData, GLOBAL, countLoaded, groundOf, idle, noUse, weights, withLoaded } from './model'

const skill = (key: string, tokens: number): Item => ({ id: key, kind: 'skill', name: key, scope: 'global', when: 'startup', chars: 0, tokens, count: 1, used: null, builtin: false, switch: { control: 'skill', key, own: 'inherit', inherited: 'on', shared: false, choices: [] }, why: null })
const project = (id: string, items: Item[]): Project => ({ id, name: id, path: `/${id}`, exists: true, worktree: false, temporary: false, sessions: 1, last_used: 1, version: null, start_tokens: 100, unexplained_tokens: 7, use_sessions: 1, items, timeline: [], timeline_messages: 0, compactions: [] })
const ground = groundOf([project('here', [skill('big', 400)]), project('there', [skill('big', 500), skill('other', 60)])], {})
const of = (setup: string, ref: string, a: State, b: State, past = false) => weights(ground, setup, ref, [a, b], past)

test('what goes off weighs what this project loaded, not what another one did', () => {
  expect(of('here', 'skill:big', 'on', 'off')).toEqual({ was: 400 })
  expect(of('here', 'skill:other', 'on', 'off')).toEqual({})
  expect(of(GLOBAL, 'skill:big', 'on', 'off')).toEqual({ was: 500 })
  // Gone already: the last session here cannot have it any more.
  expect(of('here', 'skill:other', 'on', 'off', true)).toEqual({ was: 60 })
})

test('what comes on weighs what it did where it loaded', () => {
  expect(of('here', 'skill:other', 'off', 'on')).toEqual({ now: 60 })
  expect(of('here', 'skill:big', 'on', 'name')).toEqual({ was: 500, now: 2 })
})

test('a choice that changes nothing at the start carries no number', () => {
  expect(of('here', 'skill:big', 'off', 'off')).toEqual({})
  expect(of('here', 'skill:big', 'manual', 'off')).toEqual({})
})

test('a thing that arrived today is not called unused, however many sessions there were before it', () => {
  const server = (key: string): Item => ({ ...skill(key, 700), kind: 'mcp', used: 0, switch: { control: 'server', key, own: 'inherit', inherited: 'on', shared: false, choices: ['on', 'off'] } })
  const p = { ...project('p', [server('old'), server('new')]), use_sessions: 12 }
  const things = ['old', 'new'].map((item) => ({ item, kind: 'mcp', name: item }))
  // Twenty sessions had the old one, only the newest had the new one. Uses were counted in the last twelve.
  const data: TimelineData = { things, projects: [{ id: 'p', sessions: Array.from({ length: 20 }, (_, i) => [i, 100, i === 19 ? [0, 1] : [0]]) }] }
  const [seen] = withLoaded([p], countLoaded([p], data))
  expect(seen!.items.map((i) => i.loaded)).toEqual([12, 1])
  expect(idle(seen!).map((s) => s.name)).toEqual(['old'])
  // Without the timeline nothing is known, so nothing is claimed.
  expect(idle(withLoaded([p], countLoaded([p], null))[0]!)).toEqual([])
  expect([noUse(12), noUse(1), noUse(0)]).toEqual(['No use found in 12 sessions', 'No use yet, only in 1 session', 'No use yet'])
})
