import { expect, test } from 'vitest'
import { type Point, along, beside, lane, lanes, strike } from './bolt'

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
