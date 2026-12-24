/** The shape of the bolt. One body comes down: its right part is Claude Code itself and falls straight, the lit
 *  rest turns and gets thinner by exactly what each branch takes with it. Lying side by side, none can cross. */
export type Point = [number, number]
export interface Reach { x: number; width: number }

/** How thick the whole start is drawn. Every branch is its share of this. */
const FULL = 104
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

/** The room one row of letters takes. */
const ROW = 6.6
/** The rows of letters that lie side by side in a way `width` thick. None where it is thinner than a letter. */
export function lanes(way: readonly Point[], width: number, tip = 0.45): { size: number; lanes: Lane[] } {
  if (width < 4) return { size: 0, lanes: [] }
  const n = Math.max(1, Math.round(width / ROW))
  return { size: Math.min(8.4, (width / n) * 1.16), lanes: Array.from({ length: n }, (_, r) => lane(beside(way, (i) => ((r + 0.5) / n - 0.5) * width * (i === way.length - 1 ? tip : 1)))) }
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
    const [dx, dy, size] = [ax / l, ay / l, 26 + ((i * 17) % 23)]
    const at = (s: number, off: number): Point => [start[0] + dx * size * s - dy * off, start[1] + dy * size * s + dx * off]
    return [[at(-0.15, 0), at(0.4, 2.5), at(0.55, -1.5), at(1, 1)], ...(i % 2 ? [[at(0.55, -1.5), at(0.9, right ? -9 : 9)]] : [])]
  })
  return { forks, dark: [...down, [x + 40, 176], [x + 8, 250], [x, ground]], bright: strands.sort((a, c) => a.i - c.i).map((s) => s.way) }
}
