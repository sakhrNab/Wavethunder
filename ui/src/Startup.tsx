/** Overview: one bolt splits until every branch lands on the group it stands for. A branch is as thick as
 *  the tokens behind it. The dark one is Claude Code itself, of which only some tools can go. */
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ScreenProps } from './App'
import { Against } from './Against'
import { type Load, strike, thick } from './bolt'
import { useGround } from './Changes'
import { Cut, unusedIn } from './Cut'
import { ENOUGH, type Entry, FAMILY_LABEL, type Family, type Kinds, type Project, SCOPE_LABEL, TOOL_SAYS, type Session, spelled, type Source, k, loadedIn, locked, noSwitch, noUse, partOf, plural, repeatingHooks, startupSources, targetOf, unusedTool } from './model'
import { Button, Icon, type IconName, Name, Switch } from './ui/controls'
import { Pile } from './ui/pile'
import { DIGITS, Flow } from './ui/flow'
import { type Lever, hookCost, hookText, short, useLever } from './ui/parts'
import './strike.css'

const HERO = 356
/** From the thinnest branch to the thickest, so the bolt runs out into a hair and the words stay clear of it. */
const ORDER: Family[] = ['hooks', 'rules', 'skills', 'tools', 'core']
const ICON: Record<Family, IconName> = { tools: 'connector', skills: 'skill', rules: 'instructions', hooks: 'hook', core: 'tool' }
/** The page that lists a source's parts one by one. */
const kindOf = (s: Source): Kinds => (s.id.startsWith('plugin:') ? 'plugin' : s.items[0]?.kind === 'system' ? 'skill' : (s.items[0]?.kind as Kinds))

interface Branch { id: Family; x: number; width: number; on: boolean; /** What runs in it. */ loads: Load[] }
/** The light goes on below the sky, onto the signs the branches land on. */
const GLOW = 60
function Bolt({ w, clear, branches }: { w: number; clear: number; branches: Branch[] }) {
  const core = branches.find((b) => b.id === 'core') ?? { x: w * 0.8, width: 0, loads: [] }
  const bright = branches.filter((b) => b.id !== 'core')
  const ways = strike(core, bright, clear, HERO - 20)
  return (
    <div className="bolt" style={{ width: w, height: HERO + GLOW }}>
      <Flow w={w} h={HERO + GLOW} storm={{ x: core.x, clear, forks: ways.forks }} strands={[
        { way: ways.dark, width: core.width, tip: 0.55, loads: core.loads, tone: 'dark' },
        // A little wider than its share, so no gap shows between two that lie side by side.
        ...bright.map((b, i) => ({ way: ways.bright[i]!, width: b.width && b.width + 0.8, loads: b.loads, tone: 'lit' as const })),
      ]} />
    </div>
  )
}

/** One source: its name opens it, its switch changes it. A bundle opens the list it stands for. */
function Row({ s, lever, open, deeper }: { s: Source; lever: Lever } & Pick<ScreenProps, 'open' | 'deeper'>) {
  const on = lever.on(s)
  const one = s.items.length === 1 || s.id.startsWith('plugin:') ? s.items[0] : undefined
  const says = one?.kind === 'tool' ? TOOL_SAYS[one.name] : undefined
  return (
    <li className={`load${on ? '' : ' off'}${on === lever.was(s) ? '' : on ? ' came' : ' went'}`}>
      <button type="button" className="load-name" onClick={() => (one ? open(targetOf(one)) : deeper(kindOf(s), partOf(s.items[0]!)))}>
        <span><Name>{short(s)}</Name></span>
        {says && <small>{says.split('. ')[0]}</small>}
        {s.family === 'tools' && s.used === 0 && !noSwitch(s) && <small className={on && unusedTool(s) ? 'idle' : ''}>{noUse(loadedIn(s))}</small>}
        {says && unusedTool(s) && <small className={on ? 'idle' : ''}>{noUse(loadedIn(s))}</small>}
      </button>
      <span className="load-size">{k(on ? lever.live(s) : s.tokens)}</span>
      {noSwitch(s) || s.family === 'hooks' ? <span className="load-lock" title={noSwitch(s) ? s.items[0]?.why ?? 'No switch' : 'All hooks switch together'}>{noSwitch(s) && <Icon name="lock" size={14} />}</span>
        : <Switch bare on={on} label={`${s.name} in this project`} onChange={(v) => lever.apply(lever.flipped([s], v))} onPreview={(show) => lever.preview(show ? lever.flipped([s], !on) : null)} />}
    </li>
  )
}

