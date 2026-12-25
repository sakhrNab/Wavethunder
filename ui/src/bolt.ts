/** The shape of the bolt. One body comes down: its right part is Claude Code itself and falls straight, the lit
 *  rest turns and gets thinner by exactly what each branch takes with it. Lying side by side, none can cross. */
export type Point = [number, number]
export interface Reach { x: number; width: number }

/** How thick the whole start is drawn. Every branch is its share of this. */
const FULL = 116
export const thick = (n: number, of: number) => (n > 0 ? Math.max(1.8, (n / Math.max(1, of)) * FULL) : 0)

/** The same way, `by` to the right of someone walking it. */
export function beside(way: readonly Point[], by: number | ((i: number) => number)): Point[] {
  const normal = ([ax, ay]: Point, [bx, by_]: Point): Point => { const [dx, dy] = [bx - ax, by_ - ay]; const l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l] }
  return way.map((p, i) => {
    const before = i > 0 ? normal(way[i - 1]!, p) : normal(p, way[i + 1]!)
    const after = i < way.length - 1 ? normal(p, way[i + 1]!) : before
    const [mx, my] = [before[0] + after[0], before[1] + after[1]]
    const l = Math.hypot(mx, my) || 1
    const reach = (typeof by === 'number' ? by : by(i)) / Math.max(0.6, (mx * before[0] + my * before[1]) / l)
    return [p[0] + (mx / l) * reach, p[1] + (my / l) * reach]
  })
}

/** The outline of a way that is `width` thick and gets thinner in its last stretch. */
export function body(way: readonly Point[], width: number, tip = 0.45): string {
  const half = (i: number) => (width / 2) * (i === way.length - 1 ? tip : 1)
  const all = [...beside(way, half), ...beside(way, (i) => -half(i)).reverse()]
  return `${all.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')}Z`
}

/** A line that can be walked: its points, and how far down each one is. */
export interface Lane { points: readonly Point[]; far: readonly number[] }
export const lane = (points: readonly Point[]): Lane => {
  let sum = 0
  return { points, far: points.map((p, i) => (sum += i ? Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) : 0)) }
}
/** Where someone stands after `s` on it, and where they look to. */
export function along({ points, far }: Lane, s: number): { x: number; y: number; angle: number } {
  let i = 1
  while (i < points.length - 1 && far[i]! < s) i++
  const [[ax, ay], [bx, by]] = [points[i - 1]!, points[i]!]
  const part = (s - far[i - 1]!) / (far[i]! - far[i - 1]! || 1)
  return { x: ax + (bx - ax) * part, y: ay + (by - ay) * part, angle: Math.atan2(by - ay, bx - ax) }
}

/** One thing that loads: its tokens, and what is written in its lane. */
export interface Load { tokens: number; text: string }
/** From here on something has a lane of its own. The rest shares rows of small letters, about this high. A branch thinner
 *  than letters is only light. */
const [OWN, ROW, LETTERS] = [8.5, 6.6, 4.6]
/** A branch cut into lanes: what weighs much has one as thick as its share of the tokens, the heaviest on top, and all
 *  the rest streams beside it. Together they fill the branch. */
export function lanes(way: readonly Point[], width: number, loads: readonly Load[], tip = 0.45): { lane: Lane; width: number; /** Of the letters. */ size: number; text: string }[] {
  const sum = loads.reduce((n, l) => n + l.tokens, 0)
  if (width < LETTERS || sum <= 0) return []
  const all = [...loads].sort((a, b) => b.tokens - a.tokens).map((l) => ({ text: l.text, width: (l.tokens / sum) * width }))
  const big = all.filter((l) => l.width >= OWN)
  const rest = all.filter((l) => l.width < OWN)
  const left = rest.reduce((n, l) => n + l.width, 0)
  const rows = left <= 0 ? 0 : Math.max(1, Math.round(left / ROW))
  for (let r = 0; r < rows; r++) big.push({ text: rest.map((l) => l.text).join(''), width: left / rows })
  let from = width / 2
  return big.map((l) => {
    const middle = from - l.width / 2
    from -= l.width
    return { ...l, size: Math.min(13, l.width * (l.width >= OWN ? 0.92 : 1.1)), lane: lane(beside(way, (i) => middle * (i === way.length - 1 ? tip : 1))) }
  })
}

