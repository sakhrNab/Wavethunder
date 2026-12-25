/** The bolt, drawn as light that is made of data. In every branch run the names of what loads there. What weighs much has
 *  a lane of its own, as thick as its tokens, so it can be read off the bolt. Now and then a branch is struck, turns
 *  white and cools down until the names are back. One canvas, so it looks the same in every browser and in the app. */
import { useEffect, useRef } from 'react'
import { type Lane, type Load, type Point, along, body, lane, lanes } from '../bolt'
import './flow.css'

type Tone = 'lit' | 'dark'
/** In the dark one data falls, in the lit ones it streams. */
export interface Strand { way: readonly Point[]; width: number; tip?: number; tone: Tone; loads: readonly Load[] }
/** Where the storm stands that the bolt comes out of, how far the words reach, and where light may shoot off. */
export interface Storm { x: number; clear: number; forks: readonly (readonly Point[])[] }

export const DIGITS = '01104017903155208110172630019846205117044180293101065'

const GOLD = { rim: '#ffeda6', glass: '#331a00', glow: '#ffb01f', near: '#ffd030', pulse: '#ffffff', far: '#ffcf52', bright: '#fff3c4', head: '#ffffff', hot: '#fffbe6' }
const BLUE = { rim: '#4d8496', glass: '#0a1a22', glow: '#2f7f99', far: '#4d8fa5', bright: '#9ad3e3', head: '#e9fbff' }
const FONT = 'px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
/** The bright edge of a branch. */
const RIM = 0.9
/** Up to here a branch is only light. */
const THIN = 5
/** Pixels in a second: the names, and a strike. */
const [DRIFT, STRIKE] = [22, 2600]
/** Time a changed bolt takes to its new shape, and white light to cool down. */
const [TURN, COOL] = [450, 900]
/** Letters keep off the turns, where they would pile up. */
const TURNING = 7
const FRAME = 30
/** The same while another window is in front. */
const ASIDE = 95
/** What falls needs fewer pictures: it goes from letter to letter. */
const SLOW = 85

/** Always the same for the same number, so nothing jumps when the bolt is drawn again. */
const chance = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }
const wrap = (n: number, of: number) => ((n % of) + of) % of
const canvasOf = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) })

interface Cell { x: number; y: number; col: number; row: number }
interface Part {
  outer: Path2D
  inner: Path2D
  middle: Lane
  width: number
  tone: Tone
  /** What streams, and what falls. */
  lanes: ReturnType<typeof lanes>
  cells: Cell[]
  text: string
  /** Of the letters that fall. */
  size: number
  /** It runs to the right, so its names are read along the way and not against it. */
  right: boolean
}
/** Straight columns, cut to the shape. */
function columns(inner: Path2D, [x0, y0, x1, y1]: readonly [number, number, number, number], size: number): Cell[] {
  const c = canvasOf(1, 1).getContext('2d')!
  const out: Cell[] = []
  for (let col = 0, x = x0; x <= x1; col++, x += size * 0.86) for (let row = 0, y = y0; y <= y1; row++, y += size * 1.04) if (c.isPointInPath(inner, x, y)) out.push({ x, y, col, row })
  return out
}
function partOf({ way, width, tip, tone, loads }: Strand): Part {
  const inner = new Path2D(body(way, Math.max(0, width - 2 * RIM), tip))
  const xs = way.map((p) => p[0])
  const dark = tone === 'dark'
  return {
    outer: new Path2D(body(way, width, tip)), inner, middle: lane(way), width, tone, size: 9.6, right: way.at(-1)![0] > way[0]![0] + 30, text: loads.map((l) => l.text).join('').replace(/\s+/g, dark ? '' : ' '),
    lanes: dark ? [] : lanes(way, width - 2 * RIM, loads, tip),
    cells: dark && width > 6 ? columns(inner, [Math.min(...xs) - width, 0, Math.max(...xs) + width, way.at(-1)![1]], 9.6) : [],
  }
}

