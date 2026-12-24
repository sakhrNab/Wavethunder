import { expect, test } from 'vitest'
import { type Item, type Project, choiceOf, choose, flip, hookLevels, idle, isOff, k, labels, layersOf, othersWith, sourcesOf, totals, useText } from './model'

const item = (o: Partial<Item>): Item => ({ id: 'x', kind: 'connector', name: 'X', scope: 'global', when: 'startup', chars: 0, tokens: 100, count: 1, used: 0, ...o })
const project = (items: Item[], o: Partial<Project> = {}): Project => ({
  id: 'p', name: 'app', path: '~/a/app', exists: true, worktree: false, temporary: false, sessions: 1, last_used: 0, version: null,
  start_tokens: 1000, unexplained_tokens: 500, use_sessions: 3, items, timeline: [], timeline_messages: 0, compactions: [], ...o,
})

test('switching off a startup source lowers the total, a repeating hook does not', () => {
  const p = project([item({ id: 'a' }), item({ id: 'h', kind: 'hook', when: 'message', used: null })])
  expect(totals(p, { p: ['a', 'h'] })).toMatchObject({ now: 1000, after: 900, saved: 100 })
})

test('the fixed part can never be switched off', () => {
  expect(totals(project([]), { p: ['fixed', 'rest'] })).toMatchObject({ saved: 0, byScope: { fixed: 0, rest: 500 } })
})

test('skills are one source, and unknown use is never reported as zero', () => {
  const p = project([
    item({ id: 's1', kind: 'skill', used: 0 }), item({ id: 's2', kind: 'skill', used: 2 }),
    item({ id: 'm', kind: 'memory', scope: 'project', used: null }),
  ])
  const by = (id: string) => sourcesOf(p).find((x) => x.id === id)!
  expect(by('skills:global')).toMatchObject({ tokens: 200, used: 2 })
  expect(useText(by('m'), p)).toBe('Use cannot be measured')
  expect(idle(p)).toEqual([])
})

test('a connector known only by its id gets a readable name', () => {
  const p = project([item({ id: 'u', name: '1a59c906-04da-4f00-9a11-000000000000' })])
  expect(sourcesOf(p).some((s) => s.name === 'Unnamed connector (1a59c906)')).toBe(true)
})

test('layers run from fixed to global to this project and lose no tokens', () => {
  const p = project([item({ id: 'a' }), item({ id: 'b', scope: 'project' }), item({ id: 'c', kind: 'skill' })])
  const l = layersOf(p)
  expect(l.map((x) => x.scope)).toEqual(['rest', 'global', 'global', 'project'])
  expect(l.reduce((n, x) => n + x.tokens, 0)).toBe(800)
})

test('"off here" leaves other projects alone, "only here" switches them off, "everywhere" restores all', () => {
  const a = project([item({ id: 'x' })], { id: 'a' })
  const b = project([item({ id: 'x' })], { id: 'b' })
  const c = project([], { id: 'c' })
  const ps = [a, b, c]
  const off = choose({}, ps, 'a', ['x'], 'off')
  expect([isOff(off, 'a', 'x'), isOff(off, 'b', 'x'), choiceOf(off, ps, 'a', 'x')]).toEqual([true, false, 'off'])
  const only = choose(off, ps, 'a', ['x'], 'only')
  expect([isOff(only, 'a', 'x'), isOff(only, 'b', 'x'), isOff(only, 'c', 'x'), choiceOf(only, ps, 'a', 'x')]).toEqual([false, true, false, 'only'])
  const all = choose(only, ps, 'a', ['x'], 'everywhere')
  expect([isOff(all, 'b', 'x'), choiceOf(all, ps, 'a', 'x')]).toEqual([false, 'everywhere'])
})

test('a source no other project loads has no "only here" state', () => {
  const ps = [project([item({ id: 'x' })], { id: 'a' }), project([], { id: 'b' })]
  expect(othersWith(ps, 'a', 'x')).toEqual([])
})

test('"only here" covers repeating hooks as well', () => {
  const hook = item({ id: 'h', kind: 'hook', when: 'message', used: null })
  const ps = [project([hook], { id: 'a' }), project([hook], { id: 'b' })]
  expect(choiceOf(choose({}, ps, 'a', ['h'], 'only'), ps, 'a', 'h')).toBe('only')
})

test('the plain switch changes one project and never doubles an entry', () => {
  const off = flip(flip({}, 'a', ['x'], false), 'a', ['x', 'y'], false)
  expect(off).toEqual({ a: ['x', 'y'] })
  expect(flip(off, 'a', ['x'], true)).toEqual({ a: ['y'] })
})

test('hook text piles up and drops when the session is compacted', () => {
  const at = (n: number) => ({ at: n, when: 'message' as const, chars: 400 })
  const l = hookLevels(project([], { timeline: [at(0), at(1), at(3)], compactions: [3] }))
  expect(l.slice(0, 5)).toEqual([100, 200, 200, 100, 100])
})

test('sizes read well at every scale', () => {
  expect([462, 66_032, 66_000, 999_600, 1_196_000].map(k)).toEqual(['462', '66k', '66k', '1M', '1.2M'])
})

test('projects with the same name get their parent folder', () => {
  const l = labels([project([], { id: '1' }), project([], { id: '2', path: '~/b/app' })])
  expect([...l.values()]).toEqual(['app (a)', 'app (b)'])
})
