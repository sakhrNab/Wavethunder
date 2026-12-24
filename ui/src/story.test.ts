import { expect, test } from 'vitest'
import type { Lane } from './model'
import { dayAt, dayOf, daysOf, momentsOf, stretches } from './story'

const D = 86_400
const noon = dayOf(1_760_000_000) + D / 2
const lane = (id: string, list: [number, number[]][]): Lane => ({ id, sessions: list.map(([d, on]) => [noon + d * D, 1, on]) })
const things = [{ item: 'a', kind: 'connector', name: 'A' }, { item: 'b', kind: 'connector', name: 'B' }, { item: 's', kind: 'skill', name: 'S' }]
const tell = (lanes: Lane[], global = true) => momentsOf(lanes.map((l) => ({ id: l.id, days: daysOf(l) })), things, () => global)
const says = (lanes: Lane[], global = true) => tell(lanes, global).map((m) => `${m.on ? 'on' : 'off'} ${m.things.join()} ${m.wide ? 'global' : ''}${m.projects.join('+')}`)

test('a change several projects could have met at one moment is told once, as global', () => {
  expect(says([lane('p', [[0, [0]], [2, []], [3, []]]), lane('q', [[1, [0]], [9, []], [10, []]])])).toEqual(['off 0 globalp+q'])
})

test('changes that cannot be one moment, or belong to a project, stay apart', () => {
  expect(says([lane('p', [[0, [0]], [1, []], [2, []]]), lane('q', [[5, [0]], [6, []], [7, []]])])).toEqual(['off 0 q', 'off 0 p'])
  expect(says([lane('p', [[0, []], [2, [0]]]), lane('q', [[0, []], [2, [0]]])], false)).toHaveLength(2)
})

test('one lean session or one missing day is not a change', () => {
  expect(says([lane('p', [[0, [0]], [1, [0]], [1, []], [2, []], [3, [0]]])])).toEqual([])
})

test('missing only in the newest sessions is not called off yet', () => {
  expect(tell([lane('p', [[0, [0]], [1, []]])]).map((m) => m.unsure)).toEqual([true])
  expect(tell([lane('p', [[0, [0]], [1, []], [2, []]])]).map((m) => m.unsure)).toEqual([false])
})

test('changes of one day and kind are told together, other kinds apart', () => {
  expect(says([lane('p', [[0, []], [1, [0, 1, 2]]])]).sort()).toEqual(['on 0,1 p', 'on 2 p'])
})

test('the state on a day comes from the last sessions until then, and a line shows when it was on', () => {
  const days = daysOf(lane('p', [[0, [0]], [4, []], [5, []]]))
  expect([dayAt(days, days[0]!.day + 2 * D)?.on.has(0), dayAt(days, days[1]!.day)?.on.has(0), dayAt(days, days[0]!.day - D)]).toEqual([true, false, undefined])
  expect(stretches(days, 0).map((s) => [s.on, (s.to - s.from) / D])).toEqual([[true, 4], [false, 1]])
})