/** How many lines a group shows before "more". */
const SHOWN = { global: 5, project: 3, core: 3 }
const More = ({ open, n, toggle }: { open: boolean; n: number; toggle: () => void }) => <Button variant="bare" icon={open ? 'less' : 'chevron'} expanded={open} onClick={toggle}>{open ? 'Show fewer' : `${n} more`}</Button>

/** The part of Claude Code that stays, each line with the reason. Tools with the same reason share a line. */
function Stays({ sources, known }: { sources: Source[]; known: boolean }) {
  const lines = new Map<string, { names: string[]; tokens: number; note: string }>()
  for (const s of sources) {
    const i = s.items[0]
    const [key, name, note] = s.scope === 'rest'
      ? known ? ['rest', SCOPE_LABEL.rest, 'Your message, the date, your folder and reminders.'] as const
        : ['rest', 'Not named in the log', 'Its own tools and your first message. The log of the last session here does not name them. A new session with a current Claude Code will.'] as const
      : i?.kind === 'tool' ? [i.why ?? '', i.name, i.why ?? ''] as const
      : i?.id.endsWith(':prompt') ? ['prompt', 'Its own instructions', 'They tell Claude how to work.'] as const
      : ['names', plural(i?.count ?? 0, 'more tool'), 'Only their names. The rest of each loads when Claude needs it.'] as const
    const was = lines.get(key)
    lines.set(key, { names: [...(was?.names ?? []), name], tokens: (was?.tokens ?? 0) + s.tokens, note })
  }
  const list = [...lines.values()].sort((a, b) => b.tokens - a.tokens)
  const [whole, setWhole] = useState(false)
  return (
    <div className="land-group">
      <header><h3>Has to stay<span>{k(list.reduce((n, l) => n + l.tokens, 0))}</span></h3><span className="load-lock"><Icon name="lock" size={14} /></span></header>
      <dl>{(whole ? list : list.slice(0, SHOWN.core)).map((l) => <div key={l.names[0]}><dt>{l.names.length > 1 ? 'File and command tools' : l.names[0]}</dt><dd>{k(l.tokens)}</dd><p>{l.names.length > 1 && `${l.names.join(', ')}. `}{l.note}</p></div>)}</dl>
      {list.length > SHOWN.core && <More open={whole} n={list.length - SHOWN.core} toggle={() => setWhole(!whole)} />}
    </div>
  )
}

/** What a group of switches is about: where the things come from. Which project a switch counts for is said at the top. */
const groupName = (family: Family, scope: 'global' | 'project', all: Source[]) =>
  family === 'core' ? 'You can switch off' : scope === 'project' ? 'Only here' : family === 'tools' && all.every((s) => s.items.every((i) => ['account', 'app'].includes(partOf(i)))) ? 'Account and apps' : 'In every project'
function Landing({ family, sources, known, lever, open, deeper, children }: { family: Family; /** The log names Claude Code's own tools. */ known: boolean; sources: Source[]; lever: Lever; children?: ReactNode } & Pick<ScreenProps, 'open' | 'deeper'>) {
  const size = (list: Source[]) => list.reduce((n, s) => n + lever.live(s), 0)
  const total = size(sources)
  /** Groups shown whole, not only their heaviest. */
  const [whole, setWhole] = useState<readonly string[]>([])
  const group = (scope: 'global' | 'project') => {
    const all = sources.filter((s) => s.scope === scope && !locked(s)).sort((a, b) => Number(unusedTool(b)) - Number(unusedTool(a)) || b.tokens - a.tokens)
    if (all.length === 0) return null
    const can = all.filter((s) => !noSwitch(s))
    const on = can.filter((s) => lever.on(s))
    const what = groupName(family, scope, all)
    const most = SHOWN[family === 'core' ? 'core' : scope]
    const wide = whole.includes(scope)
    const shown = wide ? all : all.slice(0, most)
    return (
      <div className="land-group">
        <header>
          <h3>{what}<span>{k(size(all))}</span></h3>
          {can.length > 0 && <Switch bare on={on.length > 0} mixed={on.length > 0 && on.length < can.length} label={`All ${FAMILY_LABEL[family]}, ${what.toLowerCase()}`} onChange={(v) => lever.apply(lever.flipped(can, v))} onPreview={(s) => lever.preview(s ? lever.flipped(can, on.length === 0) : null)} />}
        </header>
        <ul>{shown.map((s) => <Row key={s.id} s={s} lever={lever} open={open} deeper={deeper} />)}</ul>
        {all.length > most && <More open={wide} n={all.length - shown.length} toggle={() => setWhole(wide ? whole.filter((x) => x !== scope) : [...whole, scope])} />}
      </div>
    )
  }
  return (
    <section className={`landing ${family}${total > 0 ? '' : ' out'}`}>
      <span className="mark"><Icon name={ICON[family]} size={20} /></span>
      <h2>{FAMILY_LABEL[family]}</h2>
      <b className="landing-size">{k(total)}</b>
      {family === 'core' && total > 0 && <span className="landing-split" aria-hidden="true"><i style={{ width: `${(size(sources.filter((s) => !locked(s))) / total) * 100}%` }} /></span>}
      {group('global')}{group('project')}{children}
      {family === 'core' && <Stays sources={sources.filter(locked)} known={known} />}
    </section>
  )
}

