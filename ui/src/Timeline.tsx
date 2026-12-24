/** One line down through the days. Dots on it are changes: yours, with a way back, and those Claude Code's
 *  own logs show. Global changes stand left of the line, changes in one project right of it. */
import { type ReactNode, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { compare, useSetup, useTimeline } from './api'
import { type Family, type Seen, STATE_LABEL, type Switch as Sw, type Version, GLOBAL, flipOne, inProject, k, lines, loads, ownState, plural, readable, refId, refName, stateOf } from './model'
import { type Day, type Moment, dayAt, dayOf, daysOf, familyOfKind, momentsOf, stretches } from './story'
import { Button, Icon, Picker, Segmented, Switch } from './ui/controls'
import './timeline.css'

const DAY = 86_400
const now = Date.now() / 1000
const today = dayOf(now)
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })
const day = (t: number) => new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })
const dayName = (t: number) => (t === today ? 'Today' : t === dayOf(today - DAY / 2) ? 'Yesterday' : new Date(t * 1000).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' }))

const FAMILIES: [Family, string][] = [['tools', 'Connectors'], ['skills', 'Skills and subagents'], ['rules', 'Instructions and memory'], ['hooks', 'Hooks']]
const NOUN: Record<Family, string> = { tools: 'connector', skills: 'skill', rules: 'file', hooks: 'hook', core: 'item' }

function Texts({ change }: { change: number }) {
  const [got, setGot] = useState<{ path: string; before: string; after: string }[] | null>(null)
  const [error, setError] = useState('')
  if (error) return <p>{error}</p>
  if (!got) return <Button onClick={() => { compare(change).then(setGot).catch((e: Error) => setError(e.message)) }}>Show what changed in the text</Button>
  return got.map((f) => (
    <div key={f.path} className="diff">
      {lines(f.before, f.after).map((l, i) => <p key={i} className={l.kind}>{l.kind === 'gone' ? '− ' : l.kind === 'new' ? '+ ' : ''}{l.text || ' '}</p>)}
    </div>
  ))
}

function versionTitle(v: Version): string {
  if (v.undoes !== null) return `Version ${v.undoes} taken back`
  if (v.outside) return 'Changed outside Wavethunder'
  const files = v.changes.flatMap((c) => c.files)
  const first = v.changes.flatMap((c) => c.items.map((i) => ({ i, c })))[0]
  const count = v.changes.reduce((n, c) => n + c.items.length, 0) + files.length
  const more = count > 1 ? `, and ${count - 1} more` : ''
  if (first) return `${refName(first.i)}: ${STATE_LABEL[first.i.after]} in ${first.c.name}${more}`
  return `${files[0]?.path.split('/').slice(-2).join('/') ?? 'Text'} edited${more}`
}

function VersionMore({ v, at, busy, takeBack, goTo }: { v: Version; at: number; busy: boolean; takeBack: (v: number) => void; goTo: (v: number) => void }) {
  return (
    <div className="more">
      {v.changes.map((c) => (
        <div key={c.id}>
          <h3>{c.name}</h3>
          <ul>{c.items.map((i) => <li key={refId(i)}><span>{refName(i)}</span><span>{STATE_LABEL[i.before]} <Icon name="right" size={12} /> <b>{STATE_LABEL[i.after]}</b></span></li>)}</ul>
          {c.files.map((f) => <p key={f.path}>{f.path}{f.grew !== 0 && `, ${k(Math.abs(f.grew))} tokens ${f.grew < 0 ? 'less' : 'more'}`}</p>)}
          {c.files.length > 0 && <Texts change={c.id} />}
        </div>
      ))}
      <div className="more-act">
        {!v.undone && <Button icon="undo" disabled={busy} onClick={() => takeBack(v.id)}>Undo only this</Button>}
        {v.id !== at && <Button disabled={busy} onClick={() => goTo(v.id)}>Make everything as it was here</Button>}
      </div>
    </div>
  )
}

/** One dot on the line with its words, on the global or the project side. */
function Dot({ left, dot, title, note, open, toggle, dim, children }: { left: boolean; dot: ReactNode; title: string; note: string; open: boolean; toggle?: () => void; dim?: boolean; children?: ReactNode }) {
  const words = <><b>{title}</b><small>{note}</small></>
  return (
    <li className={`event${left ? ' left' : ''}${dim ? ' dim' : ''}${open ? ' open' : ''}`}>
      <div className="event-card">
        {toggle ? <button type="button" className="event-head" aria-expanded={open} onClick={toggle}>{words}</button> : <div className="event-head">{words}</div>}
        {open && children}
      </div>
      {dot}
    </li>
  )
}

type View = 'story' | 'item' | 'project'
interface Props extends ScreenProps { version: number; busy: boolean; takeBack: (v: number) => void; goTo: (v: number) => void }
export function TimelinePage({ project, projects, names, drafts, setDrafts, select, open, set, versions, here, version, busy, takeBack, goTo }: Props) {
  const { data, error } = useTimeline(version)
  const [view, setView] = useState<View>('story')
  const [chosen, setChosen] = useState('')
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const [family, setFamily] = useState<Family | 'all'>('all')
  const [whose, setWhose] = useState<'every' | 'one'>('every')
  const [picked, setPicked] = useState(today)
  const [shown, setShown] = useState('')
  const [full, setFull] = useState(false)
  const from = dayOf(now - Number(days) * DAY)
  const name = names.get(project.id)!

  const things = useMemo(() => data?.things ?? [], [data])
  const lanes = useMemo(() => (data?.projects ?? []).filter((l) => names.has(l.id)).map((l) => ({ id: l.id, days: daysOf(l) })), [data, names])
  /** In how many projects a thing was seen, the switch behind it, and whether it is a global thing. */
  const count = useMemo(() => {
    const n = new Map<number, number>()
    for (const l of lanes) for (const t of new Set(l.days.flatMap((d) => [...d.on]))) n.set(t, (n.get(t) ?? 0) + 1)
    return n
  }, [lanes])
  const { switches, scopes } = useMemo(() => {
    const switches = new Map<string, Sw>()
    const scopes = new Map<string, string>()
    for (const p of projects) for (const i of p.items) { if (i.switch && !switches.has(i.id)) switches.set(i.id, i.switch); scopes.set(i.id, i.scope) }
    return { switches, scopes }
  }, [projects])
  const isGlobal = useMemo(() => (t: number) => { const s = scopes.get(things[t]!.item); return s ? s !== 'project' : (count.get(t) ?? 0) > 1 }, [scopes, things, count])
  const moments = useMemo(() => momentsOf(lanes, things, isGlobal), [lanes, things, isGlobal])

  const label = (t: Seen) => readable(t.name.split('/').slice(-2).join('/'))
  const title = (m: Moment) => {
    const all = m.things.map((t) => label(things[t]!))
    const end = m.on ? 'came on' : !m.unsure ? 'went off' : all.length > 1 ? 'were missing' : 'was missing'
    if (all.length <= 3) return `${all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]} ${end}`
    return `${plural(all.length, NOUN[m.family])} ${end}`
  }
  const look = (t: Seen, id: string) => { if (id !== project.id) select(id); const s = switches.get(t.item); open({ kind: t.kind as 'skill', ref: s && s.control !== 'hooks' && s.control !== 'memory' ? refId(s) : null, name: t.name }) }
  const toggle = (id: string) => setShown(shown === id ? '' : id)

  // ---- the story
  const ofProject = (v: Version) => v.changes.some((c) => c.setup === project.id || c.setup === GLOBAL)
  const mine = versions.filter((v) => whose === 'every' || ofProject(v))
  const seen = moments.filter((m) => m.at >= from && (family === 'all' || m.family === family) && (whose === 'every' || m.projects.includes(project.id)))
  const firstAt = versions.at(-1)?.at ?? now
  const entries: { at: number; id: string; row: ReactNode }[] = [
    ...mine.map((v) => {
      const id = `v${v.id}`
      const only = v.changes.length === 1 && v.changes[0]!.setup !== GLOBAL
      return { at: v.at, id, row: (
        <Dot key={id} left={!only} dim={v.undone} open={shown === id} toggle={() => toggle(id)} title={versionTitle(v)}
          note={`${clock(v.at)}, version ${v.number}${v.id === here ? ', you are here' : v.undone ? ', not in use' : ''}`}
          dot={<span className={`dot mine${v.id === here ? ' here' : ''}`}>{v.number}</span>}><VersionMore v={v} at={here} busy={busy} takeBack={takeBack} goTo={goTo} /></Dot>
      ) }
    }),
    { at: firstAt - 1, id: 'start', row: (
      <li key="start" className="start">
        <span className={`dot bolt${here === 0 ? ' here' : ''}`}><Icon name="bolt" size={18} /></span>
        <p><b>Before Wavethunder</b><small>{here === 0 ? 'You are here. Your own changes will appear above, each with a way back.' : 'As your setup was before the first change.'} Everything below comes from your sessions' logs.</small></p>
        {here !== 0 && <Button icon="undo" disabled={busy} onClick={() => goTo(0)}>Undo everything</Button>}
      </li>
    ) },
    ...seen.map((m) => {
      const where = m.wide ? `seen in ${plural(m.projects.length, 'project')}` : `in ${names.get(m.projects[0]!)}`
      return { at: m.at, id: m.id, row: (
        <Dot key={m.id} left={m.wide} open={shown === m.id} toggle={() => toggle(m.id)} title={title(m)} note={m.unsure ? `${where}, only in its newest sessions so far` : `${where}, first session at ${clock(m.at)}`} dot={<span className={`dot ${m.family} ${m.on ? 'on' : 'off'}`} />}>
          <div className="more">
            <ul className="chips">{m.things.map((t) => <li key={t}><Button onClick={() => look(things[t]!, m.projects.includes(project.id) ? project.id : m.projects[0]!)}>{label(things[t]!)}</Button></li>)}</ul>
            {m.wide && <p>{m.projects.map((p) => names.get(p)).join(', ')}</p>}
          </div>
        </Dot>
      ) }
    }),
  ].sort((a, b) => b.at - a.at)
  const groups: { day: number; rows: ReactNode[] }[] = [{ day: today, rows: [] }]
  for (const e of entries) {
    const d = dayOf(e.at)
    if (groups.at(-1)!.day !== d) groups.push({ day: d, rows: [] })
    groups.at(-1)!.rows.push(e.row)
  }

  // ---- what was on, on the picked day
  const own = lanes.find((l) => l.id === project.id)
  const then = own && dayAt(own.days, picked)
  const latest = own?.days.at(-1)
  const onThen = then ? [...then.on].sort((a, b) => label(things[a]!).localeCompare(label(things[b]!))) : []
  const part = (heading: string, list: number[]) => list.length > 0 && (
    <section>
      <h3>{heading}<span>{list.length}</span></h3>
      {FAMILIES.map(([f, what]) => {
        const of = list.filter((t) => familyOfKind(things[t]!.kind) === f)
        return of.length > 0 && (
          <div key={f} className="on-kind">
            <h4><i className={`dot ${f} on`} />{what}<span>{of.length}</span></h4>
            <ul>{(full ? of : of.slice(0, 5)).map((t) => <li key={t}><button type="button" onClick={() => look(things[t]!, project.id)}>{label(things[t]!)}</button>{latest && !latest.on.has(t) && <small>off now</small>}</li>)}</ul>
            {!full && of.length > 5 && <Button onClick={() => setFull(true)}>Show {of.length - 5} more</Button>}
          </div>
        )
      })}
    </section>
  )

  // ---- the lines of one item or one project
  const order = things.map((_, i) => i).filter((i) => count.has(i)).sort((a, b) => Number(familyOfKind(things[b]!.kind) === 'tools') - Number(familyOfKind(things[a]!.kind) === 'tools') || count.get(b)! - count.get(a)!)
  const item = order.find((i) => things[i]!.item === chosen) ?? order[0] ?? 0
  const thing = things[item]
  const everywhere = useSetup(GLOBAL, version).data
  const mySwitch = thing && switches.get(thing.item)
  const g = everywhere && mySwitch ? [everywhere.hooks, everywhere.memory, ...everywhere.entries.flatMap((e) => (e.switch ? [e.switch] : []))].find((x) => refId(x) === refId(mySwitch) && x.choices.length > 0) : undefined
  const at = (t: number) => Math.min(100, Math.max(0, ((t - from) / (now - from)) * 100))
  const step = days === '7' ? 1 : days === '30' ? 5 : 15
  const ticks = Array.from({ length: Math.floor(Number(days) / step) + 1 }, (_, i) => dayOf(today - i * step * DAY + DAY / 2))
  const Line = ({ list, t }: { list: Day[]; t: number }) => {
    const all = stretches(list, t).filter((s) => s.to >= from)
    const color = familyOfKind(things[t]!.kind)
    return (
      <span className={`line ${color}`}>
        {ticks.map((x) => <i key={x} className="tick" style={{ left: `${at(x)}%` }} />)}
        {all.map((s) => <i key={s.from} className={s.on ? 'stretch on' : 'stretch'} style={{ left: `${at(s.from)}%`, width: `${at(s.to) - at(s.from)}%` }} />)}
        {all.map((s) => s.from >= from && s.from !== list[0]!.first && <i key={`d${s.from}`} className={`dot ${color} ${s.on ? 'on' : 'off'}`} style={{ left: `${at(s.from)}%` }} title={`${day(s.from)}: ${s.on ? 'on' : 'off'}`} />)}
      </span>
    )
  }
  const Now = ({ t, id }: { t: Seen; id: string }) => {
    const p = projects.find((x) => x.id === id)
    const s = p && (p.items.find((i) => i.id === t.item)?.switch ?? switches.get(t.item))
    if (!p || !s || !s.choices.length) return <span className="now-cell">No switch</span>
    const n = inProject(p, s, set)
    return <span className="now-cell"><Switch on={loads(stateOf(n, id, drafts))} label={`${label(t)} in ${names.get(id)}, now`} onChange={(v) => setDrafts(flipOne(drafts, id, n, v))} /><small>{drafts[id]?.[refId(n)] ? 'Not applied yet' : ownState(n, id, drafts) !== 'inherit' ? 'Set here' : ['skill', 'plugin', 'memory', 'hooks'].includes(n.control) ? 'Follows global' : 'Not set here'}</small></span>
  }
  const has = thing ? lanes.filter((l) => l.days.some((d) => d.on.has(item))) : []
  const inOwn = own ? order.filter((i) => own.days.some((d) => d.last >= from && d.on.has(i)) && (family === 'all' || familyOfKind(things[i]!.kind) === family)) : []

  const kinds = <Segmented quiet label="Kind" value={family} options={[{ value: 'all', label: 'All kinds' }, ...FAMILIES.map(([value, l]) => ({ value, label: l.split(' ')[0]! }))]} onChange={setFamily} />
  let body: ReactNode
  if (!data) body = <p className="empty">{error || 'Reading what your sessions loaded.'}</p>
  else if (view === 'story') body = (
    <div className="story-scroll">
      <div className="sides"><b>Global or several projects</b><b>In one project</b></div>
      <ol className="spine">
        {groups.map((x, i) => {
          const gap = i ? Math.round((groups[i - 1]!.day - x.day) / DAY) : 0
          return (
            <li key={x.day} style={{ paddingTop: Math.min(56, gap * 8) }}>
              <button type="button" className="day" aria-pressed={picked === x.day} onClick={() => { setPicked(x.day); setFull(false) }}>{dayName(x.day)}</button>
              <ol>{x.rows}</ol>
            </li>
          )
        })}
      </ol>
      {seen.length === 0 && <p className="empty">Nothing came on or went off in these {days} days.</p>}
    </div>
  )
  else body = (
    <div className="lane-list">
      <div className="lane head"><span>{view === 'item' ? 'Project' : `In ${name}`}</span><span className="axis">{ticks.map((x) => <i key={x} style={{ left: `${at(x)}%` }}>{x === today ? 'Today' : day(x)}</i>)}</span><span>Now</span></div>
      {view === 'item' && thing && (
        <div className="lane global"><b>Global</b>
          <span className={`line ${familyOfKind(thing.kind)}`}>{moments.filter((m) => m.wide && m.at >= from && m.things.includes(item)).map((m) => <i key={m.id} className={`dot ${m.family} ${m.on ? 'on' : 'off'}`} style={{ left: `${at(m.at)}%` }} title={`${day(m.at)}: ${m.on ? 'came on' : 'went off'} in ${plural(m.projects.length, 'project')}`} />)}</span>
          {g ? <span className="now-cell"><Switch on={loads(stateOf(g, GLOBAL, drafts))} label={`${label(thing)}, global`} onChange={(v) => setDrafts(flipOne(drafts, GLOBAL, g, v))} /><small>{drafts[GLOBAL]?.[refId(g)] ? 'Not applied yet' : 'Global'}</small></span> : <span className="now-cell">Set per project</span>}
        </div>
      )}
      {view === 'item' && thing && has.map((l) => <div className="lane" key={l.id}><button type="button" onClick={() => look(thing, l.id)}>{names.get(l.id)}</button><Line list={l.days} t={item} /><Now t={thing} id={l.id} /></div>)}
      {view === 'item' && lanes.length > has.length && <p className="empty">Not seen in {plural(lanes.length - has.length, 'other project')} in the last 90 days.</p>}
      {view === 'project' && own && inOwn.map((i) => <div className="lane" key={i}><button type="button" onClick={() => look(things[i]!, own.id)}>{label(things[i]!)}</button><Line list={own.days} t={i} /><Now t={things[i]!} id={own.id} /></div>)}
      {view === 'project' && inOwn.length === 0 && <p className="empty">No sessions of {name} in these {days} days.</p>}
    </div>
  )

  return (
    <main className={view === 'story' ? 'timeline tells' : 'timeline'}>
      <section className="time-main">
        <header>
          <h1>What changed, and when</h1>
          <p className="time-key"><span><i className="dot mine" />You, here</span>{FAMILIES.map(([f, l]) => <span key={f}><i className={`dot ${f} on`} />{l}</span>)}<span><i className="dot core off" />Hollow: went off</span></p>
        </header>
        <div className="time-tools">
          <Segmented quiet label="Look at" value={view} options={[{ value: 'story', label: 'Everything' }, { value: 'item', label: 'One item' }, { value: 'project', label: 'One project' }]} onChange={setView} />
          {view === 'story' && <Segmented quiet label="Whose" value={whose} options={[{ value: 'every', label: 'All projects' }, { value: 'one', label: `Only ${name}` }]} onChange={setWhose} />}
          {view === 'item' && thing && <Picker label="Item" value={thing.item} onChange={setChosen} options={order.map((i) => ({ value: things[i]!.item, label: label(things[i]!), note: things[i]!.kind === 'mcp' ? 'MCP server' : things[i]!.kind, value2: plural(count.get(i)!, 'project') }))} />}
          {view !== 'item' && kinds}
          <Segmented quiet label="How far back" value={days} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} onChange={setDays} />
        </div>
        {body}
      </section>
      {view === 'story' && data && (
        <aside className="on-day">
          <h2>{picked === today ? 'On at the last start' : `On ${day(picked)}`}</h2>
          <p>{then ? `${plural(onThen.length, 'item')} in ${name}, from its sessions on ${day(then.day)}.` : `No session of ${name} is known up to that day.`} Pick a day on the line to go back.</p>
          <div className="on-list">
            {part('From your global setup', onThen.filter(isGlobal))}
            {part(`Only in ${name}`, onThen.filter((t) => !isGlobal(t)))}
          </div>
        </aside>
      )}
    </main>
  )
}
