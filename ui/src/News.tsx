/** What started loading since the person last looked. Each new thing strikes in as a branch of its own, as thick as the
 *  tokens it adds, and stays here until the person says that it was seen. */
import { type CSSProperties, Fragment, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { type Came, type Fresh, type Load, seenUpTo, useTimeline } from './api'
import { arrive } from './bolt'
import { NOUN, known, turnOf } from './Changes'
import { iconOf, kindOf } from './kinds'
import { type Kinds, type Project, type Target, k, plural, refId } from './model'
import { Button, Icon, Name } from './ui/controls'
import { Diff } from './ui/diff'
import { BigBolt, Flow } from './ui/flow'
import { useMarks } from './ui/marks'
import { Reading } from './ui/reading'
import './news.css'

const DAY = 86_400
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
const midnight = () => new Date().setHours(0, 0, 0, 0) / 1000
/** A moment as a person says it: today 14:02, yesterday 18:40, 12 Dec. */
export const moment = (t: number) => { const m = midnight(); return t >= m ? `today ${clock(t)}` : t >= m - DAY ? `yesterday ${clock(t)}` : new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' }) }

/** One line of the page: a thing, or all parts of one plugin, which has one switch. */
export interface Arrival { id: string; kind: Kinds; name: string; parts: Came[]; /** The project and what this adds to a start there. */ where: [string, number][]; adds: number; at: number; grew: boolean; target: Target }

export function arrivals(items: readonly Came[], projects: readonly Project[]): Arrival[] {
  const info = known(projects)
  const out = new Map<string, Arrival>()
  for (const c of items) {
    const s = info.switches.get(c.item)
    const plugin = s?.control === 'plugin' ? s.key.split('@')[0]! : null
    const id = plugin ? `plugin ${plugin} ${c.was !== null}` : `${c.item} ${c.was !== null}`
    const mine = c.projects.filter(([p]) => projects.some((x) => x.id === p)).map(([p, n]): [string, number] => [p, Math.max(0, n - (c.was ?? 0))])
    if (mine.length === 0) continue
    const was = out.get(id)
    if (!was) {
      out.set(id, { id, kind: plugin ? 'plugin' : (c.kind as Kinds), name: plugin ?? info.label(c), parts: [c], where: mine, adds: 0, at: c.at, grew: c.was !== null, target: plugin ? { kind: 'plugin', ref: refId(s!), name: plugin } : info.target(c) })
      continue
    }
    was.parts.push(c)
    was.at = Math.min(was.at, c.at)
    for (const [p, n] of mine) { const there = was.where.find((w) => w[0] === p); if (there) there[1] += n; else was.where.push([p, n]) }
  }
  for (const a of out.values()) a.adds = Math.max(...a.where.map((w) => w[1]))
  return [...out.values()].sort((a, b) => b.adds - a.adds || b.where.length - a.where.length)
}

/** The project whose start grew most by all of it. */
export function hardest(list: readonly Arrival[]): { id: string; adds: number; of: number } {
  const sums = new Map<string, number>()
  for (const a of list) for (const [p, n] of a.where) sums.set(p, (sums.get(p) ?? 0) + n)
  const [id, adds] = [...sums].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  return { id, adds, of: sums.size }
}

/** What it all comes to, in words. The bar, the page and the bell speak of the same lines. */
export function told(list: readonly Arrival[]): string {
  const grew = list.filter((a) => a.grew).length
  const came = list.length - grew
  if (came === 0) return `${plural(grew, 'thing')} grew`
  return `${plural(came, 'new thing')} ${came === 1 ? 'loads' : 'load'}${grew ? ` and ${grew} grew` : ''}`
}

/** What came at one moment belongs together, for it tells what happened. The heaviest moment is the first. */
export function moments(list: readonly Arrival[]): { said: string; list: Arrival[] }[] {
  const out = new Map<string, Arrival[]>()
  for (const a of list) out.set(moment(a.at), [...(out.get(moment(a.at)) ?? []), a])
  const sum = (l: readonly Arrival[]) => l.reduce((n, a) => n + a.adds, 0)
  return [...out].map(([said, l]) => ({ said, list: l })).sort((a, b) => sum(b.list) - sum(a.list))
}

/** As many get a branch of their own. The rest is a list below. */
const STRUCK = 7
/** How thick all branches are together. */
const FULL = 58

const capital = (s: string) => s && s[0]!.toUpperCase() + s.slice(1)
function Row({ a, props, busy, timed }: { a: Arrival; props: ScreenProps; busy: boolean; /** Its moment is not said above it. */ timed: boolean }) {
  const { names, open, select, project } = props
  const ids = a.where.map((w) => w[0])
  const info = useMemo(() => known(props.projects), [props.projects])
  const first = a.parts[0]!
  const { why, act } = turnOf(first, true, false, { ...props, ids, info, plain: true })
  const place = ids.length === 1 ? names.get(ids[0]!)! : plural(ids.length, 'project')
  return (
    <li className={`arrival ${kindOf(a.kind).family}`}>
      <span className="mark"><Icon name={iconOf(a.kind)} size={20} /></span>
      <button type="button" className="arrival-name" onClick={() => { if (!ids.includes(project.id)) select(ids[0]!); open(a.target) }}>
        <b><Name>{a.name}</Name></b>
        <small>{a.kind === 'plugin' ? `plugin, ${plural(a.parts.length, 'part')}` : NOUN[a.kind]}, {a.grew ? 'grew' : 'new'} in {place}{timed && `, ${moment(a.at)}`}{a.grew && a.parts.length === 1 && `, was ${k(first.was!)}, now ${k(first.was! + a.adds)}`}</small>
      </button>
      <span className="arrival-size">{a.adds > 0 ? <b>+{k(a.adds)}</b> : <small>no size</small>}</span>
      <span className="arrival-act">{a.grew ? <Button disabled={busy} onClick={() => { if (!ids.includes(project.id)) select(ids[0]!); open(a.target) }}>Open</Button> : act ?? <small>{capital(why)}</small>}</span>
    </li>
  )
}

/** Where a way is at this height. */
const across = (way: readonly [number, number][], y: number) => { const i = Math.max(1, way.findIndex((p) => p[1] >= y)); const [a, b] = [way[i - 1]!, way[i]!]; return a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1] || 1) }
/** From the middle of a sign up to the middle of the line that says when. */
const ABOVE = 58
function Strikes({ list: all, props, busy }: { list: readonly Arrival[]; props: ScreenProps; busy: boolean }) {
  const groups = useMemo(() => moments(all), [all])
  // With a moment for nearly every line, each line says its own.
  const grouped = groups.length <= 4
  const list = useMemo(() => (grouped ? groups.flatMap((g) => g.list) : all), [groups, grouped, all])
  const [root, marks] = useMarks<HTMLUListElement>(list)
  const sum = Math.max(1, list.reduce((n, a) => n + a.adds, 0))
  const width = (a: Arrival) => Math.max(2.4, (a.adds / sum) * FULL)
  const ways = marks.at.length === list.length ? arrive(marks.at.map((m, i) => ({ ...m, width: width(list[i]!) }))).ways : []
  return (
    <ul className="arrivals" ref={root}>
      {ways.length > 0 && <li className="arrivals-bolt" aria-hidden="true" style={{ width: SIDE, height: marks.h }}><Flow w={SIDE} h={marks.h} strands={list.map((a, i) => ({ way: ways[i]!, width: width(a), tip: 0.7, tone: 'lit' as const, loads: [{ tokens: Math.max(1, a.adds), text: `${a.name} ${a.adds}  ` }] }))} /></li>}
      {grouped ? groups.map((g) => {
        const i = list.indexOf(g.list[0]!)
        const x = ways[i] ? across(ways[i]!, marks.at[i]!.y - ABOVE) : null
        return (
          <Fragment key={g.said}>
            <li className="arrivals-at">{x !== null && <i aria-hidden="true" style={{ '--x': `${x}px` } as CSSProperties} />}<b>{capital(g.said)}</b></li>
            {g.list.map((a) => <Row key={a.id} a={a} props={props} busy={busy} timed={false} />)}
          </Fragment>
        )
      }) : list.map((a) => <Row key={a.id} a={a} props={props} busy={busy} timed />)}
    </ul>
  )
}
export const SIDE = 330

