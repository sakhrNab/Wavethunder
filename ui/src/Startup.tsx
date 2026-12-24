/** A, The Strike: a bolt falls through everything that loads and lands on the project. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ScreenProps } from './App'
import { FAMILY_LABEL, type Layer, type Project, SCOPE_LABEL, hookLevels, k, layersOf, locked, noSwitch, repeatingHooks } from './model'
import { Locked, Switch } from './ui/controls'
import { type Lever, PreviewLine, ScopeBar, SourceList, UnusedAction, hookCost, hookText, unusedText, useLever } from './ui/parts'
import './strike.css'

const GROUND = 190
const BOLT = 312 // centre of the lane the bolt falls through
const BASE = 78 // the ground line, measured from the bottom
/** Decoration: the bolt widens by what each layer adds. The bars beside it carry the exact size. */
function boltPath(x: number, rowH: number, widths: readonly number[], grow = 0): string {
  const last = widths.length - 1
  // One slanted shard per layer, all drawn in the same direction so overlaps never leave holes.
  const lean = (i: number) => 18 + ((i * 29) % 19)
  const shift = (i: number) => ((i * 41) % 23) - 11
  const shards = widths.map((width, i) => {
    const w = width + grow
    const top = i === 0 ? -30 : i * rowH - rowH * 0.1
    const bottom = i === last ? (i + 1) * rowH + GROUND - BASE : (i + 1) * rowH + 4
    const a = x + lean(i) + shift(i)
    const b = x - lean(i) + shift(i)
    const foot = i === last ? 0.12 : 0.5
    return `M${a - w * 0.4} ${top}L${a + w * 0.75} ${top - w * 0.3}L${b + w * foot} ${bottom}L${b - w * foot} ${bottom - (i === last ? 0 : w * 0.25)}Z`
  })
  const joints = widths.slice(1).map((width, i) => {
    const w = width + grow
    const from = x - lean(i) + shift(i)
    const to = x + lean(i + 1) + shift(i + 1)
    const y = (i + 1) * rowH
    return `M${from - w * 0.5} ${y + 4 - w * 0.25}L${from} ${y - w * 0.9}L${to + w * 0.75} ${y - rowH * 0.1 - w * 0.3}L${to} ${y + w * 0.6}L${from + w * 0.5} ${y + 4}Z`
  })
  return [...shards, ...joints].join('')
}

/** Decoration: thin side branches that fade into the clouds. */
function sparks(x: number, rowH: number, rows: number): string {
  return Array.from({ length: rows }, (_, i) => {
    const side = i % 2 ? 1 : -1
    const y = (i + 0.35) * rowH
    // Short, and between the rows, so they never cross a label or a bar.
    return `M${x} ${y + rowH * 0.42}l${side * 26} ${rowH * 0.08}l${side * 7} ${rowH * 0.07}l${side * 20} ${rowH * 0.08}`
  }).join('')
}

/** A cloud bank's lower edge, the same every time for the same layer. */
function cloudPath(w: number, h: number, seed: number): string {
  let d = `M0 -40H${w}V${h}`
  let x = w
  for (let i = 0; x > 0; i++) {
    const step = 62 + ((seed * 53 + i * 71) % 78)
    const dip = 9 + ((seed * 31 + i * 43) % 15)
    d += `q${-step / 2} ${dip * 2} ${-step} 0`
    x -= step
  }
  return `${d}V-40Z`
}