/** A soft round light, to be laid over the rest. */
let spot: HTMLCanvasElement | null = null
function light(): HTMLCanvasElement {
  if (spot) return spot
  spot = canvasOf(128, 128)
  const c = spot.getContext('2d')!
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [at, a] of [[0, 1], [0.18, 0.62], [0.42, 0.2], [0.7, 0.05], [1, 0]] as const) g.addColorStop(at, `rgb(255 190 50 / ${a})`)
  c.fillStyle = g
  c.fillRect(0, 0, 128, 128)
  return spot
}

const trace = (c: CanvasRenderingContext2D, points: readonly Point[]) => { c.beginPath(); points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))) }

/** What stands still: the glow around the bolt, its bright edge and the dark glass the letters shine on. */
function still(parts: readonly Part[], w: number, h: number, scale: number, /** A small drawing has less room for its glow. */ reach: number): HTMLCanvasElement {
  const el = canvasOf(w * scale, h * scale)
  const c = el.getContext('2d')!
  c.scale(scale, scale)
  c.lineJoin = 'round'
  const [lit, dark] = (['lit', 'dark'] as const).map((t) => parts.filter((p) => p.tone === t && p.width > 0)) as [Part[], Part[]]
  const glow = (own: Part[], layers: readonly (readonly [number, number, string])[]) => {
    const all = new Path2D()
    own.forEach((p) => all.addPath(p.outer))
    for (const [far, strength, colour] of layers) { c.fillStyle = c.shadowColor = colour; c.shadowBlur = far * reach * scale; c.globalAlpha = strength; c.fill(all) }
    c.shadowBlur = 0
    c.globalAlpha = 1
  }
  // The gold light lies behind the blue branch, or it would stain it.
  glow(lit, [[84, 0.42, GOLD.glow], [30, 0.75, GOLD.near], [9, 1, GOLD.near]])
  glow(dark, [[30, 0.5, BLUE.glow]])
  for (const [own, ink] of [[dark, BLUE], [lit, GOLD]] as const) {
    // Edges first, then the glass of all: where two overlap no line crosses, between two that touch one line stays.
    c.fillStyle = ink.rim
    own.forEach((p) => c.fill(p.outer))
    c.fillStyle = ink.glass
    own.forEach((p) => { if (p.width > THIN) c.fill(p.inner) })
    own.forEach((p) => {
      if (p.width <= THIN) return
      c.save()
      c.clip(p.inner)
      c.strokeStyle = c.shadowColor = ink.glow
      // Only the light of the edge is wanted, so the band that throws it is drawn far outside.
      c.translate(-9000, 0)
      c.shadowOffsetX = 9000 * scale
      c.lineWidth = Math.max(1.5, p.width * 0.2)
      // A thin branch would be all light and hide its letters.
      c.globalAlpha = 0.7 * Math.min(1, p.width / 20)
      c.shadowBlur = Math.max(5, p.width * 0.5) * scale
      c.stroke(p.outer)
      c.restore()
    })
  }
  return el
}

/** Letters that stand upright while light falls through them. Each drop writes new ones over the old. */
function falling(c: CanvasRenderingContext2D, p: Part, n: number, t: number): void {
  const ink = p.tone === 'dark' ? BLUE : GOLD
  c.save()
  c.clip(p.inner)
  c.font = `700 ${p.size}${FONT}`
  for (const { x, y, col, row } of p.cells) {
    const seed = n * 31 + col + 1
    const apart = 11 + 13 * chance(seed)
    const run = (t * (6 + 8 * chance(seed + 0.5)) - row) / apart + chance(seed + 0.25)
    const drop = Math.floor(run)
    const letter = p.text[wrap(row + drop * 23 + col * 41, p.text.length)]!
    if (letter === ' ') continue
    const behind = run - drop
    const b = behind * apart < 1 ? 1 : (1 - behind) ** 1.6
    c.globalAlpha = 0.42 + 0.58 * b
    c.fillStyle = b > 0.9 ? ink.head : b > 0.35 ? ink.bright : ink.far
    c.fillText(letter, x, y)
  }
  c.restore()
}

