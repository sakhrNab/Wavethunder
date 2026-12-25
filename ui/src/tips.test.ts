import { expect, test } from 'vitest'
import { GLOBAL, type Item, type Project, type Switch, loads, refId, stateOf } from './model'
import { type Tip, leave, standing, take, wants } from './tips'

const skill: Switch = { control: 'skill', key: 'x', own: 'inherit', inherited: 'on', shared: false, choices: ['inherit', 'on', 'name', 'manual', 'off'] }
const server: Switch = { control: 'server', key: 'mail', own: 'inherit', inherited: 'on', shared: false, choices: ['inherit', 'off'] }
const project = (id: string, ...switches: Switch[]) => ({ id, items: switches.map((s): Partial<Item> => ({ id: s.key, switch: s })) }) as Project
const tip = (s: Switch, o: Partial<Tip> = {}): Tip => ({ control: s.control, key: s.key, act: 'off', why: '', keep: [], ...o })
const [a, b, c] = [project('a', skill, server), project('b', skill, server), project('c', skill)]
const where = (s: Switch) => ({ projects: [a, b, c], set: {}, switches: new Map([[refId(s), s]]) })

test('advice for one project only touches that project', () => {
  const w = wants(tip(skill, { act: 'manual' }), 'a', where(skill))
  const d = take(w, {})
  expect(d).toEqual({ a: { 'skill:x': 'manual' } })
  expect([standing(w, {}), standing(w, d), standing(w, leave(w, d))]).toEqual(['open', 'waits', 'open'])
})

test('what is not needed goes off globally and stays on where it is needed', () => {
  const s = { ...skill, choices: ['on', 'name', 'manual', 'off'] as Switch['choices'] }
  const w = wants(tip(s, { keep: ['b'] }), GLOBAL, where(s))
  const d = take(w, {})
  expect([d[GLOBAL], d.a, d.b]).toEqual([{ 'skill:x': 'off' }, undefined, { 'skill:x': 'on' }])
  expect(['a', 'b', 'c'].map((p) => loads(stateOf(skill, p, d)))).toEqual([false, true, false])
  expect(standing(w, d)).toBe('waits')
})

test('a connector has no global switch, so it goes off in each project that does not need it', () => {
  const w = wants(tip(server, { keep: ['b'] }), GLOBAL, where({ ...server, choices: [] }))
  expect(take(w, {})).toEqual({ a: { 'server:mail': 'off' } })
})

test('what is so already is done, and a long text has nothing to switch', () => {
  const off = { ...skill, own: 'off' as const }
  expect(standing(wants(tip(off), 'a', where(off)), {})).toBe('done')
  expect(standing(wants(tip(skill, { act: 'shorten' }), 'a', where(skill)), {})).toBe('none')
})
