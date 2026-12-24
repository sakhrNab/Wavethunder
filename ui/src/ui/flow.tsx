/** The bolt, drawn as light that is made of data. In every branch run the names and tokens of what really loads there,
 *  digits where the log has no name. Now and then a surge runs down a branch and lights up the group it lands on.
 *  All of it is one canvas, so it looks the same in every browser and in the desktop app. */
import { useEffect, useRef } from 'react'
import { type Lane, type Point, along, body, lane, lanes } from '../bolt'
import './flow.css'

type Tone = 'lit' | 'dark'
export interface Strand { way: readonly Point[]; width: number; tip?: number; text: string; tone: Tone }
/** Where the storm stands that the bolt comes out of, and how far the words reach that it stays clear of. */
export interface Storm { x: number; clear: number; forks: readonly (readonly Point[])[] }

export const DIGITS = '01104017903155208110172630019846205117044180293101065'

const INK: Record<Tone, { rim: string; glass: string; glow: string; line: string; far: string; near: string; head: string }> = {
  lit: { rim: '#fff0a8', glass: '#552c00', glow: '#ffd22e', line: '#fffae3', far: '#ffd966', near: '#fff6cf', head: '#ffffff' },
  dark: { rim: '#4d8496', glass: '#0b1c24', glow: '#2f7f99', line: '#6fa9bb', far: '#4d8fa5', near: '#9ad3e3', head: '#e9fbff' },
}
const FONT = 'px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
/** The bright edge of a branch. */
const RIM = 0.9
/** Pixels in a second: the letters, and a surge. */
const [DRIFT, SURGE] = [24, 900]
/** Time a changed bolt takes to its new shape. */
const TURN = 450
const FRAME = 30
/** The same while another window is in front. */
const ASIDE = 95
/** What falls needs fewer pictures: it goes from letter to letter. */
const SLOW = 85

/** Always the same for the same number, so nothing jumps when the bolt is drawn again. */
const chance = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }
const wrap = (n: number, of: number) => ((n % of) + of) % of
const canvasOf = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) })

interface Part { outer: Path2D; inner: Path2D | null; size: number; rows: Lane[]; middle: Lane; width: number; text: string; tone: Tone; /** Data falls through it, instead of streaming along. */ rain: boolean }
const partOf = ({ way, width, tip, text, tone }: Strand): Part => {
  const fit = lanes(way, width - 2 * RIM, tip)
  return { outer: new Path2D(body(way, width, tip)), inner: fit.size ? new Path2D(body(way, width - 2 * RIM, tip)) : null, size: fit.size, rows: fit.lanes, middle: lane(way), width, text, tone, rain: tone === 'dark' }
}

/** A soft round light, to be laid over the rest. */
const lights = new Map<string, HTMLCanvasElement>()
function light(colour: string): HTMLCanvasElement {
  const known = lights.get(colour)
  if (known) return known
  const el = canvasOf(128, 128)
  const c = el.getContext('2d')!
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [at, a] of [[0, 1], [0.18, 0.62], [0.42, 0.2], [0.7, 0.05], [1, 0]] as const) g.addColorStop(at, colour + Math.round(a * 255).toString(16).padStart(2, '0'))
  c.fillStyle = g
  c.fillRect(0, 0, 128, 128)
  lights.set(colour, el)
  return el
}