/** Long and short runs in turn, each ended by a steep jump. */
const RUNS = [1.45, 0.5, 1.05, 0.8]
function jagged([ax, ay]: Point, [bx, by]: Point, run: number): Point[] {
  const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / run))
  const size = Array.from({ length: n }, (_, i) => RUNS[i % RUNS.length]!)
  const sum = size.reduce((m, x) => m + x, 0)
  let from = 0
  return size.flatMap((s): Point[] => {
    const share = s / sum
    const at = from
    from += share
    return [[ax + (bx - ax) * (at + share * 0.76), ay + (by - ay) * (at + share * 0.36)], [ax + (bx - ax) * from, ay + (by - ay) * from]]
  })
}

/** Where a strand has come when it stands above `x`. */
function upTo(way: readonly Point[], x: number): Point[] {
  const i = way.findIndex((p, n) => n > 0 && p[0] <= x)
  if (i < 0) return [...way]
  const [[ax, ay], [bx, by]] = [way[i - 1]!, way[i]!]
  const t = ax === bx ? 1 : Math.min(1, Math.max(0, (x - ax) / (bx - ax)))
  return [...way.slice(0, i), [ax + (bx - ax) * t, ay + (by - ay) * t]]
}

/** `dark` is where Claude Code itself lands, `clear` how far the words reach, `ground` where the branches end. */
export function strike(dark: Reach, bright: readonly Reach[], clear: number, ground: number): { dark: Point[]; bright: Point[][]; forks: Point[][] } {
  const x = dark.x
  const down: Point[] = [[x + 118, -50], [x + 62, 34], [x + 66, 56], [x + 34, 112]]
  const turn = down.at(-1)!
  const lift = dark.width / 2
  const end = Math.min(...bright.map((b) => b.x), x)
  // Below the words it runs low and flat; only right of them it climbs to the sky.
  const low = ground - 44 + lift
  const knee: Point = [Math.max(end + 40, Math.min(clear + 30, turn[0] - 90)), low - 6]
  // Each branch that leaves takes its thickness from below, and the way sinks by it, away from the words.
  const sink = bright.reduce((n, b) => n + b.width, 0) - (bright.find((b) => b.x === end)?.width ?? 0)
  const way = [...down, ...jagged(turn, knee, 170), ...jagged(knee, [end - 30, low + sink], 190)]
  let out = lift
  const strands = bright.map((b, i) => ({ b, i })).sort((a, c) => c.b.x - a.b.x).map(({ b, i }) => {
    const strand = upTo(beside(way, out + b.width / 2), b.x + 14)
    out += b.width
    const [, y] = strand.at(-1)!
    const h = ground - y
    // A thick branch turns less often and wider, or it would look like a caterpillar.
    const kinks = Math.max(1, Math.round(h / Math.max(62, b.width * 5.5)))
    const reach = Math.min(6 + b.width * 0.3, h * 0.13)
    const fall = Array.from({ length: kinks }, (_, n): Point[] => {
      const at = y + (h * (n + 0.5)) / (kinks + 0.5)
      return [[b.x - reach, at], [b.x + reach + 2, at + Math.min(9 + b.width * 0.4, h * 0.16)]]
    }).flat()
    return { i, way: [...strand, ...fall, [b.x, ground] as Point] }
  })
  // Where the bolt turns, a hair of light shoots on straight ahead, on the outer side and never at the words.
  // Below, the outer side is that of the branches still there; above, it is always the one that goes farthest.
  const forks = way.flatMap((p, i): Point[][] => {
    if (i < down.length || i >= way.length - 2) return []
    const [from, to] = [way[i - 1]!, way[i + 1]!]
    const [ax, ay, bx, by] = [p[0] - from[0], p[1] - from[1], to[0] - p[0], to[1] - p[1]]
    const right = ax * by - ay * bx > 0
    if (!right && p[0] < clear + 90) return []
    const start = beside([from, p, to], lift + bright.reduce((n, b) => n + (!right || b.x + 14 >= p[0] ? b.width : 0), 0))[1]!
    const l = Math.hypot(ax, ay)
    const [dx, dy, size] = [ax / l, ay / l, 60 + ((i * 37) % 50)]
    const at = (s: number, off: number): Point => [start[0] + dx * size * s - dy * off, start[1] + dy * size * s + dx * off]
    const hairs: Point[][] = [[at(0, 0), at(0.22, 5), at(0.34, -4), at(0.62, 6), at(0.7, -1), at(1, 4)], [at(0.34, -4), at(0.5, right ? -16 : 16), at(0.74, right ? -20 : 20)]]
    return hairs.filter((f) => f.every(([x, y]) => (x > clear + 24 || y > ground - 70) && y < ground - 4))
  })
  return { forks, dark: [...down, [x + 40, 176], [x + 8, 250], [x, ground]], bright: strands.sort((a, c) => a.i - c.i).map((s) => s.way) }
}