/** Names on their way to the group they belong to, and light running through them ahead of their pace. */
function streaming(c: CanvasRenderingContext2D, p: Part, n: number, t: number): void {
  if (p.width <= 0) return
  c.save()
  if (p.lanes.length === 0) {
    // Too thin for letters: pulses of light.
    const seed = n * 31 + 1
    c.globalAlpha = 0.95
    c.strokeStyle = GOLD.pulse
    c.lineWidth = p.width * 0.8
    c.setLineDash([26, 150 + 80 * chance(seed)])
    c.lineDashOffset = -t * 130
    trace(c, p.middle.points)
    c.stroke()
    c.restore()
    return
  }
  c.clip(p.inner)
  const base = c.getTransform()
  const put = (text: string, x: number, y: number, angle: number) => { c.translate(x, y); c.rotate(p.right ? angle : angle + Math.PI); c.fillText(text, 0, 0); c.setTransform(base) }
  p.lanes.forEach(({ lane: row, size, text }, r) => {
    const seed = n * 31 + r + 1
    c.font = `700 ${size.toFixed(2)}${FONT}`
    const step = c.measureText('0').width
    const [apart, pace] = [130 + 110 * chance(seed), DRIFT * (3 + 2 * chance(seed + 0.5))]
    const moved = t * DRIFT * (0.85 + 0.35 * chance(seed + 0.75))
    const turned = Math.floor(moved / step)
    const bright: [string, number, number, number, number][] = []
    // All letters of a straight piece are written at once, then the bright ones again over them.
    let piece = { text: '', x: 0, y: 0, angle: NaN }
    let end = { x: 0, y: 0 }
    c.fillStyle = GOLD.far
    c.globalAlpha = 0.86
    const flush = () => { if (piece.text.trim()) put(piece.text, (piece.x + end.x) / 2, (piece.y + end.y) / 2, piece.angle) }
    let corner = 1
    for (let i = 0, s = moved % step; s < row.far.at(-1)!; i++, s += step) {
      while (corner < row.far.length - 2 && row.far[corner]! + TURNING < s) corner++
      const off = Math.abs(row.far[corner]! - s) < TURNING
      const letter = off ? ' ' : text[wrap((p.right ? i - turned : turned - i) + r * 57, text.length)]!
      const { x, y, angle } = along(row, s)
      if (angle !== piece.angle) { flush(); piece = { text: '', x, y, angle } }
      piece.text = p.right ? piece.text + letter : letter + piece.text
      end = { x, y }
      if (letter === ' ') continue
      const run = (t * pace - s) / apart + chance(seed + 0.25)
      const behind = run - Math.floor(run)
      const b = behind * apart < step * 1.5 ? 1 : (1 - behind) ** 1.8
      if (b > 0.25) bright.push([letter, x, y, angle, b])
    }
    flush()
    for (const [letter, x, y, angle, b] of bright) { c.globalAlpha = b; c.fillStyle = b > 0.75 ? GOLD.head : GOLD.bright; put(letter, x, y, angle) }
  })
  c.restore()
}

/** White light in a branch, that cools through gold. `heat` is 1 at the strike. */
function burn(c: CanvasRenderingContext2D, p: Part, heat: number, scale: number): void {
  c.save()
  c.shadowColor = GOLD.near
  c.shadowBlur = 26 * heat * scale
  c.globalAlpha = Math.min(1, heat * 1.5)
  c.fillStyle = GOLD.near
  c.fill(p.outer)
  c.shadowBlur = 0
  c.globalAlpha = heat ** 1.5
  c.fillStyle = GOLD.hot
  c.fill(p.outer)
  c.restore()
}

