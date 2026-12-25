import { describe, expect, it, test } from 'vitest'
import { type Point, along, arrive, beside, fall, lane, lanes, strike } from './bolt'

const dark = { x: 1020, width: 39 }
const bright = [{ x: 52, width: 1.8 }, { x: 294, width: 9 }, { x: 537, width: 9 }, { x: 779, width: 15 }]
const heightAt = (way: Point[], x: number) => {
  for (let i = 1; i < way.length; i++) { const [a, b] = [way[i - 1]!, way[i]!]; if ((a[0] - x) * (b[0] - x) <= 0 && a[0] !== b[0]) return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]) }
  return NaN
}

test('every branch ends on its own group', () => {
  const ways = strike(dark, bright, 576, 324)
  expect(ways.bright.map((w) => w.at(-1))).toEqual(bright.map((b) => [b.x, 324]))
  expect(ways.dark.at(-1)).toEqual([1020, 324])
})

test('branches never cross: the one that goes farther stays above', () => {
  for (const [scale, clear] of [[1, 576], [0.78, 500], [1.35, 576]] as const) {
    const at = bright.map((b) => ({ ...b, x: b.x * scale }))
    const { bright: ways } = strike({ ...dark, x: dark.x * scale }, at, clear, 324)
    for (let i = 0; i < 3; i++) for (let x = at[i + 1]!.x + 14; x < dark.x * scale - 40; x += 9) expect(heightAt(ways[i]!, x)).toBeLessThan(heightAt(ways[i + 1]!, x))
  }
})

test('the bolt stays below the words', () => {
  const { bright: ways } = strike(dark, bright, 576, 324)
  for (const [i, from] of [[0, 70], [1, 312]] as const) for (let x = from; x <= 500; x += 6) expect(heightAt(ways[i]!, x) - bright[i]!.width / 2).toBeGreaterThan(240)
})

test('what weighs much has a lane as thick as its tokens, the rest streams beside it, and together they fill the branch', () => {
  const straight: Point[] = [[0, 0], [0, 50], [0, 100]]
  const got = lanes(straight, 26, [{ tokens: 10, text: 'c ' }, { tokens: 500, text: 'a ' }, { tokens: 290, text: 'b ' }, { tokens: 200, text: 'd ' }])
  expect(got.map((l) => l.text)).toEqual(['a ', 'b d c ', 'b d c '])
  expect(got.map((l) => +l.width.toFixed(1))).toEqual([13, 6.5, 6.5])
  // Walking down, the upper side of a branch is on the left of the screen.
  expect(got.map((l) => +l.lane.points[1]![0].toFixed(2))).toEqual([-6.5, 3.25, 9.75])
  expect(got[0]!.size).toBeGreaterThan(got[1]!.size)
  // Thinner than a letter it is only light.
  expect(lanes(straight, 2, [{ tokens: 1, text: 'a' }])).toEqual([])
  expect(lanes(straight, 9, [])).toEqual([])
})

test('walking a line gives the place and the way it goes', () => {
  const l = lane([[0, 0], [10, 0], [10, 10]])
  expect(along(l, 5)).toEqual({ x: 5, y: 0, angle: 0 })
  expect(along(l, 15)).toEqual({ x: 10, y: 5, angle: Math.PI / 2 })
  expect(along(l, 20)).toMatchObject({ x: 10, y: 10 })
})

test('hairs of light shoot off at the turns and never at the words', () => {
  for (const clear of [420, 576]) {
    const { forks } = strike(dark, bright, clear, 324)
    expect(forks.length).toBeGreaterThan(1)
    for (const [x, y] of forks.flat()) expect(x > clear + 20 || y > 250).toBe(true)
  }
})

test('a way beside a straight way keeps its distance', () => {
  expect(beside([[0, 0], [0, 10]], 3)).toEqual([[-3, 0], [-3, 10]])
})

describe('the bolt out of the river', () => {
  const reaches = [100, 300, 520, 740, 960].map((x, i) => ({ x, width: 4 + 6 * i }))
  it('lands every branch on its group, wherever the person stands', () => {
    for (const x of [60, 520, 990]) for (const [i, way] of fall([x, 40], reaches, 230).entries()) {
      expect(way.at(-1)).toEqual([reaches[i]!.x, 230])
      expect(way.length).toBe(9)
    }
  })
  it('keeps the branches in the order in which they land, so none crosses another', () => {
    for (const x of [60, 520, 990]) {
      const ways = fall([x, 40], reaches, 230)
      for (let i = 1; i < ways.length; i++) for (const p of [0, 2, 7, 8]) expect(ways[i]![p]![0]).toBeGreaterThan(ways[i - 1]![p]![0])
      // Of two that go the same way, the one that goes farther is the higher one wherever both are.
      const height = (way: Point[], at: number) => { for (let i = 3; i < way.length; i++) { const [a, b] = [way[i - 1]!, way[i]!]; if ((a[0] - at) * (b[0] - at) <= 0 && a[0] !== b[0]) return a[1] + ((at - a[0]) / (b[0] - a[0])) * (b[1] - a[1]) } return null }
      for (let at = 20; at < 1000; at += 7) {
        const left = ways.filter((_, i) => reaches[i]!.x < x).map((w) => height(w.slice(0, 8), at)).filter((y) => y !== null)
        const right = ways.filter((_, i) => reaches[i]!.x > x).map((w) => height(w.slice(0, 8), at)).filter((y) => y !== null)
        expect(left).toEqual([...left].sort((a, b) => a - b))
        expect(right).toEqual([...right].sort((a, b) => b - a))
      }
    }
  })
})

describe('what is new strikes in', () => {
  it('gives every line its own branch, and none crosses another', () => {
    const { ways, foot } = arrive([{ x: 190, y: 40, width: 20 }, { x: 190, y: 118, width: 8 }, { x: 190, y: 400, width: 3 }], { width: 30, to: 460 })
    expect(ways.map((w) => w.at(-1))).toEqual([[190, 40], [190, 118], [190, 400]])
    expect(ways[0]![0]![0]).toBeGreaterThan(ways[1]![0]![0])
    expect(ways[1]![0]![0]).toBeGreaterThan(ways[2]![0]![0])
    expect(foot[0]![0]).toBeLessThan(ways[2]![0]![0])
    expect(foot.at(-1)![1]).toBe(460)
    for (const w of ways) for (let i = 1; i < w.length - 4; i++) expect(w[i]![1]).toBeGreaterThanOrEqual(w[i - 1]![1])
  })
})
