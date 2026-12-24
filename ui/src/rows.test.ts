import { expect, test } from 'vitest'
import { type Item, type Project, type State, GLOBAL, groundOf, weights } from './model'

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