/** What stands still: the glow around the bolt, its bright edge and the dark glass the letters shine on. */
function still(parts: readonly Part[], forks: Storm['forks'], w: number, h: number, scale: number, /** A small drawing has less room for its glow. */ reach: number): HTMLCanvasElement {
  const el = canvasOf(w * scale, h * scale)
  const c = el.getContext('2d')!
  c.scale(scale, scale)
  for (const tone of ['dark', 'lit'] as const) {
    const [own, ink] = [parts.filter((p) => p.tone === tone && p.width > 0), INK[tone]]
    const all = new Path2D()
    own.forEach((p) => all.addPath(p.outer))
    c.fillStyle = c.shadowColor = ink.glow
    for (const [far, strength] of tone === 'lit' ? [[80, 0.5], [30, 0.8], [9, 1]] as const : [[30, 0.5]] as const) { c.shadowBlur = far * reach * scale; c.globalAlpha = strength; c.fill(all) }
    if (tone === 'lit') {
      c.strokeStyle = ink.line
      c.lineJoin = 'round'
      c.shadowBlur = 9 * scale
      forks.forEach((f) => f.slice(1).forEach(([x, y], i) => { c.lineWidth = 1.5 - (1.1 * i) / f.length; c.globalAlpha = 1 - (0.6 * i) / f.length; c.beginPath(); c.moveTo(...f[i]!); c.lineTo(x, y); c.stroke() }))
    }
    c.shadowBlur = 0
    c.globalAlpha = 1
    // Edges first, then the glass of all: where two overlap no line crosses, between two that touch one line stays.
    own.forEach((p) => { c.fillStyle = p.inner ? ink.rim : ink.line; c.fill(p.outer) })
    c.fillStyle = ink.glass
    own.forEach((p) => p.inner && c.fill(p.inner))
    // The edge shines into the glass. Only the light of it is wanted, so the band that throws it is drawn far outside.
    own.forEach((p) => {
      if (!p.inner) return
      c.save()
      c.clip(p.inner)
      c.strokeStyle = c.shadowColor = ink.glow
      c.translate(-9000, 0)
      c.shadowOffsetX = 9000 * scale
      c.lineWidth = Math.max(2, p.width * 0.3)
      for (const [far, strength] of tone === 'lit' ? [[0.8, 0.55], [0.32, 0.6]] as const : [[0.6, 0.35]] as const) {
        c.globalAlpha = strength
        c.shadowBlur = Math.min(90, p.width * far) * scale
        c.stroke(p.outer)
      }
      c.restore()
      if (p.rain && tone === 'lit') { c.strokeStyle = ink.rim; c.lineWidth = 3; c.lineJoin = 'round'; c.stroke(p.outer) }
    })
  }
  return el
}

/** Letters that stand upright while light falls through them. Each drop writes new ones over the old. */
function falling(c: CanvasRenderingContext2D, p: Part, n: number, t: number): void {
  const [ink, step] = [INK[p.tone], p.size * 0.98]
  c.save()
  c.clip(p.inner!)
  c.font = `700 ${p.size.toFixed(2)}${FONT}`
  p.rows.forEach((row, r) => {
    const seed = n * 31 + r + 1
    const [apart, fall] = [p.size * (12 + 12 * chance(seed)), p.size * (7 + 8 * chance(seed + 0.5))]
    for (let i = 0, s = 0; s < row.far.at(-1)!; i++, s += step) {
      const run = (t * fall - s) / apart + chance(seed + 0.25)
      const drop = Math.floor(run)
      const letter = p.text[wrap(i + drop * 23 + r * 41, p.text.length)]!
      if (letter === ' ') continue
      const b = (run - drop) * apart < step ? 1 : (1 - run + drop) ** 1.6
      const { x, y } = along(row, s)
      c.globalAlpha = 0.42 + 0.58 * b
      c.fillStyle = b > 0.9 ? ink.head : b > 0.35 ? ink.near : ink.far
      c.fillText(letter, x, y)
    }
  })
  c.restore()
}

