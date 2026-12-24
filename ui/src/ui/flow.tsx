/** The data inside the bolt. It runs down in drops: each writes its letters over those of the one before and they
 *  fade behind it. The letters are the names and tokens of what really loads there, digits where the log has no name. */
import { useEffect, useMemo, useRef } from 'react'
import { type Letters, type Point, body, letters } from '../bolt'
import './flow.css'

export interface Stream {
  /** The outline the data stays in. */
  d: string
  letters: Letters
  text: string
  tone: 'lit' | 'dark'
  /** The way goes to the left, so names are laid the other way round and can be read. */
  back?: boolean
  /** Too thin for letters: the same data as dashes on this way. */
  wire?: { way: readonly Point[]; width: number }
}
export const stream = (way: readonly Point[], width: number, text: string, tone: Stream['tone'], tip?: number): Stream => {
  const fit = letters(way, width, tip)
  return { d: body(way, fit.size ? width - 2 : width, tip), letters: fit, text, tone, back: tone === 'lit', ...(fit.size ? {} : { wire: { way, width } }) }
}

export const DIGITS = '01104017903155208110172630019846205117044180293101065'
/** What is left of a letter just before the next drop writes over it. */
const FAINT = 0.42
const FRAME = 40
/** Always the same for the same row, so nothing jumps when the bolt is drawn again. */
const chance = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }

type Scene = (Stream & { path: Path2D })[]
interface Ink { lit: string; dark: string; head: string; gap: string }
function paint(c: CanvasRenderingContext2D, scene: Scene, t: number, rise: number, ink: Ink): void {
  scene.forEach(({ path, letters: { size, rows }, text, tone, back, wire }, n) => {
    c.save()
    c.clip(path)
    if (wire) {
      c.globalAlpha = 0.6 * rise
      c.strokeStyle = ink.gap
      c.lineWidth = wire.width * 0.42
      c.setLineDash([1.5, 2.5, 4, 2.5, 1.5, 5, 2.5, 2.5, 6, 7])
      c.lineDashOffset = -t * 120
      c.beginPath()
      wire.way.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
      c.stroke()
    }
    c.font = `700 ${size.toFixed(1)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
    rows.forEach((row, r) => {
      const seed = n * 31 + r
      const [speed, apart] = [size * (9 + 9 * chance(seed)), size * (11 + 11 * chance(seed + 0.5))]
      row.forEach(({ x, y, at }, i) => {
        const run = (t * speed - at) / apart + chance(seed + 0.25)
        const drop = Math.floor(run)
        const behind = run - drop
        const place = (back ? -i : i) + drop * 23 + r * 41
        const letter = text[((place % text.length) + text.length) % text.length]!
        if (letter === ' ') return
        const head = behind * apart < size
        c.globalAlpha = rise * (head ? 1 : FAINT + (1 - FAINT) * (1 - behind) ** 1.4)
        c.fillStyle = head ? ink.head : ink[tone]
        c.fillText(letter, x, y)
      })
    })
    c.restore()
  })
}

/** Lies over the drawn bolt and fills its parent. `w` and `h` are the measure the streams are given in. */
export function Flow({ w, h, streams }: { w: number; h: number; streams: readonly Stream[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const changed = useRef(0)
  const key = streams.map((s) => s.d + s.text).join()
  const scene = useMemo<Scene>(() => streams.filter((s) => s.letters.size > 0 || (s.wire?.width ?? 0) > 0).map((s) => ({ ...s, path: new Path2D(s.d) })), [key])
  useEffect(() => {
    const el = canvas.current!
    const c = el.getContext('2d')
    if (!c) return
    const style = getComputedStyle(el)
    const [lit, dark, head, gap] = ['lit', 'dark', 'head', 'gap'].map((x) => style.getPropertyValue(`--data-${x}`)) as [string, string, string, string]
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let [frame, last] = [0, 0]
    const draw = (now: number) => {
      const scale = (el.clientWidth / w) * devicePixelRatio
      const [wide, high] = [Math.round(w * scale), Math.round(h * scale)]
      if (el.width !== wide || el.height !== high) [el.width, el.height] = [wide, high]
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, wide, high)
      c.setTransform(scale, 0, 0, scale, 0, 0)
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      // A bolt that changes its shape takes a moment to get there. The data comes up with it.
      paint(c, scene, still.matches ? 60 : now / 1000, still.matches || changed.current === 0 ? 1 : Math.min(1, 0.2 + (now - changed.current) / 450), { lit, dark, head, gap })
    }
    const step = (now: number) => {
      frame = requestAnimationFrame(step)
      if (now - last < FRAME) return
      last = now
      draw(now)
    }
    const go = () => { cancelAnimationFrame(frame); if (still.matches) draw(0); else frame = requestAnimationFrame(step) }
    // Scrolled away it rests.
    const seen = new IntersectionObserver(([e]) => (e!.isIntersecting ? go() : cancelAnimationFrame(frame)))
    const size = new ResizeObserver(() => { if (still.matches) draw(0) })
    seen.observe(el)
    size.observe(el)
    still.addEventListener('change', go)
    return () => { cancelAnimationFrame(frame); seen.disconnect(); size.disconnect(); still.removeEventListener('change', go); changed.current = performance.now() }
  }, [scene, w, h])
  return <canvas ref={canvas} className="flow" aria-hidden="true" />
}

/** The sign of Wavethunder, as large as its parent makes it, for a page that has nothing to show yet. */
const SIGN: Point[] = [[13, 2], [5, 13.5], [11, 13.5], [10, 22], [19, 9.5], [12.5, 9.5]]
const SIDE = 600
const SIGN_D = `${SIGN.map(([x, y], i) => `${i ? 'L' : 'M'}${x * 25} ${y * 25}`).join('')}Z`
const FALL: Letters = { size: 17, rows: Array.from({ length: 24 }, (_, c) => Array.from({ length: 30 }, (_, i) => ({ x: 128 + c * 15, y: 40 + i * 18, at: i * 18 }))) }
export function BigBolt({ calm }: { calm?: boolean }) {
  const tone = calm ? 'dark' : 'lit'
  return (
    <span className={`big-bolt${calm ? ' calm' : ''}`} aria-hidden="true">
      <svg viewBox={`0 0 ${SIDE} ${SIDE}`}><path className={`${tone} glass`} d={SIGN_D} /></svg>
      <Flow w={SIDE} h={SIDE} streams={[{ d: SIGN_D, letters: FALL, tone, text: ['skills', 'connectors', 'memory', 'hooks', 'instructions', 'subagents', 'plugins'].map((x, i) => `${x} ${DIGITS.slice(i * 5, i * 5 + 18)} `).join('') }]} />
    </span>
  )
}
