import { useMemo, useState } from 'react'
import { type Project, hookLevels, k, plural } from '../model'
import './pile.css'

const PLOT = 190
/** Hook text piling up over the measured session. It drops where Claude Code shortened the conversation. */
export function Pile({ project, peak }: { project: Project; peak: number }) {
  const levels = useMemo(() => hookLevels(project), [project])
  const [at, setAt] = useState<number | null>(null)
  const n = levels.length
  const top = peak * 1.06
  const x = (i: number) => (i / (n - 1)) * 1000
  const y = (v: number) => PLOT - (v / top) * PLOT
  const edge = levels.map((v, i) => (project.compactions.includes(i) && i > 0 ? `L${x(i)} ${y(levels[i - 1]!)}` : '') + `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join('').replace(/^L[^M]*/, '')
  const message = (i: number) => Math.round((i / (n - 1)) * project.timeline_messages)
  return (
    <figure className="pile hooks">
      <div className="pile-scale" aria-hidden="true">{[peak, peak / 2, 0].map((v) => <span key={v} style={{ top: y(v) }}>{k(v)}</span>)}</div>
      <div className="pile-plot" style={{ height: PLOT }} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.min(n - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (n - 1))))) }} onPointerLeave={() => setAt(null)}>
        <svg viewBox={`0 0 1000 ${PLOT}`} preserveAspectRatio="none" role="img" aria-label={`Hook text in the conversation, up to ${k(peak)} tokens`}>
          {[peak, peak / 2].map((v) => <line key={v} className="grid-line" x1="0" x2="1000" y1={y(v)} y2={y(v)} />)}
          <path className="pile-area" d={`${edge}L1000 ${PLOT}L0 ${PLOT}Z`} /><path className="pile-edge" d={edge} />
        </svg>
        {at !== null && <><i className="cross" style={{ left: `${(at / (n - 1)) * 100}%` }} /><p className={`tip${at > n / 2 ? ' before' : ''}`} style={{ left: `${(at / (n - 1)) * 100}%` }}><b>{k(levels[at]!)}</b> after {plural(message(at), 'message')}</p></>}
      </div>
      <figcaption><span>First message</span>{project.compactions.some((i) => i > 0) && <span>A drop: Claude Code shortened the conversation</span>}<span>{plural(project.timeline_messages, 'message')} later</span></figcaption>
    </figure>
  )
}