/** The bolt that falls out of the river where the person stands. The branches lie side by side in it, in the order of
 *  where they land, so none crosses another. Always the same number of turns, so it can follow the hand. */
export function fall(from: Point, reaches: readonly Reach[], ground: number): Point[][] {
  const order = reaches.map((r, i) => ({ r, i })).sort((a, b) => a.r.x - b.r.x)
  const all = reaches.reduce((n, r) => n + r.width, 0)
  const [x0, y0] = from
  const high = ground - y0
  let left = x0 - all / 2
  const ways: Point[][] = []
  for (const { r, i } of order) {
    const x = left + r.width / 2
    left += r.width
    const far = r.x - x
    const lean = Math.sign(far) * Math.min(1, Math.abs(far) / 240)
    // What goes farthest leaves first and stays above the others, all the way.
    const inner = order.filter((o) => Math.sign(o.r.x - x0) === Math.sign(r.x - x0) && Math.abs(o.r.x - x0) < Math.abs(r.x - x0)).length
    const leave = y0 + high * (0.36 - 0.05 * inner)
    const land = ground - high * (0.17 + 0.05 * inner)
    const on = (t: number, off: number): Point => [x + far * t, leave + (land - leave) * t + off]
    ways[i] = [[x, y0 - 4], [x + 5, y0 + (leave - y0) * 0.55], [x - 3, leave], on(0.36, high * 0.045), on(0.43, -high * 0.02), on(0.76, high * 0.035), on(0.82, -high * 0.015), [r.x + lean * 5, land], [r.x, ground]]
  }
  return ways
}

/** One branch for each line: they come down together at the left and leave where their line stands. `marks` are the
 *  places they land on, from the top. What `stays` goes on to the foot. */
export function arrive(marks: readonly { x: number; y: number; width: number }[], stays = { width: 0, to: 0 }): { ways: Point[][]; foot: Point[] } {
  const all = marks.reduce((n, m) => n + m.width, stays.width)
  const RUN = 58
  // All turn at the same heights, so that they stay side by side.
  const bend = (y: number) => { const n = Math.floor((y + 30) / RUN); return (n % 2 ? 9 : -8) + (n % 3 ? 0 : 5) }
  const down = (x: number, to: number) => {
    const way: Point[] = []
    for (let y = -30; y < to; y += RUN) way.push([x + bend(y), y], [x + bend(y) * 0.2, y + 14])
    return way
  }
  let right = 84 + all / 2
  const ways = marks.map((m) => {
    const x = right - m.width / 2
    right -= m.width
    const leave = m.y - 40
    return [...down(x, leave - 12), [x + 2, leave], [x + (m.x - x) * 0.5, leave + 17], [x + (m.x - x) * 0.58, leave + 13], [m.x - 6, m.y - 7], [m.x, m.y]] as Point[]
  })
  const x = right - stays.width / 2
  return { ways, foot: [...down(x, stays.to - 20), [x, stays.to]] }
}
