/** Overview: one bolt splits until every branch lands on the group it stands for. A branch is as thick as
 *  the tokens behind it. Bright branches can be changed; the dark one is Claude Code itself. */
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ScreenProps } from './App'
import { Against } from './Against'
import { body, strike, thick } from './bolt'
import { useGround } from './Changes'
import { Cut, unusedIn } from './Cut'
import { ENOUGH, type Entry, FAMILY_LABEL, type Family, type Kinds, type Project, SCOPE_LABEL, type Session, spelled, type Source, k, loadedIn, locked, noSwitch, plural, repeatingHooks, startupSources, targetOf, unusedTool } from './model'
import { Button, Icon, type IconName, Name, Switch } from './ui/controls'
import { Pile } from './ui/pile'
import { DIGITS, Flow, stream } from './ui/flow'
import { type Lever, hookCost, hookText, short, useLever } from './ui/parts'
import './strike.css'

const HERO = 356
/** From the thinnest branch to the thickest, so the bolt runs out into a hair and the words stay clear of it. */
const ORDER: Family[] = ['hooks', 'rules', 'skills', 'tools', 'core']
const ICON: Record<Family, IconName> = { tools: 'connector', skills: 'skill', rules: 'instructions', hooks: 'hook', core: 'lock' }
/** The page that lists a source's parts one by one. */
const kindOf = (s: Source): Kinds => (s.id.startsWith('plugin:') ? 'plugin' : s.items[0]?.kind === 'system' ? 'skill' : (s.items[0]?.kind as Kinds))

/** The way itself moves too where the browser can do that. */
const moving = (d: string) => ({ d: `path('${d}')` }) as React.CSSProperties

interface Branch { id: Family; x: number; width: number; on: boolean; /** What runs in it. */ text: string }
function Bolt({ w, clear, branches }: { w: number; clear: number; branches: Branch[] }) {
  const core = branches.find((b) => b.id === 'core') ?? { x: w * 0.8, width: 0, text: DIGITS }
  const bright = branches.filter((b) => b.id !== 'core')
  const ways = strike(core, bright, clear, HERO - 20)
  const dark = body(ways.dark, core.width, 0.55)
  // A little wider than its share, so no seam shows between two that lie side by side.
  const strands = bright.map((b, i) => {
    const width = b.width && b.width + 0.8
    return { b, d: body(ways.bright[i]!, width), data: stream(ways.bright[i]!, width, b.text, 'lit') }
  })
  return (
    <div className="sky-box" style={{ width: w, height: HERO }}>
      <svg className="sky" width={w} height={HERO} viewBox={`0 0 ${w} ${HERO}`} aria-hidden="true">
        <defs>
          <radialGradient id="flash" cx={core.x / w} cy="0.08" r="0.62"><stop stopColor="#3b6474" /><stop offset=".45" stopColor="#1d3d4a" stopOpacity=".75" /><stop offset="1" stopColor="#0d2028" stopOpacity="0" /></radialGradient>
        </defs>
        <rect width={w} height={HERO} fill="url(#flash)" />
        <g className="bolt">
          <path className="dark glass" d={dark} />
          {['halo', 'shine', 'lit'].map((c) => <g key={c} className={c}>{strands.map(({ b, d, data }) => <path key={b.id} className={c === 'lit' && !data.wire ? 'glass' : undefined} d={d} style={moving(d)} />)}</g>)}
        </g>
      </svg>
      <div className="bolt"><Flow w={w} h={HERO} streams={[stream(ways.dark, core.width, core.text, 'dark', 0.55), ...strands.map((s) => s.data)]} /></div>
    </div>
  )
}