interface Props extends ScreenProps { fresh: Load<Fresh>; list: readonly Arrival[]; busy: boolean; /** Reads the list again after it was confirmed. */ again: () => void; toTimeline: () => void }
export function NewsPage(props: Props) {
  const { fresh, list, names, busy, again, toTimeline, projects, version } = props
  const data = fresh.data
  /** What was confirmed on this visit, so it can be shown again. */
  const [before, setBefore] = useState<number | null>(null)
  const past = useTimeline(version).data
  const newest = useMemo(() => (past?.projects ?? []).filter((l) => names.has(l.id) && l.sessions.length > 0).map((l) => ({ id: l.id, at: l.sessions.at(-1)![0] })).sort((a, b) => b.at - a.at)[0], [past, names])
  if (!data) return <main className="news calm-news"><BigBolt calm={!fresh.busy} /><h1>Looking for what is new</h1><Reading what="Comparing your newest sessions with those before." load={fresh} /></main>
  const mark = (at: number, keep: number | null) => { void seenUpTo(at).then(() => { setBefore(keep); again() }) }
  if (list.length === 0) {
    return (
      <main className="news calm-news">
        <BigBolt calm />
        <h1>Nothing new loads since you last looked</h1>
        <p className="lead">{data.first ? 'Looked at the last 7 days.' : `That was ${moment(data.since)}.`} {newest && `The newest session began ${moment(newest.at)} in ${names.get(newest.id)}.`} Wavethunder keeps watching while it is open, and shows a number here when something starts loading or grows.</p>
        <div className="news-acts">
          <Button icon="timeline" onClick={toTimeline}>What changed before</Button>
          {before !== null && <Button variant="bare" icon="undo" onClick={() => mark(before, null)}>Show them again</Button>}
        </div>
      </main>
    )
  }
  const top = hardest(list)
  const fewer = list.length > STRUCK + 1 ? list.slice(0, STRUCK) : list
  const rest = list.slice(fewer.length)
  return (
    <main className="news scroll">
      <header className="arrivals-head">
        <h1>{told(list)} {data.first ? 'since a week ago' : `since ${moment(data.since)}`}</h1>
        <p className="lead">{top.adds > 0 ? <>They add up to <b className="came">{k(top.adds)} tokens</b> at every start of {names.get(top.id)}{top.of > 1 ? `, the most of the ${projects.filter((p) => list.some((a) => a.where.some((w) => w[0] === p.id))).length} projects they reached` : ''}.</> : 'Their size is not in the logs.'} Switch off what you do not want. Nothing changes until you press Apply.</p>
        <div className="news-acts">
          <Button variant="primary" icon="check" disabled={busy} onClick={() => mark(data.at, data.since)}>I have seen it</Button>
          <Button icon="timeline" onClick={toTimeline}>Day by day</Button>
        </div>
      </header>
      <Strikes list={fewer} props={props} busy={busy} />
      {rest.length > 0 && (
        <section className="news-rest">
          <h2>And {rest.length} that weigh less</h2>
          <Diff most={12} label="More that is new" rows={rest.map((a) => ({ kind: 'new' as const, size: a.adds > 0 && k(a.adds), side: a.grew ? <Button onClick={() => props.open(a.target)}>Open</Button> : <Turn a={a} props={props} />, text: <><span className={`kind-mark ${kindOf(a.kind).family}`}><Icon name={iconOf(a.kind)} size={15} /></span><button type="button" onClick={() => props.open(a.target)}>{a.name}</button><small>{a.grew ? 'grew' : 'new'} in {a.where.length === 1 ? names.get(a.where[0]![0]) : plural(a.where.length, 'project')}, {moment(a.at)}</small></> }))} />
        </section>
      )}
    </main>
  )
}
function Turn({ a, props }: { a: Arrival; props: ScreenProps }) {
  const info = useMemo(() => known(props.projects), [props.projects])
  const { why, act } = turnOf(a.parts[0]!, true, false, { ...props, ids: a.where.map((w) => w[0]), info, plain: true })
  return act ?? <small>{capital(why)}</small>
}

/** The same in one line, below any other page. It stays until it was seen there, or is put off until more comes. */
export function NewsBar({ list, show, later }: { list: readonly Arrival[]; show: () => void; later: () => void }) {
  const top = hardest(list)
  const named = list.slice(0, 2).map((a) => a.name).join(', ')
  return (
    <div className="waiting fresh" role="status">
      <p><b>{told(list)} since you last looked</b><span>{named}{list.length > 2 ? ` and ${list.length - 2} more` : ''}{top.adds > 0 ? `, up to ${k(top.adds)} tokens at every start` : ''}.</span></p>
      <Button onClick={show}>Show</Button>
      <Button variant="bare" icon="close" label="Not now" onClick={later} />
    </div>
  )
}
