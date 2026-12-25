import { describe, expect, it } from 'vitest'
import { type Past, banks, nearest, pastDays, places, since } from './past'
import { dayOf } from './story'

const D = 86_400
const noon = dayOf(1_798_200_000) + 12 * 3600
const at = (day: number) => noon + day * D

describe('one day before', () => {
  const past: Past = [
    [at(0), 60_000, [[1, 100], [2, null]]],
    [at(0) + 60, 900_000, [[1, 100]]],
    [at(3), 62_000, [[1, 300], [2, 50], [3, 20]]],
    [at(4), 61_000, [[1, 280], [3, null]]],
  ]
  const days = pastDays(past, () => 7)

  it('takes the weight of that day, else the last known one before it, else the newest', () => {
    expect(days.map((d) => [d.size, [...d.on]])).toEqual([[60_000, [[1, 100], [2, 7]]], [62_000, [[1, 300], [2, 50], [3, 20]]], [61_000, [[1, 280], [3, 20]]]])
  })
  it('weighs a thing as the last session of a day did, like every other page', () => {
    expect([...pastDays([[at(0), 50_000, [[1, 900]]], [at(0) + 60, 50_000, [[1, 600]]]], () => 7)[0]!.on]).toEqual([[1, 600]])
  })
  it('says what went, what came and what stayed since then', () => {
    expect(since(days[0]!, days[2]!)).toEqual({ gone: [2], came: [3], same: [1] })
    expect(since(days[2]!, days[2]!)).toEqual({ gone: [], came: [], same: [1, 3] })
  })
  it('sets days as far apart as they were, and finds the one under the hand', () => {
    const x = places(days, 500, 50)
    expect(x).toEqual([50, 350, 450])
    expect([0, 210, 390, 900].map((p) => nearest(x, p))).toEqual([0, 1, 1, 2])
    expect(places(days.slice(0, 1), 500, 50)).toEqual([450])
  })
  it('draws the river as thick as the largest day allows', () => {
    const points = banks(days, places(days, 500, 50), 40, 60, 500).split(' ').map((p) => p.split(',').map(Number))
    expect(Math.max(...points.map((p) => p[1]!)) - Math.min(...points.map((p) => p[1]!))).toBeCloseTo(60)
    expect(points[0]![0]).toBe(0)
  })
})