/** The strike on its way down: a white crack that is never the same, thin where it came from and bright at its head. */
function crack(c: CanvasRenderingContext2D, p: Part, at: number, seed: number): void {
  const length = p.middle.far.at(-1)!
  c.save()
  c.lineJoin = 'bevel'
  c.strokeStyle = GOLD.head
  c.shadowColor = GOLD.near
  let last: Point | null = null
  let side = 0
  for (let s = Math.max(0, at - 460), i = 0; s < Math.min(at, length); i++) {
    // Long runs along the branch, then a sudden jump across it.
    const jump = chance(seed + i * 1.7) > 0.62
    s += jump ? 3 + 5 * chance(seed + i * 2.3) : 16 + 38 * chance(seed + i * 2.9)
    side = jump ? (chance(seed + i * 3.1) - 0.5) * (p.width + 9) : side + (chance(seed + i * 4.3) - 0.5) * 4
    const { x, y, angle } = along(p.middle, Math.min(s, length))
    const here: Point = [x - Math.sin(angle) * side, y + Math.cos(angle) * side]
    if (last) {
      const near = Math.max(0, 1 - (at - s) / 460)
      c.globalAlpha = Math.min(1, near * 1.4)
      c.lineWidth = 0.5 + 2.4 * near ** 2
      c.shadowBlur = 24 * near
      trace(c, [last, here])
      c.stroke()
    }
    last = here
  }
  c.restore()
}

/** The storm behind it: data that falls and is not in the bolt. It keeps away from the words and from the blue branch. */
const FAR_OFF = 50
function sky({ x, clear }: Storm, w: number, h: number, dark: Part | undefined): (Cell & { near: number })[] {
  const out: (Cell & { near: number })[] = []
  const c = canvasOf(1, 1).getContext('2d')!
  c.lineWidth = (dark?.width ?? 0) + 2 * FAR_OFF
  const way = new Path2D()
  dark?.middle.points.forEach(([px, py], i) => (i ? way.lineTo(px, py) : way.moveTo(px, py)))
  for (let col = 0, at = w - 6; at > clear + 20; col++, at -= 13) for (let row = 0, y = 6; y < h * 0.8; row++, y += 12) {
    const near = 1 - Math.hypot((at - x) / (w * 0.42), y / (h * 0.78))
    if (near > 0.03 && !c.isPointInStroke(way, at, y)) out.push({ x: at, y, col, row, near })
  }
  return out
}
function rain(c: CanvasRenderingContext2D, cells: readonly (Cell & { near: number })[], t: number): void {
  c.font = `600 9${FONT}`
  c.fillStyle = '#8fd0e2'
  for (const { x, y, col, row, near } of cells) {
    const run = (t * (34 + 46 * chance(col + 700)) - y) / (90 + 130 * chance(col + 500)) + chance(col + 900)
    const drop = Math.floor(run)
    c.globalAlpha = Math.min(1, near * 1.5) * (0.04 + 0.2 * (1 - run + drop) ** 3)
    c.fillText(DIGITS[wrap(row * 7 + col * 11 + drop * 5, DIGITS.length)]!, x, y)
  }
}

let grain: HTMLCanvasElement | null = null
/** The light of the storm on the sky. The grain keeps it free of rings on dark screens. */
function flash(c: CanvasRenderingContext2D, { x }: Storm, w: number, h: number, scale: number): void {
  c.save()
  c.translate(x, h * 0.05)
  c.scale(w * 0.6, h * 0.66)
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
  for (const [at, colour] of [[0, 'rgb(74 128 148 / .95)'], [0.2, 'rgb(48 92 110 / .8)'], [0.5, 'rgb(26 58 72 / .5)'], [0.8, 'rgb(18 40 50 / .15)'], [1, 'rgb(16 35 43 / 0)']] as const) g.addColorStop(at, colour)
  c.fillStyle = g
  c.fillRect(-2, -1, 4, 2.2)
  c.restore()
  if (!grain) {
    grain = canvasOf(160, 160)
    const n = grain.getContext('2d')!
    const dots = n.createImageData(160, 160)
    for (let i = 0; i < dots.data.length; i += 4) { dots.data[i] = dots.data[i + 1] = dots.data[i + 2] = chance(i) > 0.5 ? 255 : 0; dots.data[i + 3] = 6 }
    n.putImageData(dots, 0, 0)
  }
  c.globalCompositeOperation = 'source-atop'
  const dust = c.createPattern(grain, 'repeat')!
  dust.setTransform(new DOMMatrix().scale(1 / scale))
  c.fillStyle = dust
  c.fillRect(0, 0, w, h)
  c.globalCompositeOperation = 'source-over'
}

