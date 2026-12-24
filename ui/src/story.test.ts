import { expect, test } from 'vitest'
import type { Lane } from './model'
import { dayOf, daysOf, momentsOf, stopsOf, stretches } from './story'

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

test('a line shows when a thing was on', () => {
  const days = daysOf(lane('p', [[0, [0]], [4, []], [5, []]]))
  expect(stretches(days, 0).map((s) => [s.on, (s.to - s.from) / D])).toEqual([[true, 4], [false, 1]])
})

test('a stop is a day on which something changed, and the days between are only counted', () => {
  const sized = (list: [number, number, number[]][]): Lane => ({ id: 'p', sessions: list.map(([d, n, on]) => [noon + d * D, n, on]) })
  const stops = stopsOf(sized([[0, 50_000, [0]], [1, 50_100, [0]], [2, 50_100, [0]], [3, 52_000, [0, 1]], [4, 900_000, [0, 1]], [5, 60_000, [0, 1]], [6, 60_000, [0, 1]]]), new Set())
  expect(stops.map((s) => [(s.day - dayOf(noon)) / D, s.size, s.before, s.came, s.quiet, s.first])).toEqual([
    [6, 60_000, 60_000, [], 0, false],
    [5, 60_000, 52_000, [], 1, false],
    [3, 52_000, 50_100, [1], 2, false],
    [0, 50_000, null, [0], 0, true],
  ])
  expect(stopsOf(sized([]), new Set([dayOf(noon)]))).toHaveLength(1)
})