/** One source: its name opens it, its switch changes it. A bundle opens the list it stands for. */
function Row({ s, lever, open, deeper }: { s: Source; lever: Lever } & Pick<ScreenProps, 'open' | 'deeper'>) {
  const on = lever.on(s)
  const one = s.items.length === 1 || s.id.startsWith('plugin:') ? s.items[0] : undefined
  return (
    <li className={`load${on ? '' : ' off'}${on === lever.was(s) ? '' : on ? ' came' : ' went'}`}>
      <button type="button" className="load-name" onClick={() => (one ? open(targetOf(one)) : deeper(kindOf(s)))}>
        <span><Name>{short(s)}</Name></span>
        {s.family === 'tools' && s.used === 0 && !noSwitch(s) && <small className={on && unusedTool(s) ? 'idle' : ''}>{unusedTool(s) ? `No use in ${loadedIn(s)} sessions` : 'Too early to say'}</small>}
      </button>
      <span className="load-size">{k(on ? lever.live(s) : s.tokens)}</span>
      {noSwitch(s) || s.family === 'hooks' ? <span className="load-lock" title={noSwitch(s) ? 'The Claude app adds this one' : 'All hooks switch together'}>{noSwitch(s) && <Icon name="lock" size={14} />}</span>
        : <Switch bare on={on} label={`${s.name} in this project`} onChange={(v) => lever.apply(lever.flipped([s], v))} onPreview={(show) => lever.preview(show ? lever.flipped([s], !on) : null)} />}
    </li>
  )
}