function After({ project, open }: { project: Project; open: ScreenProps['open'] }) {
  const cost = hookCost(project)
  const hooks = repeatingHooks(project)
  return (
    <section className="after">
      <header>
        <h2>{cost.peak > 0 ? <>Then, while you work, hooks add up to {k(cost.peak)} more</> : 'While you work, hooks add nothing'}</h2>
        <p className="lead">{hookText(project)}</p>
      </header>
      {cost.peak > 0 && <Pile project={project} peak={cost.peak} />}
      {hooks.length > 0 && (
        <ul className="repeat">
          {hooks.slice(0, 8).map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => open(targetOf(s.items[0]!))}>{s.name}</button>
              <span><b>{k(s.tokens)}</b> {s.when === 'message' ? 'each message' : 'each tool call'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function Startup(props: ScreenProps) {
  const { project, open, deeper } = props
  const lever = useLever(props)
  const [cutting, setCutting] = useState(false)
  const latest = props.setup.data?.sessions.filter((s) => s.start_tokens !== null).reduce<Session | undefined>((a, s) => (!a || (s.started_at ?? s.file_modified) > (a.started_at ?? a.file_modified) ? s : a), undefined)
  const ground = useGround()
  const [unused, early] = useMemo(() => [true, false].map((sure) => (props.setup.data ? unusedIn(props.setup.data, (e) => ground.loaded(project.id, e), sure) : [])) as [Entry[], Entry[]], [props.setup.data, ground, project.id])
  const listed = unused.length > 0 ? unused : early
  const root = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ w: number; clear: number; at: number[] }>({ w: 0, clear: 0, at: [] })
  const families = useMemo(() => {
    const all = startupSources(project)
    return ORDER.map((family) => ({ family, sources: all.filter((s) => (locked(s) ? 'core' : s.family) === family) })).filter((f) => f.sources.length > 0)
  }, [project])
  // The bolt is drawn to where the groups really stand, whatever the window does.
  useLayoutEffect(() => {
    const el = root.current!
    const measure = () => setPlace({ w: el.clientWidth, clear: Math.max(...[...el.querySelectorAll<HTMLElement>('.strike-head > *')].map((x) => x.offsetLeft + x.offsetWidth)), at: [...el.querySelectorAll<HTMLElement>('.landings .mark, .cut-marks .mark')].map((m) => m.offsetLeft + m.offsetWidth / 2) })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [families, cutting])

  const shown = lever.next ?? lever.now
  const waits = shown.after - lever.today.after
  /** Everything with a lock, whichever column it stands in. */
  const fixed = startupSources(project).filter((s) => locked(s) || noSwitch(s)).reduce((n, s) => n + s.tokens, 0)
  const branches = families.map(({ family, sources }, i): Branch => {
    const n = sources.reduce((m, s) => m + lever.live(s), 0)
    return { id: family, x: place.at[i] ?? 0, width: thick(n, project.start_tokens), on: n > 0, loads: sources.map((s) => ({
      tokens: lever.live(s),
      // The name stands for itself; a bundle goes on with what is in it. What the log does not name is digits.
      text: s.scope === 'rest' || s.items.length === 0 ? DIGITS : s.items.length === 1 || family === 'tools' ? `${short(s)} ${k(lever.live(s))}   ` : `${short(s)} ${k(lever.live(s))}   ${spelled(s.items)} `,
    })) }
  })
  const list = lever.unused
  const later = hookCost(project).peak
  const off = lever.flipped(list, false)
  let say: ReactNode = <>{k(shown.after - fixed)} of it is yours to change. The other {k(fixed)} has to stay: mostly what Claude Code needs, and your first message.{lever.today.saved > 0 && ` You saved ${k(lever.today.saved)} since the last session.`}</>
  const evidence = unused.length > 0 ? ` ${plural(unused.length, 'thing')} in it had no use, though ${ENOUGH} sessions or more loaded ${unused.length === 1 ? 'it' : 'them'}.` : early.length > 0 ? ` ${plural(early.length, 'thing')} had no use yet, but loaded in fewer than ${ENOUGH} sessions, so it is too early to say.` : ''
  if (waits !== 0) say = <><b className="yours">{k(Math.abs(waits))} {waits < 0 ? 'less' : 'more'}</b> than {props.one ? 'any other session here' : 'now'}{lever.next ? ', if you switch this' : props.one ? '' : ', once you apply'}.{shown.unknown > 0 && ` Plus ${plural(shown.unknown, 'thing')} not measured yet.`}</>

  return (
    <main className="strike scroll">
      <div className="strike-top" ref={root} key={project.id}>
        {place.w > 0 && <Bolt w={place.w} clear={place.clear} branches={branches} />}
        <header className={`strike-head${families.length < 3 ? ' few' : ''}`} style={{ height: HERO }}>
          <h1><b>{k(shown.after)}</b> tokens before you type</h1>
          <p className="lead" aria-live="polite">{say}{waits === 0 && evidence} These switches are only for {props.one ? 'this session' : props.names.get(project.id)}.</p>
          {list.length > 0 ? (
            <div className="strike-act">
              <span onPointerEnter={() => lever.preview(off)} onPointerLeave={() => lever.preview(null)}>
                <Button variant={waits === 0 ? 'primary' : 'quiet'} onClick={() => lever.apply(off)}>Switch off {list.length} unused {list.every((s) => s.family === 'tools') ? (list.length === 1 ? 'connector' : 'connectors') : list.length === 1 ? 'tool' : 'connectors and tools'}{props.one ? ' in this session' : ''}, save {k(lever.unusedTokens)}</Button>
              </span>
              {unused.length > list.length && <Button expanded={cutting} onClick={() => setCutting(!cutting)}>{cutting ? 'Back to all groups' : `See all ${unused.length} unused`}</Button>}
            </div>
          ) : <div className="strike-act">{listed.length > 0 && <Button expanded={cutting} onClick={() => setCutting(!cutting)}>{cutting ? 'Back to all groups' : `See ${plural(listed.length, 'thing')} ${unused.length > 0 ? 'with no use found' : 'not used yet'}`}</Button>}{!cutting && listed.length === 0 && props.setup.data && <small>{lever.tools ? 'Every connector you can still switch off was used here.' : 'No connector is switched on here that this app can switch off.'}</small>}</div>}
        </header>
        {cutting && props.setup.data && (
          <>
            <div className="cut-marks" style={{ '--n': families.length } as React.CSSProperties}>{families.map(({ family, sources }) => <span key={family} className={family}><span className={`mark${sources.some((s) => lever.live(s) > 0) ? '' : ' out'}`}><Icon name={ICON[family]} size={20} /></span><b>{k(sources.reduce((n, s) => n + lever.live(s), 0))}</b></span>)}</div>
            <Cut {...props} list={listed} sure={unused.length > 0} setup={props.setup.data} />
          </>
        )}
        {!cutting && <div className="landings" style={{ '--n': families.length } as React.CSSProperties}>
          {families.map(({ family, sources }) => <Landing key={family} family={family} known={project.tools_known === true} sources={sources} lever={lever} open={open} deeper={deeper}>
            {family === 'hooks' && later > 0 && (
              <div className="land-group">
                <header><h3>While you work<span>up to {k(later)} more</span></h3></header>
                <Button variant="bare" icon="chevron" onClick={() => root.current?.nextElementSibling?.scrollIntoView({ behavior: 'smooth' })}>See it pile up</Button>
              </div>
            )}
          </Landing>)}
        </div>}
      </div>
      {!props.one && latest && (props.setup.data?.sessions.length ?? 0) > 1 && <section className="after since"><h2>Since the session before</h2><Against s={latest} props={props} most={8} /></section>}
      <After project={project} open={open} />
    </main>
  )
}
