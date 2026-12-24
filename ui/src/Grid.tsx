/** All projects: a breaker board. Every source is a line, every project a district it feeds. */
import { Fragment, useEffect, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { FAMILY_LABEL, SCOPE_LABEL, type Drafts, type Project, type Source, flip, isOn, k, live as liveTokens, noSwitch, plural, sourcesOf, startupSources, sum, targetOf, totals } from './model'
import { Button, Icon, Locked, Mini, Switch } from './ui/controls'
import { PreviewLine, ScopeBar, SourceList, UnusedAction, hookText, useLever } from './ui/parts'
import './grid.css'

const WIDE = '(min-width: 1240px)'
function useColumns(): number {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches)
  useEffect(() => {
    const m = matchMedia(WIDE)
    const change = () => setWide(m.matches)
    m.addEventListener('change', change)
    return () => m.removeEventListener('change', change)
  }, [])
  return wide ? 7 : 5
}
/** Kinds that each project has its own copy of share one line. */
const MEMORY = 'own:memory'
const OTHER = 'own:other'
interface Line { id: string; name: string; note: string; family: Source['family']; at: (p: Project) => Source[] }

const isMemory = (s: Source) => s.items[0]?.kind === 'memory'

const short = (s: Source) => (s.family === 'rules' ? s.name.split('/').at(-1)! : s.name)

/** Largest draw in the chosen project first, then the largest anywhere. */
function linesOf(ps: Project[], here: Project): Line[] {
  const weight = new Map<string, { s: Source; total: number }>()
  for (const p of ps) {
    for (const s of startupSources(p)) {
      if (s.scope !== 'global') continue
      const w = weight.get(s.id) ?? { s, total: 0 }
      w.total += s.tokens
      weight.set(s.id, w)
    }
  }
  const draw = (id: string) => startupSources(here).find((s) => s.id === id)?.tokens ?? 0
  const global = [...weight.values()].sort((a, b) => draw(b.s.id) - draw(a.s.id) || b.total - a.total).map(({ s }): Line => ({
    id: s.id, name: short(s), note: 'Global', family: s.family,
    at: (p) => startupSources(p).filter((x) => x.id === s.id),
  }))
  const own = (memory: boolean) => (p: Project) => startupSources(p).filter((s) => s.scope === 'project' && isMemory(s) === memory)
  return [
    ...global,
    { id: MEMORY, name: 'Memory', note: 'Own copy', family: 'rules', at: own(true) },
    { id: OTHER, name: 'Project files, skills and MCP', note: 'Own copy', family: 'skills', at: own(false) },
    { id: 'fixed', name: FAMILY_LABEL.core, note: 'In every project', family: 'core', at: (p) => startupSources(p).filter((s) => s.scope === 'fixed') },
    { id: 'rest', name: SCOPE_LABEL.rest, note: 'Measured, not in the log', family: 'core', at: (p) => startupSources(p).filter((s) => s.scope === 'rest') },
  ]
}

const idleTool = (ss: Source[]) => ss.length > 0 && ss.every((s) => s.family === 'tools' && s.used === 0 && !noSwitch(s))