/** Half way between two bolts. Another number of kinks cannot be turned into, so there it is the new one at once. */
const between = (a: readonly Strand[], b: readonly Strand[], part: number): Strand[] => b.map((s, i) => {
  const from = a[i]
  if (!from || part >= 1 || from.way.length !== s.way.length) return s
  return { ...s, width: from.width + (s.width - from.width) * part, way: s.way.map(([x, y], n): Point => [from.way[n]![0] + (x - from.way[n]![0]) * part, from.way[n]![1] + (y - from.way[n]![1]) * part]) }
})

interface Sign { d: string; text: string; tone: Tone }
/** Draws into its parent. `w` and `h` are the measure the strands are given in. */
export function Flow({ w, h, strands, storm, sign }: { w: number; h: number; strands: readonly Strand[]; storm?: Storm; /** Instead of strands: one outline, with rain in it. */ sign?: Sign }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const shown = useRef<{ from: readonly Strand[]; to: readonly Strand[]; since: number; born: number }>({ from: strands, to: strands, since: -1e6, born: -1 })
  const now = useRef({ strands, storm, sign })
  now.current = { strands, storm, sign }
  const key = JSON.stringify([strands, storm, sign])
  useEffect(() => {
    const el = canvas.current!
    const c = el.getContext('2d')
    if (!c) return
    const { strands, storm, sign } = now.current
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    const start = performance.now()
    const before = shown.current
    const ease = (at: number) => 1 - (1 - Math.min(1, Math.max(0, at / TURN))) ** 3
    shown.current = { from: between(before.from, before.to, ease(start - before.since)), to: strands, since: before.born < 0 || before.to === strands ? -1e6 : start, born: before.born < 0 ? start : before.born }
    const { from, since, born } = shown.current
    const changed = strands.map((s, i) => Math.abs(s.width - (from[i]?.width ?? s.width)) > 0.4)
    let [frame, last, slow, scale, turned] = [0, 0, 0, 0, false]
    const back = document.createElement('canvas')
    let parts: Part[] = []
    let drops: ReturnType<typeof sky> = []
    let bolt: HTMLCanvasElement | null = null
    const draw = (time: number) => {
      const wanted = (el.clientWidth / w) * devicePixelRatio
      if (wanted === 0) return
      const fresh = wanted !== scale
      if (fresh) { scale = wanted; el.width = Math.round(w * scale); el.height = Math.round(h * scale) }
      if (fresh || !turned) {
        const part = calm.matches ? 1 : ease(time - since)
        turned = part >= 1
        parts = sign ? [signPart(sign)] : between(from, strands, part).map(partOf)
        bolt = still(parts, w, h, scale, storm || sign ? 1 : 0.32)
        if (storm) drops = sky(storm, w, h, parts.find((p) => p.tone === 'dark'))
        slow = 0
      }
      const t = calm.matches ? 60 : time / 1000
      const clean = (c: CanvasRenderingContext2D) => {
        c.setTransform(1, 0, 0, 1, 0, 0)
        c.globalAlpha = 1
        c.clearRect(0, 0, el.width, el.height)
        c.setTransform(scale, 0, 0, scale, 0, 0)
        c.textAlign = 'center'
        c.textBaseline = 'middle'
      }
      if (time - slow >= SLOW || slow === 0) {
        slow = time || 1
        if (back.width !== el.width || back.height !== el.height) [back.width, back.height] = [el.width, el.height]
        const b = back.getContext('2d')!
        clean(b)
        if (storm) { flash(b, storm, w, h, scale); rain(b, drops, t) }
        b.globalAlpha = 1
        b.drawImage(bolt!, 0, 0, w, h)
        parts.forEach((p, n) => { if (p.cells.length) falling(b, p, n, t) })
      }
      clean(c)
      c.drawImage(back, 0, 0, w, h)
      const lit = parts.filter((p) => p.tone === 'lit' && p.width > 0 && !sign)
      const heats = lit.map((p) => {
        const n = parts.indexOf(p)
        streaming(c, p, n, t)
        if (calm.matches) return { p, heat: 0, at: -1 }
        const cooled = (ms: number, hold: number, cool: number) => (ms < 0 ? 0 : ms < hold ? 1 : Math.max(0, 1 - (ms - hold) / cool) ** 2)
        // On its way in the whole bolt is white. A branch that changes its size heats up a little.
        const first = cooled(time - born, 430, COOL)
        const turn = changed[n] ? 0.5 * cooled(time - since, 60, 500) : 0
        const every = 7 + 5 * chance(n + 40)
        const at = wrap(t + every * chance(n + 60), every) * STRIKE
        const length = p.middle.far.at(-1)!
        const struck = time - born < 1800 ? 0 : 0.85 * cooled(((at - length) / STRIKE) * 1000, 80, 350)
        return { p, heat: Math.max(first, turn, struck), at: time - born < 1800 || at > length + 420 ? -1 : at }
      })
      for (const { p, heat, at } of heats) {
        if (heat > 0.01) burn(c, p, heat, scale)
        if (at >= 0) crack(c, p, at, Math.floor(time / 40) * 7)
        if (heat <= 0.01 || !storm) continue
        // The group it lands on lights up, and where the bolt turns light shoots off.
        const [x, y] = p.middle.points.at(-1)!
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = heat * 0.8
        c.drawImage(light(), x - 80, y - 80, 160, 160)
        c.globalCompositeOperation = 'source-over'
        c.strokeStyle = GOLD.hot
        c.lineJoin = 'bevel'
        storm.forks.forEach((f) => {
          if (f[0]![0] < x + 30) return
          for (let i = 1; i < f.length; i++) { c.globalAlpha = heat * (1 - (0.75 * (i - 1)) / f.length); c.lineWidth = 1.6 - (1.1 * i) / f.length; trace(c, [f[i - 1]!, f[i]!]); c.stroke() }
        })
      }
      c.globalAlpha = 1
    }
    const step = (time: number) => {
      frame = requestAnimationFrame(step)
      if (time - last < (document.hasFocus() ? FRAME : ASIDE)) return
      last = time
      draw(time)
    }
    const go = () => { cancelAnimationFrame(frame); if (calm.matches) draw(0); else frame = requestAnimationFrame(step) }
    // Scrolled away it rests.
    const seen = new IntersectionObserver(([e]) => (e!.isIntersecting ? go() : cancelAnimationFrame(frame)))
    const size = new ResizeObserver(() => { if (calm.matches) draw(0) })
    seen.observe(el)
    size.observe(el)
    calm.addEventListener('change', go)
    return () => { cancelAnimationFrame(frame); seen.disconnect(); size.disconnect(); calm.removeEventListener('change', go) }
  }, [key, w, h])
  return <canvas ref={canvas} className="flow" aria-hidden="true" />
}

