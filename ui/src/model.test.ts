import { expect, test } from 'vitest'
import { GLOBAL, type Item, type Project, type Report, type Switch, draftsOf, flip, flipOne, fromBox, hookLevels, idle, inProject, isOn, k, labels, layersOf, learnNames, locked, lineEnd, lines, live, noSwitch, partName, partOf, pick, refName, reset, sourcesOf, stateOf, toBox, totals } from './model'

const sw = (o: Partial<Switch> = {}): Switch => ({ control: 'skill', key: 'x', own: 'inherit', inherited: 'on', shared: false, choices: ['inherit', 'on', 'name', 'manual', 'off'], ...o })
const item = (o: Partial<Item>): Item => {
  const id = o.id ?? 'x'
  return { id, kind: 'connector', name: 'X', scope: 'global', when: 'startup', chars: 0, tokens: 100, count: 1, used: 0, builtin: false, why: null, switch: sw({ control: 'server', key: id, choices: ['inherit', 'off'] }), ...o }
}
const project = (items: Item[], o: Partial<Project> = {}): Project => ({
  id: 'p', name: 'app', path: '~/a/app', exists: true, worktree: false, temporary: false, sessions: 1, last_used: 0, version: null,
  start_tokens: 1000, unexplained_tokens: 500, use_sessions: 3, items, timeline: [], timeline_messages: 0, compactions: [], ...o,
})

test('a choice in one project never reaches another', () => {
  const a = project([item({})], { id: 'a' })
  const b = project([item({})], { id: 'b' })
  const d = flip({}, a, sourcesOf(a).filter((s) => s.id === 'x'), false)
  expect([totals(a, d).saved, totals(b, d).saved]).toEqual([100, 0])
  expect(Object.keys(d)).toEqual(['a'])
})

test('a global choice reaches projects that follow it, and no project with its own setting', () => {
  const d = pick({}, GLOBAL, sw(), 'off')
  expect(stateOf(sw(), 'p', d)).toBe('off')
  expect(stateOf(sw({ own: 'on' }), 'p', d)).toBe('on')
  expect(stateOf(sw({ shared: true }), 'p', d)).toBe('on')
})

test('a project cannot undo a global block for connectors, but can for skills', () => {
  expect(stateOf(sw({ control: 'server', inherited: 'off', own: 'on' }), 'p', {})).toBe('off')
  expect(stateOf(sw({ inherited: 'off', own: 'on' }), 'p', {})).toBe('on')
})

test('switching off and on again leaves nothing to apply', () => {
  for (const s of [sw(), sw({ own: 'name' }), sw({ own: 'on', inherited: 'off' })]) {
    expect(flipOne(flipOne({}, 'p', s, false), 'p', s, true)).toEqual({ p: {} })
  }
})

test('switching on something that is off globally sets it here only', () => {
  expect(flipOne({}, 'p', sw({ inherited: 'off' }), true)).toEqual({ p: { 'skill:x': 'on' } })
  expect(flipOne({}, 'p', sw({ own: 'off' }), true)).toEqual({ p: { 'skill:x': 'inherit' } })
})

test('a name alone costs less than the whole entry, and typed-only costs nothing', () => {
  const s = (own: Switch['own']) => { const p = project([item({ kind: 'skill', name: 'abcde', switch: sw({ own }) })]); return totals(p, {}).byScope.global }
  expect([s('on'), s('name'), s('manual'), s('off')]).toEqual([100, 4, 0, 0])
})

test('what has no switch cannot be switched, and is never suggested', () => {
  const p = project([item({ switch: null, why: 'app' })])
  const s = sourcesOf(p).find((x) => x.id === 'x')!
  const d = flip({}, p, [s], false)
  expect([noSwitch(s), isOn(s, p, d), live(s, p, d), idle(p).length]).toEqual([true, true, 100, 0])
  expect(totals(p, d)).toMatchObject({ saved: 0, byScope: { rest: 500 } })
})

test('something switched on that the last session did not have is counted as unknown', () => {
  expect(totals(project([]), { p: { 'skill:new': 'on', 'skill:old': 'off' } }).unknown).toBe(1)
})

test('skills are one source, and unknown use is never reported as zero', () => {
  const p = project([
    item({ id: 's1', kind: 'skill', used: 0 }), item({ id: 's2', kind: 'skill', used: 2 }),
    item({ id: 'b1', kind: 'skill', builtin: true }), item({ id: 'm', kind: 'memory', scope: 'project', used: null }),
  ])
  const by = (id: string) => sourcesOf(p).find((x) => x.id === id)!
  expect(by('skills:global')).toMatchObject({ tokens: 200, used: 2 })
  expect(by('skills:builtin').tokens).toBe(100)
  expect(idle(p)).toEqual([])
})

test('a connector known only by its id gets the name the Claude app has for it, wherever it is spelled', () => {
  const id = '0a1b2c3d-1111-5222-8333-444455556666'
  learnNames({ names: { [id]: 'Notes (Claude app)' } } as unknown as Report)
  const p = project([item({ id: 'u', name: id })])
  expect(sourcesOf(p).some((s) => s.name === 'Notes (Claude app)')).toBe(true)
  expect(refName({ control: 'tool', key: `mcp__${id}` })).toBe('Notes (Claude app)')
})

