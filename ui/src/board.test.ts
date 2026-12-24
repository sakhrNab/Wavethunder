import { expect, test } from 'vitest'
import { light, linesOf } from './Grid'
import { type Item, type Project, startupSources } from './model'
import { scaleFor } from './story'

const item = (id: string, kind: Item['kind'], scope: Item['scope'], tokens: number): Item => ({ id, kind, name: id, scope, when: 'startup', chars: 0, tokens, count: 1, used: null, builtin: false, switch: null, why: null })
const project = (id: string, items: Item[]): Project => ({ id, name: id, path: `/${id}`, exists: true, worktree: false, temporary: false, sessions: 1, last_used: 1, version: null, start_tokens: 100, unexplained_tokens: 7, use_sessions: 1, items, timeline: [], timeline_messages: 0, compactions: [] })

test('the board counts every source once, also one that is global in one project and own in another', () => {
  const a = project('a', [item('server', 'mcp', 'project', 30), item('mine', 'mcp', 'project', 5), item('note', 'memory', 'project', 4), item('sys', 'system', 'fixed', 9)])
  const b = project('b', [item('server', 'mcp', 'global', 40), item('rules', 'instructions', 'global', 8)])
  const lines = linesOf([a, b], a)
  for (const p of [a, b]) {
    const shown = lines.flatMap((l) => l.at(p).map((s) => s.id)).sort()
    expect(shown).toEqual(startupSources(p).map((s) => s.id).sort())
  }
})

test('more tokens never get less light', () => {
  const steps = [0, 149, 150, 700, 1500, 3000, 7000, 20_000].map(light)
  expect(steps).toEqual([...steps].sort((a, b) => a - b))
  expect(new Set(steps).size).toBe(7)
})

test('a scale ends on round numbers and holds the largest value', () => {
  for (const n of [1, 950, 49_700, 67_000, 75_500, 160_000]) expect(scaleFor(n)[0]).toBeGreaterThanOrEqual(n)
  expect(scaleFor(67_000)).toEqual([75_000, 50_000, 25_000, 0])
})