/** The sign of Wavethunder, as large as its parent makes it, for a page that has nothing to show yet. */
const SIDE = 600
const SIGN: Point[] = [[13, 2], [5, 13.5], [11, 13.5], [10, 22], [19, 9.5], [12.5, 9.5]]
const SIGN_D = `${SIGN.map(([x, y], i) => `${i ? 'L' : 'M'}${x * 25} ${y * 25}`).join('')}Z`
const SIGN_TEXT = ['skills', 'connectors', 'memory', 'hooks', 'instructions', 'subagents', 'plugins'].map((x, i) => `${x} ${DIGITS.slice(i * 5, i * 5 + 18)} `).join('')
function signPart({ d, text, tone }: Sign): Part {
  const shape = new Path2D(d)
  return { outer: shape, inner: shape, middle: lane([[300, 0], [300, SIDE]]), width: 60, tone, lanes: [], text, size: 15, right: false, cells: columns(shape, [126, 44, 480, 560], 15) }
}
export function BigBolt({ calm, text }: { calm?: boolean; /** What rains in it, instead of the names of the kinds. */ text?: string }) {
  return <span className="big-bolt" aria-hidden="true"><Flow w={SIDE} h={SIDE} strands={[]} sign={{ d: SIGN_D, text: text || SIGN_TEXT, tone: calm ? 'dark' : 'lit' }} /></span>
}
