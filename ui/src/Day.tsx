/** Standing on one day. The bolt of that day falls out of the river where the person stands, and below it is what differs
 *  from now, with one press that brings the project back to how it was. */
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ScreenProps } from './App'
import { usePast } from './api'
import { fall, thick } from './bolt'
import { type Known, ThingDiff, parted, standing } from './Changes'
import { FAMILY_LABEL, type Family, type Seen, flipOne, forgetOne, k, plural, refId } from './model'
import { type PastDay, pastDays, places, since } from './past'
import { familyOfKind } from './story'
import { Button, Icon, type IconName } from './ui/controls'
import { DIGITS, Flow } from './ui/flow'
import { Reading } from './ui/reading'
import { RIVER, River } from './ui/river'
import './day.css'

/** The bolt ends on the signs, the light goes on below them. */
const [SKY, GLOW] = [268, 50]
const GROUND = SKY - 20
/** The trunk is as thick as the river at its widest, not as on the Overview. */
const SLIM = 0.4
const ORDER: Family[] = ['hooks', 'rules', 'skills', 'tools', 'core']
const ICON: Record<Family, IconName> = { tools: 'connector', skills: 'skill', rules: 'instructions', hooks: 'hook', core: 'lock' }
export const longDay = (t: number) => new Date(t * 1000).toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/ (\d+)$/, '\u00a0$1')

/** What each family weighed on a day. The rest of the start is Claude Code itself and the first message. */
function weigh(d: PastDay, things: readonly Seen[]): Record<Family, number> {
  const out: Record<Family, number> = { hooks: 0, rules: 0, skills: 0, tools: 0, core: 0 }
  for (const [t, n] of d.on) out[familyOfKind(things[t]!.kind)] += n
  out.core = Math.max(0, d.size - out.hooks - out.rules - out.skills - out.tools)
  return out
}