export function Grid(props: ScreenProps) {
  const { project, projects, names, drafts, select, open, target } = props
  const lever = useLever(props)
  const columns = useColumns()
  const [page, setPage] = useState(0)
  const [picked, setPicked] = useState('')
  const [asking, setAsking] = useState('')
  const lines = useMemo(() => linesOf(projects, project), [projects, project])
  const ranked = useMemo(() => [...projects].sort((a, b) => b.last_used - a.last_used), [projects])
  const pages = Math.ceil((ranked.length - 1) / (columns - 1))
  // The chosen project is always the first district, so the headline and the board agree.
  const shown = [project, ...ranked.filter((p) => p.id !== project.id).slice(page * (columns - 1), (page + 1) * (columns - 1))]
  const line = lines.find((l) => l.id === picked)
  const detail = line ? line.at(project) : lever.unused.length ? lever.unused : startupSources(project)
  const repeat = sourcesOf(project).filter((s) => s.when !== 'startup')

  /** Every live copy of a line, by project. */
  const feeds = (l: Line) => projects.map((p) => ({ p, ss: l.at(p) })).filter((x) => x.ss.length > 0)
  /** One choice per project, so each project still has its own setting afterwards. */
  const setLine = (l: Line, on: boolean): Drafts => feeds(l).reduce((d, { p, ss }) => flip(d, p, ss, on), drafts)
  const setCell = (p: Project, ss: Source[], on: boolean): Drafts => flip(drafts, p, ss, on)

  const each = projects.reduce((n, p) => n + totals(p, drafts).after, 0) / projects.length
  const cost = (l: Line) => feeds(l).reduce((n, { p, ss }) => n + ss.reduce((m, s) => m + (noSwitch(s) ? 0 : liveTokens(s, p, drafts)), 0), 0)
  const biggest = [...lines].sort((a, b) => cost(b) - cost(a))[0]!

  return (
    <main className="grid-look">
      <header className="tell">
        <div>
          <h1>{plural(projects.length, 'project')}, about <em>{k(each)} tokens</em> each before you type</h1>
          <p className="lead">Most of what you can switch off is {biggest.name.replace('Your', 'your')}: {k(cost(biggest))} over {plural(feeds(biggest).length, 'project')}.</p>
        </div>
        <UnusedAction lever={lever} project={project} />
      </header>

      <div className="board-wrap">
        <div className="board" style={{ gridTemplateColumns: `250px repeat(${shown.length}, minmax(0, 1fr))` }}>
          <div className="corner">
            <span>These switches set all {projects.length}, one by one</span>
            <Button icon="left" label="Newer projects" disabled={page === 0} onClick={() => setPage(page - 1)} />
            <Button icon="right" label="Older projects" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} />
          </div>
          {shown.map((p) => {
            const t = totals(p, lever.ghost ?? drafts)
            const changed = t.after !== totals(p, drafts).after
            return (
              <button key={p.id} type="button" className={`district${p.id === project.id ? ' here' : ''}`} aria-pressed={p.id === project.id} onClick={() => { select(p.id); setPage(0) }}>
                <span>{names.get(p.id)}</span><b className={changed ? 'would' : ''}>{k(t.after)}</b>
              </button>
            )
          })}
          {lines.map((l) => {
            const all = feeds(l)
            const anyOn = all.some(({ p, ss }) => ss.some((s) => isOn(s, p, drafts)))
            const fixed = l.family === 'core' || all.every(({ ss }) => ss.every(noSwitch))
            const live = all.filter(({ p, ss }) => ss.some((s) => isOn(s, p, drafts))).length
            // The chosen project first, else the newest one that has it.
            const from = all.find((x) => x.p.id === project.id) ?? all[0]
            const one = l.family !== 'core' && from && from.ss.length === 1 && (from.ss[0]!.items.length === 1 || from.ss[0]!.id.startsWith('plugin:')) ? from.ss[0]!.items[0] : undefined
            const show = () => {
              if (!one) return setPicked(picked === l.id ? '' : l.id)
              if (from!.p.id !== project.id) { select(from!.p.id); setPage(0) }
              open(targetOf(one))
            }
            const marked = one ? target !== null && target.name === targetOf(one).name && target.kind === targetOf(one).kind : picked === l.id
            return (
              <Fragment key={l.id}>
                <div className={`feeder ${l.family}${marked ? ' picked' : ''}`}>
                  <button type="button" className="feeder-name" aria-pressed={marked} aria-label={one ? `Edit ${l.name}` : `Show ${l.name}`} onClick={show}><b>{l.name}<Icon name={one ? 'edit' : 'right'} size={13} /></b><small>{l.family === 'core' ? l.note : `On in ${live} of ${plural(all.length, 'project')}`}</small></button>
                  {fixed ? <Locked label={l.family === 'core' ? 'Fixed' : 'No switch'} /> : <Switch on={anyOn} label={`${l.name} in all ${all.length} projects`} onChange={(v) => (all.length > 1 && !v ? setAsking(l.id) : lever.apply(setLine(l, v)))} onPreview={(s) => lever.preview(s ? setLine(l, !anyOn) : null)} />}
                </div>
                {asking === l.id ? (
                  <div className="ask" role="alertdialog" aria-label={`Switch ${l.name} off everywhere?`}>
                    <span>Switch {l.name} off in all {plural(all.length, 'project')}? {k(sum(all.flatMap((x) => x.ss)))} fewer tokens across their starts. Each project gets its own setting.</span>
                    <Button variant="primary" onClick={() => { lever.apply(setLine(l, false)); setAsking('') }}>Switch off in all {all.length}</Button>
                    <Button onClick={() => setAsking('')}>Keep it on</Button>
                  </div>
                ) : shown.map((p) => {
                  const ss = l.at(p)
                  const here = p.id === project.id ? ' here' : ''
                  if (ss.length === 0) return <span key={p.id} className={`cell none${here}`} aria-label={`${l.name} does not load in ${names.get(p.id)}`} />
                  const on = ss.some((s) => isOn(s, p, drafts))
                  const idle = idleTool(ss)
                  const tokens = on ? ss.reduce((n, s) => n + liveTokens(s, p, drafts), 0) : sum(ss)
                  const body = <>{fixed ? <Icon name="lock" size={14} /> : <Mini on={on} />}<span className="cell-size">{k(tokens)}</span></>
                  if (fixed) return <span key={p.id} className={`cell ${l.family} fixed${here}`}>{body}</span>
                  return (
                    <button key={p.id} type="button" role="switch" aria-checked={on} aria-label={`${l.name} in ${names.get(p.id)}, ${k(tokens)}${idle ? ', no use found' : ''}`}
                      className={`cell ${l.family}${on ? (idle ? ' idle' : ' live') : ' cut'}${here}`} onClick={() => lever.apply(setCell(p, ss, !on))}
                      onPointerEnter={() => lever.preview(setCell(p, ss, !on))} onFocus={() => lever.preview(setCell(p, ss, !on))} onBlur={() => lever.preview(null)} onPointerLeave={() => lever.preview(null)}>
                      {body}
                    </button>
                  )
                })}
              </Fragment>
            )
          })}
        </div>
      </div>

      <aside className="panel">
        <ScopeBar lever={lever} />
        <PreviewLine lever={lever} />
        <div className="legend"><span><Mini on />On, and its tokens</span><span><Mini on={false} />Off</span><span className="k-idle">Orange: no use found</span><span>Empty: does not load</span></div>
        <div className="inside">
          <h2>{line ? `${line.name}, here` : lever.unused.length ? 'No use found here' : 'Everything here'}</h2>
          {detail.length > 0 ? <SourceList key={line?.id ?? 'idle'} sources={detail} project={project} lever={lever} /> : <p className="lead">This does not load in {names.get(project.id)}.</p>}
          {repeat.length > 0 && (
            <>
              <h2>Hooks after the start</h2>
              <p className="lead">{hookText(project)}.</p>
              <SourceList sources={repeat} project={project} lever={lever} />
            </>
          )}
        </div>
      </aside>
    </main>
  )
}