const mix = (a: readonly number[], b: readonly number[], t: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i]! - v) * t)).join(' ')})`
const HIGH = [13, 38, 48]
const LOW = [40, 66, 84]

/** The land after the strike: hook text piles up, then falls away at each compaction. */
function ridge(p: Project, from: number, w: number, base: number): string {
  const l = hookLevels(p)
  const peak = Math.max(...l, 1)
  const at = (i: number) => from + (i / (l.length - 1)) * (w - from)
  const y = (n: number) => (base - (n / peak) * 92).toFixed(1)
  return `M${from} ${base}` + l.map((n, i) => (p.compactions.includes(i) && i > 0 ? `L${at(i)} ${y(l[i - 1]!)}` : '') + `L${at(i)} ${y(n)}`).join('') + `L${w} ${base}Z`
}

function Storm({ project, layers, lever, max, picked, pick, name }: { project: Project; layers: Layer[]; lever: Lever; max: number; picked: string; pick: (id: string) => void; name: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const rowH = (box.h - GROUND) / layers.length
  const live = (l: Layer) => l.sources.reduce((n, s) => n + lever.live(s), 0)
  const wasted = (l: Layer) => l.sources.reduce((n, s) => n + (s.family === 'tools' && s.used === 0 && !noSwitch(s) ? lever.live(s) : 0), 0)
  const switchable = layers.reduce((n, l) => n + l.tokens, 0) || 1
  const cost = hookCost(project)
  let carried = 0
  const widths = layers.map((l) => 4 + 32 * ((carried += live(l)) / switchable))
  const x = BOLT
  const shown = lever.next ?? lever.now

  return (
    <div className="storm" ref={ref}>
      {box.w > 0 && (
        <svg className="sky" viewBox={`0 0 ${box.w} ${box.h}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="horizon" x2="0" y2="1"><stop stopColor="#28425a" /><stop offset="1" stopColor="#8f9a72" /></linearGradient>
            <filter id="glow" x="-200%" width="500%" y="-100%" height="300%"><feGaussianBlur stdDeviation="16" /></filter>
          </defs>
          <rect y={box.h - GROUND - 20} width={box.w} height={GROUND - BASE + 20} fill="url(#horizon)" />
          {layers.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => (
            <path key={l.id} className={`cloud${live(l) === 0 ? ' clear' : ''}`} transform={`translate(0 ${i * rowH})`} d={cloudPath(box.w, rowH, i + 1)} fill={mix(HIGH, LOW, i / Math.max(1, layers.length - 1))} />
          ))}
          {cost.peak > 0 && <path className={`ridge${picked === 'after' ? ' picked' : ''}`} d={ridge(project, x + 40, box.w, box.h - BASE)} />}
          <path className="land" d={`M0 ${box.h - BASE - 12}Q${x * 0.5} ${box.h - BASE - 26} ${x} ${box.h - BASE}H${box.w}V${box.h}H0Z`} />
          <g className="bolt">
            <path className="halo" filter="url(#glow)" d={boltPath(x, rowH, widths, 16)} />
            <path className="spark" d={sparks(x, rowH, layers.length)} />
            <path className="core-light" d={boltPath(x, rowH, widths)} />
            <ellipse className="impact" filter="url(#glow)" cx={x - 20} cy={box.h - BASE} rx={130} ry={14} />
          </g>
        </svg>
      )}
      <ol className="layers" style={{ bottom: GROUND }}>
        {layers.map((l, i) => {
          const on = live(l) > 0
          const canSwitch = l.sources.filter((s) => !noSwitch(s))
          const anyOn = canSwitch.some((s) => lever.on(s))
          return (
            <li key={l.id} className={`${l.family}${picked === l.id ? ' picked' : ''}${on ? '' : ' off'}`} style={{ '--i': i } as React.CSSProperties}>
              <button type="button" className="layer" aria-pressed={picked === l.id} onClick={() => pick(l.id)}>
                <span className="layer-name"><small>{l.scope === 'global' ? 'From global' : 'Only here'}</small><b>{FAMILY_LABEL[l.family]}</b></span>
                <span className="layer-bar"><i style={{ width: `${((live(l) - wasted(l)) / max) * 100}%` }} /><i className="unused-part" style={{ width: `${(wasted(l) / max) * 100}%` }} /></span>
                <span className="layer-size">{k(live(l))}</span>
              </button>
              {canSwitch.length === 0 ? <Locked label="No switch" /> : <Switch on={anyOn} label={`All ${FAMILY_LABEL[l.family]}, ${SCOPE_LABEL[l.scope]}`} onChange={(v) => lever.apply(lever.flipped(canSwitch, v))} onPreview={(s) => lever.preview(s ? lever.flipped(canSwitch, !anyOn) : null)} />}
            </li>
          )
        })}
      </ol>
      <div className="ground" style={{ height: BASE }}>
        <p className="struck"><b>{name}</b><span>{k(shown.after)} before you type, {k(shown.byScope.fixed + shown.byScope.rest)} of it locked</span></p>
        <button type="button" className={`aftershock hooks${picked === 'after' ? ' picked' : ''}`} aria-pressed={picked === 'after'} onClick={() => pick('after')}>
          <b>{cost.peak > 0 ? `After you type, hooks pile up to ${k(cost.peak)} more` : 'After you type'}</b>
          <span>{hookText(project)}</span>
        </button>
      </div>
    </div>
  )
}

export function Startup(props: ScreenProps) {
  const { project, names } = props
  const lever = useLever(props)
  const all = useMemo(() => layersOf(project), [project])
  const layers = all.filter((l) => !locked(l))
  const max = Math.max(1, ...layers.map((l) => l.tokens))
  const [choice, setChoice] = useState('')
  const fallback = layers.find((l) => l.id === 'global:tools') ?? all.at(-1)!
  const layer = all.find((l) => l.id === choice) ?? fallback
  const after = choice === 'after'
  const name = names.get(project.id)!

  return (
    <main className="strike">
      <section className="story">
        <h1><em>{k(lever.now.after)} tokens</em> before you type{lever.now.after !== lever.today.after && ', once applied'}</h1>
        <p className="lead">{unusedText(lever, project)}</p>
        <UnusedAction lever={lever} project={project} />
        <ScopeBar lever={lever} />
        <PreviewLine lever={lever} />
        <div className="inside">
          <h2>{after ? 'Hooks that repeat' : `${FAMILY_LABEL[layer.family]}, ${layer.scope === 'global' ? 'from global' : 'only here'}`}</h2>
          {after && repeatingHooks(project).length === 0
            ? <p className="lead">No hook added text after the start in the session measured.</p>
            : <SourceList key={after ? 'after' : layer.id} sources={after ? repeatingHooks(project) : layer.sources} project={project} lever={lever} scale={after || locked(layer) ? undefined : max} />}
        </div>
      </section>
      <Storm key={project.id} project={project} layers={layers} lever={lever} max={max} picked={after ? 'after' : layer.id} pick={setChoice} name={name} />
    </main>
  )
}