interface Props extends ScreenProps { /** The way to the other views of the Timeline. */ views: ReactNode; things: readonly Seen[]; info: Known; /** The day to stand on first, from the line of days. */ day: number | null; setDay: (day: number) => void; busy: boolean; look: (t: Seen, project: string) => void; /** Projects with many days known, for one that has too few. */ rich: readonly { id: string; days: number }[] }
export function DayView(props: Props) {
  const { project, names, version, things, info, day, setDay, drafts, setDrafts, busy, look, views } = props
  const load = usePast(project.id, version)
  const known = useMemo(() => (t: number) => info.sizes.get(things[t]?.item ?? '') ?? 0, [info, things])
  const days = useMemo(() => pastDays(load.data ?? [], known), [load.data, known])
  const turned = useMemo(() => days.map((d, i) => i > 0 && (() => { const s = since(days[i - 1]!, d); return s.came.length + s.gone.length > 0 })()), [days])
  const root = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ w: number; marks: number[] }>({ w: 0, marks: [] })
  const there = days.length > 0
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const measure = () => setAt({ w: el.clientWidth, marks: [...el.querySelectorAll<HTMLElement>('.day-marks .mark')].map((m) => m.offsetLeft + m.offsetWidth / 2) })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [there])
  const [all, setAll] = useState(false)

  if (!load.data) return <header><h1>Any day of {names.get(project.id)}</h1><Reading what="Reading what loaded on every day before." load={load} /><div className="time-tools">{views}</div></header>
  if (days.length < 2) {
    return (
      <header className="day-few">
        <h1>{days.length ? `${longDay(days[0]!.day)} is the only day known` : 'No day to stand on'}</h1>
        <p className="lead">{days.length ? 'So there is none to go back to yet. After a session on another day you can stand on both here.' : 'No session here lists what it loaded.'}</p>
        <div className="time-tools">{views}</div>
        {props.rich.length > 0 && <><p>These projects have many days:</p><div>{props.rich.map((r) => <Button key={r.id} onClick={() => props.select(r.id)}>{names.get(r.id)}, {r.days} days</Button>)}</div></>}
      </header>
    )
  }
  const newest = days.length - 1
  // Without a day it starts where it is worth looking: right before the last change.
  const lastTurn = turned.lastIndexOf(true)
  const chosen = day === null ? -1 : days.findIndex((d) => d.day === day)
  const i = chosen >= 0 ? chosen : Math.max(0, lastTurn > 0 ? lastTurn - 1 : newest - 1)
  const [then, now] = [days[i]!, days[newest]!]
  const go = (n: number) => { setAll(false); setDay(days[n]!.day) }
  const diff = since(then, now)
  const ids = [project.id]
  const turn = { ...props, ids, info }
  const later = (t: number) => now.on.has(t)
  const { gone, quiet } = parted(diff.gone, things, later, turn)
  /** Each switch that stands otherwise than on that day, and those for which a choice waits already. */
  const each = [...gone.map((t) => ({ t, then: true })), ...diff.came.map((t) => ({ t, then: false }))].flatMap((x) => standing(things[x.t]!, turn).map((s) => ({ ...s, then: x.then })))
  const one = (list: typeof each) => [...new Map(list.map((x) => [refId(x.s), x])).values()]
  const [open, waits] = [one(each.filter((x) => x.on !== x.then)), one(each.filter((x) => x.on === x.then && x.waits))]
  const fixed = gone.length + diff.came.length - each.length

  const [was, is] = [weigh(then, things), weigh(now, things)]
  const xs = at.w > 0 ? places(days, at.w, RIVER.edge) : []
  const named = (f: Family) => [...then.on].filter(([t]) => familyOfKind(things[t]!.kind) === f).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([t, n]) => ({ tokens: Math.max(1, n), text: `${info.label(things[t]!)} ${n}  ` }))
  const reaches = ORDER.map((f, n) => ({ x: at.marks[n] ?? 0, width: thick(was[f], then.size) * SLIM }))
  const ways = at.marks.length === ORDER.length ? fall([xs[i]!, RIVER.middle], reaches, GROUND) : []
  const size = Math.abs(then.size - now.size)
  const heavy = (list: readonly number[]) => [...list].sort((a, b) => then.on.get(b)! - then.on.get(a)!)
  return (
    <div className="day scroll">
      <header>
        <h1>{i === newest ? 'Newest day' : longDay(then.day)}: {k(then.size)} before you typed</h1>
        <p className="lead">{i === newest ? `${longDay(now.day)}. ${plural(then.on.size, 'thing')} loaded.` : `${size < 100 ? 'As much as' : `${k(size)} ${then.size > now.size ? 'more' : 'less'} than`} on the newest day, ${longDay(now.day)}. ${gone.length + diff.came.length === 0 ? 'The same things loaded.' : `${[gone.length && `${plural(gone.length, 'thing')} loaded then and ${gone.length === 1 ? 'is' : 'are'} gone`, diff.came.length && `${diff.came.length} came since`].filter(Boolean).join(', ')}.`}`}{fixed > 0 && open.length > 0 ? ` ${fixed} of them ${fixed === 1 ? 'has' : 'have'} no switch.` : ''}</p>
        <div className="time-tools">
          {views}
          <span className="push" />
          <Button icon="left" label="The day before" disabled={i === 0} onClick={() => go(i - 1)} />
          <Button icon="right" label="The day after" disabled={i === newest} onClick={() => go(i + 1)} />
          {open.length > 0 ? <Button variant="primary" icon="undo" disabled={busy} onClick={() => setDrafts(open.reduce((d, x) => flipOne(d, x.id, x.s, x.then), drafts))}>Bring back this day, {plural(open.length, 'switch', 'switches')}</Button>
            : waits.length > 0 && <Button icon="redo" disabled={busy} onClick={() => setDrafts(waits.reduce((d, x) => forgetOne(d, x.id, refId(x.s)), drafts))}>Leave it as it is now</Button>}
        </div>
      </header>
      <div className="day-sky" ref={root} style={{ height: SKY }}>
        {ways.length > 0 && <div className="day-bolt" style={{ height: SKY + GLOW }}><Flow w={at.w} h={SKY + GLOW} strands={ORDER.map((f, n) => ({ way: ways[n]!, width: reaches[n]!.width, tone: f === 'core' ? 'dark' as const : 'lit' as const, tip: 0.6, loads: f === 'core' ? [{ tokens: 1, text: DIGITS }] : named(f) }))} /></div>}
        {at.w > 0 && <River label="Day to stand on" days={days} at={xs} width={at.w} value={i} turned={(n) => turned[n]!} onChange={go} say={(n) => `${longDay(days[n]!.day)}, ${k(days[n]!.size)}`} />}
        <div className="day-marks" style={{ top: GROUND - 20 }}>
          {ORDER.map((f) => (
            <div key={f} className={`day-mark ${f}`}>
              <span className={`mark${was[f] > 0 ? '' : ' out'}`}><Icon name={ICON[f]} size={20} /></span>
              <p><b>{k(was[f])}</b><small>{FAMILY_LABEL[f]}{i !== newest && Math.abs(is[f] - was[f]) >= 100 ? `, now ${k(is[f])}` : ''}</small></p>
            </div>
          ))}
        </div>
      </div>
      <section className="day-then">
        {i !== newest && gone.length + diff.came.length + quiet.length > 0 && <ThingDiff {...props} ids={ids} info={info} gone={diff.gone} came={diff.came} things={things} later={later} most={all ? 400 : 14} weigh={(t) => then.on.get(t) ?? now.on.get(t) ?? 0} label={`What changed in ${names.get(project.id)} since that day`} open={(t) => look(t, project.id)} />}
        {diff.same.length > 0 && (
          <div className="day-same">
            <h3>{i === newest ? 'Loaded on this day' : 'Loaded then and still now'}<span>{plural(diff.same.length, 'thing')}, {k(diff.same.reduce((n, t) => n + then.on.get(t)!, 0))} tokens</span></h3>
            <ThingDiff {...props} still ids={ids} info={info} gone={[]} came={heavy(diff.same)} things={things} later={later} most={i === newest ? 16 : 6} weigh={(t) => then.on.get(t) ?? 0} label="What stayed the same" open={(t) => look(t, project.id)} />
          </div>
        )}
      </section>
    </div>
  )
}