/** Names on their way to the group they belong to. They can be read, and light runs through them ahead of their pace. */
function streaming(c: CanvasRenderingContext2D, p: Part, n: number, t: number, surge: number): void {
  const ink = INK[p.tone]
  c.save()
  c.clip(p.inner!)
  c.font = `700 ${p.size.toFixed(2)}${FONT}`
  const step = c.measureText('0').width
  const base = c.getTransform()
  const put = (text: string, x: number, y: number, angle: number) => { c.translate(x, y); c.rotate(angle + Math.PI); c.fillText(text, 0, 0); c.setTransform(base) }
  p.rows.forEach((row, r) => {
    const seed = n * 31 + r + 1
    const [apart, pace] = [p.size * (20 + 16 * chance(seed)), DRIFT * (3 + 2 * chance(seed + 0.5))]
    const moved = t * DRIFT * (0.8 + 0.5 * chance(seed + 0.75))
    const turned = Math.floor(moved / step)
    const bright: [string, number, number, number, number][] = []
    // All letters of a straight piece are written at once, then the bright ones again over them.
    let piece = { text: '', x: 0, y: 0, angle: NaN }
    let end = { x: 0, y: 0 }
    c.fillStyle = ink.far
    c.globalAlpha = 0.66
    const flush = () => { if (piece.text.trim()) put(piece.text, (piece.x + end.x) / 2, (piece.y + end.y) / 2, piece.angle) }
    for (let i = 0, s = moved % step; s < row.far.at(-1)!; i++, s += step) {
      const letter = p.text[wrap(turned - i + r * 57, p.text.length)]!
      const { x, y, angle } = along(row, s)
      if (angle !== piece.angle) { flush(); piece = { text: '', x, y, angle } }
      piece.text = letter + piece.text
      end = { x, y }
      if (letter === ' ') continue
      const run = (t * pace - s) / apart + chance(seed + 0.25)
      const behind = run - Math.floor(run)
      const b = Math.max(Math.exp(-(((s - surge) / 70) ** 2)), behind * apart < step * 1.5 ? 1 : (1 - behind) ** 1.6)
      if (b > 0.25) bright.push([letter, x, y, angle, b])
    }
    flush()
    c.globalCompositeOperation = 'lighter'
    for (const [, x, y, , b] of bright) if (b > 0.93) { c.globalAlpha = 0.5; c.drawImage(light(ink.glow), x - p.size, y - p.size, 2 * p.size, 2 * p.size) }
    c.globalCompositeOperation = 'source-over'
    for (const [letter, x, y, angle, b] of bright) { c.globalAlpha = b; c.fillStyle = b > 0.8 ? ink.head : ink.near; put(letter, x, y, angle) }
  })
  c.restore()
}

/** The strike itself: a white crack that runs down the branch, another one in every picture. */
function crack(c: CanvasRenderingContext2D, p: Part, at: number, seed: number): void {
  const length = p.middle.far.at(-1)!
  c.lineJoin = 'round'
  c.strokeStyle = INK[p.tone].head
  let last: [number, number] | null = null
  for (let s = at - 190, i = 0; s <= at; s += 13, i++) {
    if (s < 0 || s > length) { last = null; continue }
    const { x, y, angle } = along(p.middle, s)
    const off = (chance(seed + i * 3.1) - 0.5) * Math.max(3, p.width * 0.75)
    const here: [number, number] = [x - Math.sin(angle) * off, y + Math.cos(angle) * off]
    if (last) { const near = 1 - (at - s) / 190; c.globalAlpha = near; c.lineWidth = 0.6 + 1.3 * near; c.beginPath(); c.moveTo(...last); c.lineTo(...here); c.stroke() }
    last = here
  }
}

