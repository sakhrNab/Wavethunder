import { expect, test } from 'vitest'
import { type Point, beside, letters, strike } from './bolt'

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

test('the data stays inside its branch, and a branch thinner than a letter has none', () => {
  const ways = strike(dark, bright, 576, 324)
  const from = ([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) => {
    const s = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
    return Math.hypot(x - ax - (bx - ax) * s, y - ay - (by - ay) * s)
  }
  for (const [way, width] of [[ways.dark, 39], [ways.bright[1]!, 9.5], [ways.bright[3]!, 15], [ways.bright[0]!, 40]] as const) {
    const { rows, size } = letters(way, width)
    expect(rows.length).toBe(Math.max(1, Math.floor((width - 3) / 9)))
    // At a corner the edge is farther from the middle than half the width, by at most the sharpest corner drawn.
    for (const { x, y } of rows.flat()) expect(Math.min(...way.slice(1).map((p, i) => from([x, y], way[i]!, p)))).toBeLessThan((width / 2 - size / 4) / 0.6)
  }
  expect(letters(ways.bright[0]!, 1.8)).toEqual({ size: 0, rows: [] })
})

test('a way beside a straight way keeps its distance', () => {
  expect(beside([[0, 0], [0, 10]], 3)).toEqual([[-3, 0], [-3, 10]])
})