test('layers run from fixed to global to this project and lose no tokens', () => {
  const l = layersOf(project([item({ id: 'a' }), item({ id: 'b', scope: 'project' }), item({ id: 'c', kind: 'skill' })]))
  expect(l.map((x) => x.scope)).toEqual(['rest', 'global', 'global', 'project'])
  expect(l.reduce((n, x) => n + x.tokens, 0)).toBe(800)
})

test('saved choices come back as they were', () => {
  expect(draftsOf([{ setup: '', control: 'memory', key: 'auto', state: 'off' }, { setup: 'p', control: 'skill', key: 'a:b', state: 'name' }])).toEqual({ '': { 'memory:auto': 'off' }, p: { 'skill:a:b': 'name' } })
  expect(refName({ control: 'instructions', key: '/x/y/app/CLAUDE.md' })).toBe('app/CLAUDE.md')
})

test('hook text piles up and drops when the session is compacted', () => {
  const at = (n: number) => ({ at: n, when: 'message' as const, chars: 265 })
  const l = hookLevels(project([], { timeline: [at(0), at(1), at(3)], compactions: [3] }))
  expect(l.slice(0, 5)).toEqual([100, 200, 200, 100, 100])
})

test('every group on the overview is one part of a list, and opens as exactly that part', () => {
  const skill = (id: string, o: Partial<Item> = {}) => item({ id, kind: 'skill', name: id, switch: sw({ key: id }), ...o })
  const p = project([
    skill('mine'), skill('second'), skill('loop', { builtin: true }), skill('here', { scope: 'project' }), skill('app:pdf', { switch: null, why: 'app' }),
    skill('helper', { kind: 'agent' }), skill('Explore', { kind: 'agent', builtin: true }),
  ])
  const groups = sourcesOf(p).filter((s) => s.family === 'skills')
  expect(groups.map((s) => [s.name, s.items.map((i) => i.id)])).toEqual(expect.arrayContaining([
    ['Your global skills', ['mine', 'second']], ['Built-in skills', ['loop']], ["This project's skills", ['here']], ['Skills from an app', ['app:pdf']],
    ['Your global subagents', ['helper']], ['Built-in subagents', ['Explore']],
  ]))
  for (const s of groups) {
    const part = partOf(s.items[0]!)
    expect(p.items.filter((i) => i.kind === s.items[0]!.kind && partOf(i) === part)).toEqual(s.items)
    expect(s.name).toBe(partName(s.items[0]!.kind === 'skill' ? 'skills' : 'subagents', part))
  }
})

test('each built-in tool stands alone, and only the needed ones are locked', () => {
  const p = project([
    item({ id: 'a', kind: 'tool', name: 'Workflow', builtin: true, switch: sw({ control: 'tool', key: 'Workflow', choices: ['inherit', 'off'] }) }),
    item({ id: 'b', kind: 'tool', name: 'Bash', builtin: true, scope: 'fixed', switch: null, why: 'needed' }),
  ])
  const own = sourcesOf(p).filter((s) => s.family === 'core' && s.items.length > 0)
  expect(own.map((s) => [s.name, locked(s), noSwitch(s)])).toEqual([['Workflow', false, false], ['Bash', true, true]])
  expect(totals(p, flip({}, p, own.filter((s) => !locked(s)), false)).saved).toBe(100)
})

test('sizes read well at every scale', () => {
  expect([462, 66_032, 66_000, 999_600, 1_196_000].map(k)).toEqual(['462', '66k', '66k', '1M', '1.2M'])
})

test('projects with the same name get their parent folder', () => {
  const l = labels([project([], { id: '1' }), project([], { id: '2', path: '~/b/app' })])
  expect([...l.values()]).toEqual(['app (a)', 'app (b)'])
})

test('a text keeps its line ends, and a mix is recognised', () => {
  const windows = 'a\r\nb\r\n'
  expect(fromBox(toBox(windows), lineEnd(windows))).toBe(windows)
  expect(['a\nb', windows, 'a\r\nb\nc', 'a\rb'].map(lineEnd)).toEqual(['\n', '\r\n', 'mixed', 'mixed'])
})

test('a reset clears what a setup sets itself and drops its waiting choices, nowhere else', () => {
  const own = { p: [{ control: 'skill' as const, key: 'x', state: 'off' as const }] }
  expect(reset({ p: { 'skill:y': 'off' }, q: { 'skill:y': 'off' } }, own, ['p'])).toEqual({ p: { 'skill:x': 'inherit' }, q: { 'skill:y': 'off' } })
})

test('a switch keeps what another project sets for it, even when that project did not load it', () => {
  const set = { p: [{ control: 'skill' as const, key: 'x', state: 'off' as const }] }
  expect(inProject(project([], { id: 'p' }), sw({ own: 'name' }), set).own).toBe('off')
  expect(inProject(project([], { id: 'q' }), sw({ own: 'name' }), set).own).toBe('inherit')
})

test('a comparison shows only the lines that differ', () => {
  expect(lines('a\nb\nc\nd\ne', 'a\nb\nX\nd\ne').map((l) => `${l.kind}:${l.text}`)).toEqual(['same:a', 'same:b', 'gone:c', 'new:X', 'same:d', 'same:e'])
  expect(lines('a', 'a\na').filter((l) => l.kind === 'new')).toHaveLength(1)
})