const SHOWN = { global: 5, project: 3 }
function Landing({ family, sources, lever, open, deeper, children }: { family: Family; sources: Source[]; lever: Lever; children?: ReactNode } & Pick<ScreenProps, 'open' | 'deeper'>) {
  const size = (list: Source[]) => list.reduce((n, s) => n + lever.live(s), 0)
  const total = size(sources)
  const group = (scope: 'global' | 'project') => {
    const all = sources.filter((s) => s.scope === scope).sort((a, b) => Number(unusedTool(b)) - Number(unusedTool(a)) || b.tokens - a.tokens)
    if (all.length === 0) return null
    const can = all.filter((s) => !noSwitch(s))
    const on = can.filter((s) => lever.on(s))
    const what = scope === 'global' ? 'From global' : 'Only here'
    const shown = all.slice(0, SHOWN[scope])
    return (
      <div className="land-group">
        <header>
          <h3>{what}<span>{k(size(all))}</span></h3>
          {can.length > 0 && <Switch bare on={on.length > 0} mixed={on.length > 0 && on.length < can.length} label={`All ${FAMILY_LABEL[family]}, ${what.toLowerCase()}`} onChange={(v) => lever.apply(lever.flipped(can, v))} onPreview={(s) => lever.preview(s ? lever.flipped(can, on.length === 0) : null)} />}
        </header>
        <ul>{shown.map((s) => <Row key={s.id} s={s} lever={lever} open={open} deeper={deeper} />)}</ul>
        {all.length > shown.length && <Button variant="bare" icon="right" onClick={() => deeper(kindOf(all.at(-1)!))}>{all.length - shown.length} more</Button>}
      </div>
    )
  }
  return (
    <section className={`landing ${family}${total > 0 ? '' : ' out'}`}>
      <span className="mark"><Icon name={ICON[family]} size={20} /></span>
      <h2>{FAMILY_LABEL[family]}</h2>
      <b className="landing-size">{k(total)}</b>
      {family === 'core' ? (
        <div className="land-group">
          <header><h3>Cannot be changed</h3></header>
          <dl>
            {[...sources].sort((a, b) => b.tokens - a.tokens).map((s) => (
              <div key={s.id}><dt>{s.scope === 'rest' ? SCOPE_LABEL.rest : 'Listed in the log'}</dt><dd>{k(s.tokens)}</dd>
                <p>{s.scope === 'rest' ? 'What was measured minus everything the log lists: Claude Code\'s own instructions and tools, and your first message.' : 'Tools and helpers that are part of Claude Code.'}</p></div>
            ))}
          </dl>
        </div>
      ) : <>{group('global')}{group('project')}{children}</>}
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
  const texts = useMemo(() => families.map(({ sources }) => spelled(sources.flatMap((s) => (s.scope === 'rest' || s.items.length === 0 ? [{ name: DIGITS, tokens: s.tokens }] : s.items)))), [families])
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
  const fixed = shown.byScope.fixed + shown.byScope.rest
  const branches = families.map(({ family, sources }, i): Branch => {
    const n = sources.reduce((m, s) => m + lever.live(s), 0)
    return { id: family, x: place.at[i] ?? 0, width: thick(n, project.start_tokens), on: n > 0, text: texts[i]! }
  })
  const list = lever.unused
  const later = hookCost(project).peak
  const off = lever.flipped(list, false)
  let say: ReactNode = <>{k(shown.after - fixed)} of it is yours to change. The other {k(fixed)} is Claude Code itself.{lever.today.saved > 0 && ` You saved ${k(lever.today.saved)} since the last session.`}</>
  const evidence = unused.length > 0 ? ` ${plural(unused.length, 'thing')} in it had no use, though ${ENOUGH} sessions or more loaded ${unused.length === 1 ? 'it' : 'them'}.` : early.length > 0 ? ` ${plural(early.length, 'thing')} had no use yet, but loaded in fewer than ${ENOUGH} sessions, so it is too early to say.` : ''
  if (waits !== 0) say = <><b className="yours">{k(Math.abs(waits))} {waits < 0 ? 'less' : 'more'}</b> than {props.one ? 'any other session here' : 'now'}{lever.next ? ', if you switch this' : props.one ? '' : ', once you apply'}.{shown.unknown > 0 && ` Plus ${plural(shown.unknown, 'thing')} not measured yet.`}</>

  return (
    <main className="strike scroll">
      <div className="strike-top" ref={root} key={project.id}>
        {place.w > 0 && <Bolt w={place.w} clear={place.clear} branches={branches} />}
        <header className="strike-head" style={{ height: HERO }}>
          <h1><b>{k(shown.after)}</b> tokens before you type</h1>
          <p className="lead" aria-live="polite">{say}{waits === 0 && evidence}</p>
          {list.length > 0 ? (
            <div className="strike-act">
              <span onPointerEnter={() => lever.preview(off)} onPointerLeave={() => lever.preview(null)}>
                <Button variant={waits === 0 ? 'primary' : 'quiet'} onClick={() => lever.apply(off)}>Switch off {list.length} unused {list.length === 1 ? 'connector' : 'connectors'}{props.one ? ' in this session' : ''}, save {k(lever.unusedTokens)}</Button>
              </span>
              {unused.length > list.length && <Button expanded={cutting} onClick={() => setCutting(!cutting)}>{cutting ? 'Back to all groups' : `See all ${unused.length} unused`}</Button>}
            </div>
          ) : <div className="strike-act">{listed.length > 0 && <Button expanded={cutting} onClick={() => setCutting(!cutting)}>{cutting ? 'Back to all groups' : `See ${plural(listed.length, 'thing')} ${unused.length > 0 ? 'with no use found' : 'not used yet'}`}</Button>}{!cutting && listed.length === 0 && <small>{lever.tools ? 'Every connector you can still switch off was used here.' : 'No connector is switched on here that this app can switch off.'}</small>}</div>}
        </header>
        {cutting && props.setup.data && (
          <>
            <div className="cut-marks" style={{ '--n': families.length } as React.CSSProperties}>{families.map(({ family, sources }) => <span key={family} className={family}><span className={`mark${sources.some((s) => lever.live(s) > 0) ? '' : ' out'}`}><Icon name={ICON[family]} size={20} /></span><b>{k(sources.reduce((n, s) => n + lever.live(s), 0))}</b></span>)}</div>
            <Cut {...props} list={listed} sure={unused.length > 0} setup={props.setup.data} />
          </>
        )}
        {!cutting && <div className="landings" style={{ '--n': families.length } as React.CSSProperties}>
          {families.map(({ family, sources }) => <Landing key={family} family={family} sources={sources} lever={lever} open={open} deeper={deeper}>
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
