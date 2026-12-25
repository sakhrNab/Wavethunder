/** One line from now into the past. It is as thick as the start was large, so growth is seen before it is read.
 *  Every stop on it is a day on which something changed, with the red and green lines open and a way back for each. */
import { type ReactNode, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { DayView } from './Day'
import { type Known, NowSwitch, ThingDiff, TurnAll, VersionDiff, draftRows, known, loadedBefore, parted, useGround } from './Changes'
import { useTimeline } from './api'
import { switchesOf } from './kinds'
import { type Family, GLOBAL, type Lane, type Seen, USE, type Version, counts, flipOne, forgetOne, k, loads, plural, refId, refName, rootOf, sayState, stateOf, totals } from './model'
import { type Day, type Moment, type Stop, dayOf, daysOf, familyOfKind, momentsOf, stopsOf, stretches } from './story'
import { Button, Icon, Name, Picker, Segmented, Switch } from './ui/controls'
import { Diff } from './ui/diff'
import { Reading } from './ui/reading'
import './timeline.css'

const DAY = 86_400
const now = Date.now() / 1000
const today = dayOf(now)
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
const day = (t: number) => new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })
const dayName = (t: number) => (t === today ? 'Today' : t === dayOf(today - DAY / 2) ? 'Yesterday' : new Date(t * 1000).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' }))

const FAMILIES: [Family, string][] = [['tools', 'Connectors'], ['skills', 'Skills and subagents'], ['rules', 'Instructions and memory'], ['hooks', 'Hooks']]

function versionTitle(v: Version, all: readonly Version[]): string {
  const { root, turns } = rootOf(v, all)
  if (root !== v) return `${turns % 2 ? 'You undid' : 'You put back'}: ${versionTitle(root, all)}`
  if (v.undoes !== null) return `You took back version ${v.undoes}`
  if (v.outside) return 'Changed outside Wavethunder'
  const files = v.changes.flatMap((c) => c.files)
  const first = v.changes.flatMap((c) => c.items.map((i) => ({ i, c })))[0]
  const count = v.changes.reduce((n, c) => n + c.items.length, 0) + files.length
  const more = count > 1 ? `, and ${count - 1} more` : ''
  if (first) return `${refName(first.i)}: ${sayState(first.i, first.i.after)} in ${first.c.name}${more}`
  return `${files[0]?.path.split('/').slice(-2).join('/') ?? 'Text'} edited${more}`
}

/** How bright the line is at each stop: now it glows, the past cools down. */
const COOL = ['#fff6c4', '#c3dadd', '#8fb2bc', '#6b919e', '#527583', '#40616e']
const glow = (i: number) => COOL[Math.min(i, COOL.length - 1)]!
const WIDEST = 40

interface StopProps { name: string; /** Opens this day. */ go?: (() => void) | undefined; i: number; size: number | null; before: number | null; top: number; node?: 'mine' | 'here' | 'first' | undefined; children: ReactNode }
/** One stop: the date and its size, the line with its step, and what changed. */
function StopRow({ name, go, i, size, before, top, node, children }: StopProps) {
  const wide = (n: number | null) => (n === null ? 0 : Math.max(4, (n / top) * WIDEST))
  // Before the first day known there is only a thread: nothing is known, but the line goes on.
  const [a, b] = [wide(size ?? before), before === null ? 3 : wide(before)]
  const grew = size !== null && before !== null ? size - before : 0
  return (
    <li className={`stop${before === null ? ' oldest' : ''}`} style={{ '--glow': glow(i), '--cool': glow(i + 1) } as React.CSSProperties}>
      <div className="stop-when">
        {go ? <button type="button" title="Go back to this day" onClick={go}>{name}</button> : <b>{name}</b>}
        {size !== null && <strong>{k(size)}</strong>}
        {Math.abs(grew) >= 100 && <em>{grew > 0 ? '+' : '−'} {k(Math.abs(grew))}</em>}
      </div>
      <div className={`stop-line${i === 0 ? ' top' : ''}`} aria-hidden="true">
        <i className="band now" style={{ width: a }} />
        <i className="taper" style={{ clipPath: `polygon(calc(50% - ${a / 2}px) 0, calc(50% + ${a / 2}px) 0, calc(50% + ${b / 2}px) 100%, calc(50% - ${b / 2}px) 100%)` }} />
        <i className="band was" style={{ width: b }} />
        <i className={`node ${node ?? ''}`} />
      </div>
      <div className="stop-what">{children}</div>
    </li>
  )
}

/** What changed at one place, with the way back for all of it. A version can be folded. */
function Block({ title, note, acts, open, toggle, dim, children }: { title: ReactNode; note?: string; acts?: ReactNode; open?: boolean; toggle?: () => void; dim?: boolean; children: ReactNode }) {
  const words = <><b>{title}</b>{note && <small>{note}</small>}</>
  return (
    <section className={`block${dim ? ' dim' : ''}`}>
      <header>
        {toggle ? <button type="button" aria-expanded={open} onClick={toggle}><Icon name="chevron" size={15} /><span>{words}</span></button> : <span>{words}</span>}
        {acts}
      </header>
      {open !== false && children}
    </section>
  )
}

const FEW = 6
interface Came { came: number[]; gone: number[] }

type View = 'story' | 'day' | 'lanes'
interface Props extends ScreenProps { busy: boolean; way: (v: Version) => { label: string; go: () => void }; goTo: (v: number) => void }
export function TimelinePage(props: Props) {
  const { project, projects, names, drafts, setDrafts, select, open, versions, here, version, busy, way, goTo, everywhere } = props
  const ground = useGround()
  const load = useTimeline(version)
  const { data } = load
  const [view, setView] = useState<View>('story')
  const [whose, setWhose] = useState<'every' | 'one'>('one')
  const [family, setFamily] = useState<Family | 'all'>('all')
  const [chosen, setChosen] = useState('')
  const [back, setBack] = useState(30)
  /** The day a person stands on in the view of one day. */
  const [stood, setStood] = useState<{ of: string; day: number } | null>(null)
  /** Opened or closed by hand. The newest versions are open by themselves. */
  const [shown, setShown] = useState<Record<string, boolean>>({})
  const from = dayOf(today - (back - 1.5) * DAY)
  const name = names.get(project.id)!

  const things = useMemo(() => data?.things ?? [], [data])
  const lanes = useMemo(() => (data?.projects ?? []).filter((l) => names.has(l.id)).map((l) => ({ id: l.id, days: daysOf(l) })), [data, names])
  /** In how many projects a thing was seen. */
  const count = useMemo(() => {
    const n = new Map<number, number>()
    for (const l of lanes) for (const t of new Set(l.days.flatMap((d) => [...d.on]))) n.set(t, (n.get(t) ?? 0) + 1)
    return n
  }, [lanes])
  const info: Known = useMemo(() => known(projects), [projects])
  const { label, sizes } = info
  const isGlobal = useMemo(() => (t: number) => { const s = info.scopes.get(things[t]!.item); return s ? s !== 'project' : (count.get(t) ?? 0) > 1 }, [info, things, count])
  const moments = useMemo(() => momentsOf(lanes, things, isGlobal), [lanes, things, isGlobal])
  /** The same change in several projects at once, so most likely made globally. */
  const wide = useMemo(() => new Map(moments.filter((m) => m.wide).flatMap((m) => m.things.map((t) => [`${t}:${m.on}`, m] as [string, Moment]))), [moments])

  const look = (t: Seen, id: string) => { if (id !== project.id) select(id); open(info.target(t)) }
  const inFamily = (t: number) => family === 'all' || familyOfKind(things[t]!.kind) === family
  const word = FAMILIES.find(([f]) => f === family)?.[1].toLowerCase()

  // ---- what changed
  const lane: Lane = data?.projects.find((l) => l.id === project.id) ?? { id: project.id, sessions: [] }
  const ofProject = (v: Version) => v.changes.some((c) => c.setup === project.id || c.setup === GLOBAL)
  const mine = versions.filter((v) => (whose === 'every' || ofProject(v)) && v.at >= from)
  const ownDays = new Set(mine.map((v) => dayOf(v.at)))
  const every = stopsOf(lane, ownDays).filter((s) => s.day >= from)
  const stops = every.map((s): Stop => ({ ...s, came: s.came.filter(inFamily), gone: s.gone.filter(inFamily) })).filter((s) => family === 'all' || s.first || s.came.length + s.gone.length > 0 || ownDays.has(s.day))
  const inTime = moments.filter((m) => m.at >= from && (family === 'all' || m.family === family))

  /** What the newest day of each project loaded. */
  const lately = useMemo(() => new Map(lanes.map((l) => [l.id, l.days.at(-1)?.on ?? new Set<number>()])), [lanes])
  const later = (ids: string[]) => (i: number) => ids.some((id) => lately.get(id)?.has(i))
  const split = (c: Came, ids: string[]) => parted(c.gone, things, later(ids), { ...props, ids, info })
  const saysOf = (c: Came, ids: string[]) => {
    const { gone, quiet } = split(c, ids)
    return [c.came.length && `${c.came.length} new`, gone.length && `${gone.length} gone`].filter(Boolean).join(', ') || `${quiet.length} did not load`
  }
  const lines = (c: Came, ids: string[], most = FEW, still = false) => (
    <ThingDiff {...props} still={still} ids={ids} info={info} gone={c.gone} came={c.came} things={things} later={later(ids)} most={most} label={saysOf(c, ids)} open={(t) => look(t, ids.includes(project.id) ? project.id : ids[0]!)}
      tag={(i, came) => { const m = whose === 'one' ? wide.get(`${i}:${came}`) : undefined; const day = (c as Partial<Stop>).day; return [m && `global, in ${plural(m.projects.length, 'project')}`, came && !still && whose === 'one' && day !== undefined && loadedBefore(lane, i, day) && 'back again'].filter(Boolean).join(', ') }} />
  )
  const all = (c: Came, ids: string[]) => <TurnAll came={c.came.map((i) => things[i]!)} gone={split(c, ids).gone.map((i) => things[i]!)} ids={ids} info={info} {...props} />
  /** An edit that was taken back and put back on the same day is told once, by its last step. */
  const retold = new Set(mine.flatMap((v) => { const { root } = rootOf(v, versions); return root !== v && counts(v, versions) && dayOf(root.at) === dayOf(v.at) ? [root.id] : [] }))
  const inUse = (v: Version) => counts(v, versions) && !retold.has(v.id)
  const newest = new Set(mine.filter(inUse).slice(0, 2).map((v) => v.id))
  const versionBlock = (v: Version) => {
    const id = `v${v.id}`
    const [on, w, isOpen] = [counts(v, versions), way(v), shown[id] ?? newest.has(v.id)]
    return (
      <Block key={id} dim={!on} open={isOpen} toggle={() => setShown({ ...shown, [id]: !isOpen })} title={versionTitle(v, versions)}
        note={`Version ${v.number}, ${clock(v.at)}${v.id === here ? ', you are here' : ''}${!on ? ', not in use' : retold.has(v.id) ? ', put back later that day' : ''}`}
        acts={<>
          {v.id !== here && w.label !== USE && isOpen && <Button variant="bare" disabled={busy} onClick={() => goTo(v.id)}>Go back to here</Button>}
          <Button icon={w.label.startsWith('Redo') ? 'redo' : 'undo'} disabled={busy} onClick={w.go}>{w.label}</Button>
        </>}>
        <VersionDiff v={v} />
      </Block>
    )
  }
  /** Versions a later step left behind are kept, but folded away: they say nothing about how things are. */
  const versionsOf = (d: number, list: Version[]) => {
    const left = list.filter((v) => !inUse(v))
    const id = `old${d}`
    return (
      <>
        {list.filter(inUse).map(versionBlock)}
        {left.length > 0 && <Button variant="bare" icon="chevron" expanded={!!shown[id]} onClick={() => setShown({ ...shown, [id]: !shown[id] })}>{plural(left.length, 'earlier step')}</Button>}
        {shown[id] && left.map(versionBlock)}
      </>
    )
  }
  const firstOwn = versions.at(-1)
  const before = (d: number) => firstOwn && dayOf(firstOwn.at) === d && (
    <Block key="before" title="Before Wavethunder" note={here === 0 ? 'You are here. Everything is as it was before your first change.' : 'Your setup before your first change.'} acts={here !== 0 && <Button icon="undo" disabled={busy} onClick={() => goTo(0)}>Undo everything</Button>}>{null}</Block>
  )
  const nodeOf = (d: number) => { const own = mine.filter((v) => dayOf(v.at) === d); return own.some((v) => v.id === here) ? 'here' as const : own.length ? 'mine' as const : undefined }
  const waits = Object.entries(drafts).filter(([id, d]) => Object.keys(d).length > 0 && (whose === 'every' || id === project.id || id === GLOBAL))
  const next = totals(project, drafts).after
  const lastSize = every.find((s) => s.size !== null)?.size ?? null
  const top = Math.max(1, next, ...every.flatMap((s) => [s.size ?? 0, s.before ?? 0]))
  const waiting = waits.length > 0 && (
    <StopRow key="next" name="Next start" i={0} size={whose === 'one' ? next : null} before={whose === 'one' ? lastSize : null} top={top} node="mine">
      {waits.map(([id, d]) => (
        <Block key={id} title={<span className="yours">Waiting for Apply</span>} note={id === GLOBAL ? 'Global setup' : names.get(id) ?? ''} acts={<Button disabled={busy} onClick={() => setDrafts({ ...drafts, [id]: {} })}>Forget</Button>}>
          <Diff most={12} label="Waiting for Apply" rows={draftRows(id, d, ground, (ref) => setDrafts(forgetOne(drafts, id, ref)))} />
        </Block>
      ))}
    </StopRow>
  )
  const shift = waiting ? 1 : 0

  const oneLine = stops.flatMap((s, n) => {
    const i = n + shift
    const own = mine.filter((v) => dayOf(v.at) === s.day)
    const kept = s.first ? { came: s.came, gone: [] } : s
    return [
      <StopRow key={s.day} name={dayName(s.day)} go={s.size === null ? undefined : () => { setStood({ of: project.id, day: s.day }); setView('day') }} i={i} size={s.size} before={s.before} top={top} node={nodeOf(s.day) ?? (s.first ? 'first' : undefined)}>
        {versionsOf(s.day, own)}
        {before(s.day)}
        {s.first && kept.came.length > 0 && <Block title={`First session known here, ${family === 'all' ? plural(kept.came.length, 'thing') : `${kept.came.length} ${word}`} loaded`} note="The switches show how they are set now">{lines(kept, [project.id], FEW, true)}</Block>}
        {!s.first && s.came.length + s.gone.length > 0 && <Block title={saysOf(s, [project.id])} acts={all(s, [project.id])}>{lines(s, [project.id])}</Block>}
        {!s.first && own.length + s.came.length + s.gone.length === 0 && (
          <p className="stop-note">{Math.abs((s.size ?? 0) - (s.before ?? 0)) >= 1000 ? 'The same things loaded. The difference is what the log does not name, such as your first message.' : 'The same things loaded.'}</p>
        )}
      </StopRow>,
      s.quiet > 0 && family === 'all' && (
        <li key={`q${s.day}`} className="stop calm" style={{ '--cool': glow(i + 1) } as React.CSSProperties}>
          <span /><div className="stop-line" aria-hidden="true"><i className="band was" style={{ width: Math.max(4, ((s.before ?? 0) / top) * WIDEST) }} /></div>
          <p className="stop-note">{plural(s.quiet, 'session')}, nothing changed</p>
        </li>
      ),
    ]
  })

  /** Every project: the places that changed on each day, the global ones first. */
  const byDay = new Map<number, Map<string, Came & { ids: string[]; wide: boolean }>>()
  for (const m of inTime) {
    const d = dayOf(m.at)
    const places = byDay.get(d) ?? new Map<string, Came & { ids: string[]; wide: boolean }>()
    const key = m.wide ? `global ${m.projects.join()}` : m.projects[0]!
    const c = places.get(key) ?? { came: [], gone: [], ids: m.projects, wide: m.wide }
    if (m.on) c.came.push(...m.things); else c.gone.push(...m.things)
    places.set(key, c)
    byDay.set(d, places)
  }
  const listed = (ids: string[]) => { const n = ids.map((p) => names.get(p)!); return n.length > 4 ? `${n.slice(0, 3).join(', ')} and ${n.length - 3} more` : n.join(', ') }
  const everyLine = [...new Set([...byDay.keys(), ...ownDays])].sort((a, b) => b - a).map((d, n) => {
    const places = [...(byDay.get(d)?.values() ?? [])].sort((a, b) => Number(b.wide) - Number(a.wide) || b.came.length + b.gone.length - a.came.length - a.gone.length)
    const more = shown[`d${d}`] ? 0 : Math.max(0, places.length - 4)
    return (
      <StopRow key={d} name={dayName(d)} i={n + shift} size={null} before={null} top={1} node={nodeOf(d)}>
        {versionsOf(d, mine.filter((v) => dayOf(v.at) === d))}
        {before(d)}
        {places.slice(0, more ? 4 : undefined).map((c) => <Block key={`${c.wide}${c.ids.join()}`} title={c.wide ? 'Global' : listed(c.ids)} note={`${saysOf(c, c.ids)}${c.wide ? ` in ${listed(c.ids)}` : ''}`} acts={all(c, c.ids)}>{lines(c, c.ids, 4)}</Block>)}
        {more > 0 && <Button variant="bare" icon="chevron" onClick={() => setShown({ ...shown, [`d${d}`]: true })}>{plural(more, 'more place', 'more places')}</Button>}
      </StopRow>
    )
  })
  const older = whose === 'one' ? lane.sessions.some((s) => s[0] < from) : moments.some((m) => m.at < from)

  // ---- when it was on: a line for each thing of this project, or for each project with one thing
  const own = lanes.find((l) => l.id === project.id)
  const order = things.map((_, i) => i).filter((i) => count.has(i)).sort((a, b) => Number(familyOfKind(things[b]!.kind) === 'tools') - Number(familyOfKind(things[a]!.kind) === 'tools') || count.get(b)! - count.get(a)!)
  const item = order.find((i) => things[i]!.item === chosen)
  const thing = item === undefined ? undefined : things[item]
  const mySwitch = thing && info.switches.get(thing.item)
  const g = everywhere && mySwitch ? switchesOf(everywhere).find((x) => refId(x) === refId(mySwitch) && x.choices.length > 0) : undefined
  const at = (t: number) => Math.min(100, Math.max(0, ((t - from) / (now - from)) * 100))
  const step = back <= 30 ? 5 : back <= 90 ? 15 : 30
  const ticks = Array.from({ length: Math.ceil(back / step) }, (_, i) => dayOf(today - i * step * DAY + DAY / 2)).filter((t) => t >= from)
  const Line = ({ list, t }: { list: Day[]; t: number }) => {
    const parts = stretches(list, t).filter((s) => s.to >= from)
    const color = familyOfKind(things[t]!.kind)
    return (
      <span className={`line ${color}`}>
        {ticks.map((x) => <i key={x} className="tick" style={{ left: `${at(x)}%` }} />)}
        {parts.map((s) => <i key={s.from} className={s.on ? 'stretch on' : 'stretch'} style={{ left: `${at(s.from)}%`, width: `${at(s.to) - at(s.from)}%` }} />)}
        {parts.map((s) => s.from >= from && s.from !== list[0]!.first && <i key={`d${s.from}`} className={`turn ${s.on ? 'new' : 'gone'}`} style={{ left: `${at(s.from)}%` }} title={`${day(s.from)}: ${s.on ? 'came on' : 'went off'}`}>{s.on ? '+' : '−'}</i>)}
      </span>
    )
  }
  const has = item === undefined ? [] : lanes.filter((l) => l.days.some((d) => d.last >= from && d.on.has(item)))
  const turned = (i: number) => (own ? stretches(own.days, i).filter((s) => s.to >= from).length : 0)
  const inOwn = own ? order.filter((i) => inFamily(i) && own.days.some((d) => d.last >= from && d.on.has(i))).sort((a, b) => turned(b) - turned(a)) : []

  // ---- the headline answers the question of the view
  // It speaks of the stop on top of the line, so both say the same number.
  const sized = every.filter((s) => s.size !== null)
  const [last, first] = [sized[0], sized.at(-1)]
  const weigh = (list: number[]) => list.reduce((n, t) => n + (sizes.get(things[t]!.item) ?? 0), 0)
  const jump = last && last.before !== null ? last.size! - last.before : 0
  const named = last && !last.first ? weigh(last.came) - weigh(last.gone) : 0
  const grew = first && last ? last.size! - first.size! : 0
  const on = (d: number) => (d === today ? 'today' : dayName(d) === 'Yesterday' ? 'yesterday' : `on ${day(d)}`)
  const bigger = (n: number) => `${k(Math.abs(n))} ${n > 0 ? 'larger' : 'smaller'}`
  const rest = 'what the log does not name, such as your first message'
  const headline = !data ? 'What changed, and when' : view === 'lanes' ? (thing ? `${label(thing)} loaded in ${plural(has.length, 'project')}` : `${plural(inOwn.length, 'thing')} loaded in ${name}`)
    : whose === 'every' ? `${plural(inTime.length, 'change')} in ${plural(new Set(inTime.flatMap((m) => m.projects)).size, 'project')}`
    : !last || !first ? `No session of ${name} in these ${back} days`
    : last.first ? `${lane.sessions.length === 1 ? 'One session' : 'One day'} so far, it started at ${k(last.size!)}`
    : Math.abs(jump) >= 1000 ? `The start ${on(last.day)} is ${bigger(jump)} than ${on(last.since!)}`
    : Math.abs(grew) >= 500 ? `The start is ${bigger(grew)} than ${on(first.day)}` : `The start is as large as ${on(first.day)}`
  const lead = view === 'lanes' ? 'A thick line: it loaded. A thin one: it did not. Plus and minus mark the day it changed.'
    : whose === 'every' ? `Seen in the session logs of the last ${back} days. The same change in several projects at once counts as one, made globally.`
    : last?.first ? 'Nothing to compare it with yet. The next session here shows in red and green what changed.'
    : !last || Math.abs(jump) < 1000 ? 'The line is as thick as the start was large. Minus went, plus is new.'
    : Math.abs(named) < Math.abs(jump) * 0.1 ? `It comes from ${rest}. The things that came and went make almost no difference.`
    : Math.sign(named) !== Math.sign(jump) || Math.abs(named) > Math.abs(jump) * 1.1 ? `The things that came and went would make it ${bigger(named)}. The rest is ${rest}.`
    : Math.abs(Math.abs(named) - Math.abs(jump)) < Math.abs(jump) * 0.1 ? 'The plus and minus lines below explain all of it.'
    : `${k(Math.min(Math.abs(named), Math.abs(jump)))} of it are things that came and went.${Math.abs(jump) - Math.abs(named) > 500 ? ` The rest is ${rest}.` : ''}`

  const river = whose === 'one' ? oneLine : everyLine
  const views = <Segmented label="Look at" value={view} options={[{ value: 'story', label: 'What changed' }, { value: 'day', label: 'One day' }, { value: 'lanes', label: 'When it was on' }]} onChange={setView} />
  if (data && view === 'day') {
    const rich = lanes.filter((l) => l.id !== project.id && l.days.length > 1).map((l) => ({ id: l.id, days: l.days.length })).sort((a, b) => b.days - a.days).slice(0, 5)
    return <main className="timeline"><DayView key={project.id} {...props} views={views} things={things} info={info} day={stood?.of === project.id ? stood.day : null} setDay={(d) => setStood({ of: project.id, day: d })} look={look} rich={rich} /></main>
  }
  return (
    <main className="timeline">
      <header>
        <h1>{headline}</h1>
        {data ? <p className="lead">{lead}</p> : <Reading what="Reading what your sessions loaded." load={load} />}
        {data && <div className="time-tools">
          {views}
          <span className="push" />
          {view === 'story' ? <Segmented label="Whose" value={whose} options={[{ value: 'one', label: 'This project' }, { value: 'every', label: 'Every project' }]} onChange={setWhose} />
            : <Picker label="Item" value={thing?.item ?? ''} onChange={setChosen} options={[{ value: '', label: `Everything in ${name}` }, ...order.map((i) => ({ value: things[i]!.item, label: label(things[i]!), note: things[i]!.kind === 'mcp' ? 'MCP server' : things[i]!.kind === 'agent' ? 'subagent' : things[i]!.kind, value2: plural(count.get(i)!, 'project') }))]} />}
          {!(view === 'lanes' && thing) && <Picker label="Kind" value={family} onChange={(v) => setFamily(v as Family | 'all')} options={[{ value: 'all', label: 'All kinds' }, ...FAMILIES.map(([value, l]) => ({ value, label: l }))]} />}
        </div>}
      </header>
      {!data ? null : view === 'story' ? (
        <div className={`river scroll${whose === 'every' ? ' thin' : ''}`}>
          <ol>
            {waiting}
            {river}
            {river.length === 0 && <li className="none">{family === 'all' ? `Nothing changed in these ${back} days.` : `No ${word} changed ${whose === 'one' ? 'here ' : ''}in these ${back} days.`}</li>}
          </ol>
          <footer>
            {older && <Button icon="chevron" onClick={() => setBack(back === 30 ? 90 : 3650)}>Show older</Button>}
            {!older && whose === 'one' && every.length > 0 && <p className="stop-note">The logs of this project begin here.</p>}
          </footer>
        </div>
      ) : (
        <div className="lane-list scroll">
          <div className="lane head"><span>{thing ? 'Project' : 'Thing'}</span><span className="axis">{ticks.map((x) => <i key={x} style={{ left: `${at(x)}%` }}>{x === today ? 'Today' : day(x)}</i>)}</span><span>Now</span></div>
          {thing && g && (
            <div className="lane global"><b>Global</b><span className="line" />
              <span className="now-cell"><Switch bare on={loads(stateOf(g, GLOBAL, drafts))} label={`${label(thing)}, global`} onChange={(v) => setDrafts(flipOne(drafts, GLOBAL, g, v))} />{drafts[GLOBAL]?.[refId(g)] && <small className="yours">Waiting</small>}</span>
            </div>
          )}
          {thing && item !== undefined && has.map((l) => <div className="lane" key={l.id}><button type="button" onClick={() => look(thing, l.id)}><Name>{names.get(l.id)!}</Name></button><Line list={l.days} t={item} /><span className="now-cell"><NowSwitch said t={thing} id={l.id} info={info} {...props} /></span></div>)}
          {!thing && own && inOwn.map((i) => <div className="lane" key={i}><button type="button" onClick={() => look(things[i]!, own.id)}><Name>{label(things[i]!)}</Name></button><Line list={own.days} t={i} /><span className="now-cell"><NowSwitch said t={things[i]!} id={own.id} info={info} {...props} /></span></div>)}
          {(thing ? has : inOwn).length === 0 && <p className="none">{family === 'all' ? `Nothing loaded in these ${back} days.` : `No ${word} loaded in ${name} in these ${back} days.`}</p>}
          {back === 30 && <footer><Button icon="chevron" onClick={() => setBack(90)}>Show 90 days</Button></footer>}
        </div>
      )}
    </main>
  )
}