/** The storm behind it: data that falls and is not in the bolt. */
function rain(c: CanvasRenderingContext2D, { x, clear }: Storm, w: number, h: number, t: number): void {
  c.font = `600 9${FONT}`
  c.fillStyle = '#8fd0e2'
  for (let col = 0, at = w - 6; at > clear + 20; col++, at -= 13) {
    const [apart, fall] = [90 + 130 * chance(col + 500), 34 + 46 * chance(col + 700)]
    for (let i = 0, y = 6; y < h * 0.8; i++, y += 12) {
      const near = 1 - Math.hypot((at - x) / (w * 0.4), y / (h * 0.78))
      if (near <= 0.03) continue
      const run = (t * fall - y) / apart + chance(col + 900)
      const drop = Math.floor(run)
      c.globalAlpha = near * (0.07 + 0.42 * (1 - run + drop) ** 3)
      c.fillText(DIGITS[wrap(i * 7 + col * 11 + drop * 5, DIGITS.length)]!, at, y)
    }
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

/** Draws into its parent. `w` and `h` are the measure the strands are given in. */
export function Flow({ w, h, strands, storm, sign }: { w: number; h: number; strands: readonly Strand[]; storm?: Storm; /** Instead of strands: one outline, with rain in it. */ sign?: { d: string; text: string; tone: Tone } }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const shown = useRef<{ from: readonly Strand[]; to: readonly Strand[]; since: number }>({ from: strands, to: strands, since: -TURN })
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
    shown.current = { from: between(before.from, before.to, ease(start - before.since)), to: strands, since: before.to === strands ? -TURN : start }
    let [frame, last, slow, scale, turned] = [0, 0, 0, 0, false]
    const back = document.createElement('canvas')
    let parts: Part[] = []
    let bolt: HTMLCanvasElement | null = null
    const draw = (time: number) => {
      const wanted = (el.clientWidth / w) * devicePixelRatio
      if (wanted === 0) return
      const fresh = wanted !== scale
      if (fresh) { scale = wanted; el.width = Math.round(w * scale); el.height = Math.round(h * scale) }
      if (fresh || !turned) {
        const part = calm.matches ? 1 : ease(time - shown.current.since)
        turned = part >= 1
        parts = sign ? [signPart(sign)] : between(shown.current.from, strands, part).map(partOf)
        bolt = still(parts, storm?.forks ?? [], w, h, scale, storm || sign ? 1 : 0.32)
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
        if (storm) { flash(b, storm, w, h, scale); rain(b, storm, w, h, t) }
        b.globalAlpha = 1
        b.drawImage(bolt!, 0, 0, w, h)
        parts.forEach((p, n) => { if (p.rain && p.inner) falling(b, p, n, t) })
      }
      clean(c)
      c.drawImage(back, 0, 0, w, h)
      parts.forEach((p, n) => {
        if (p.width <= 0) return
        const length = p.middle.far.at(-1)!
        const every = (p.tone === 'lit' ? 2.6 : 5) + 3 * chance(n + 40)
        const surge = calm.matches || sign ? -999 : wrap(t + every * chance(n + 60), every) * SURGE - 60
        if (p.inner && !p.rain) streaming(c, p, n, t, surge)
        if (surge < 0) return
        c.globalCompositeOperation = 'lighter'
        const shine = (x: number, y: number, r: number, a: number) => { c.globalAlpha = a; c.drawImage(light(INK[p.tone].glow), x - r, y - r, 2 * r, 2 * r) }
        if (surge < length + 190 && p.tone === 'lit') crack(c, p, surge, Math.floor(time / 45) * 7 + n)
        if (surge < length) { const { x, y } = along(p.middle, surge); shine(x, y, Math.max(26, p.width * 1.8), p.tone === 'lit' ? 0.85 : 0.5) } else {
          const faded = 1 - (surge - length) / (SURGE * 0.7)
          if (faded > 0) { const [x, y] = p.middle.points.at(-1)!; shine(x, y, 30 + 46 * (1 - faded ** 2), (p.tone === 'lit' ? 0.75 : 0.4) * faded) }
        }
        c.globalCompositeOperation = 'source-over'
      })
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
const signPart = ({ d, text, tone }: { d: string; text: string; tone: Tone }): Part => ({ outer: new Path2D(d), inner: new Path2D(d), size: 14, rows: Array.from({ length: 31 }, (_, i) => lane([[126 + i * 11.6, 44], [126 + i * 11.6, 560]])), middle: lane([[300, 0], [300, SIDE]]), width: 74, text, tone, rain: true })
export function BigBolt({ calm }: { calm?: boolean }) {
  return <span className="big-bolt" aria-hidden="true"><Flow w={SIDE} h={SIDE} strands={[]} sign={{ d: SIGN_D, text: SIGN_TEXT, tone: calm ? 'dark' : 'lit' }} /></span>
}
