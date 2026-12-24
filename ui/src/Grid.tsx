/** All projects: a board of lights. Every line is a thing that loads, every column a project. The brighter a
 *  light, the more tokens; pressing it switches that thing in that project. */
import { Fragment, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { FAMILY_LABEL, type Drafts, type Family, type Kinds, type Project, SCOPE_LABEL, type Source, flip, isOn, k, live as liveTokens, noSwitch, plural, startupSources, sum, targetOf, totals } from './model'
import { Button, Icon, type IconName, Locked, Name, Segmented, Switch } from './ui/controls'
import { short, unusedTool, useLever } from './ui/parts'
import './grid.css'

const FAMILIES: Family[] = ['tools', 'skills', 'rules', 'hooks', 'core']
const ICON: Record<Family, IconName> = { tools: 'connector', skills: 'skill', rules: 'instructions', hooks: 'hook', core: 'lock' }
interface Line { id: string; name: string; note: string; family: Family; /** The list behind a line that stands for several things. */ list: Kinds; at: (p: Project) => Source[] }

const isMemory = (s: Source) => s.items[0]?.kind === 'memory'
const listOf = (s: Source): Kinds => (s.items[0]?.kind === 'system' ? 'skill' : (s.items[0]?.kind as Kinds) ?? 'skill')
const OWN: [Family, string, Kinds][] = [['tools', 'Own MCP servers', 'mcp'], ['skills', 'Own skills and subagents', 'skill'], ['rules', 'Own instructions', 'instructions'], ['hooks', 'Own hooks', 'hook']]

/** Every source stands in exactly one line. Kind by kind; inside a kind the largest in the chosen project first, then the largest anywhere. */
export function linesOf(ps: Project[], here: Project): Line[] {
  const weight = new Map<string, { s: Source; total: number }>()
  for (const p of ps) for (const s of startupSources(p)) {
    if (s.scope !== 'global') continue
    const w = weight.get(s.id) ?? { s, total: 0 }
    w.total += s.tokens
    weight.set(s.id, w)
  }
  const draw = (id: string) => startupSources(here).find((s) => s.id === id)?.tokens ?? 0
  const all = [
    ...[...weight.values()].sort((a, b) => draw(b.s.id) - draw(a.s.id) || b.total - a.total).map(({ s }): Line => ({ id: s.id, name: short(s), note: '', family: s.family, list: listOf(s), at: (p) => startupSources(p).filter((x) => x.id === s.id) })),
    { id: 'own:memory', name: 'Memory', note: '', family: 'rules' as const, list: 'memory' as const, at: (p: Project) => startupSources(p).filter((s) => s.scope === 'project' && isMemory(s)) },
    ...OWN.map(([family, name, list]): Line => ({ id: `own:${family}`, name, note: '', family, list, at: (p) => startupSources(p).filter((s) => s.scope === 'project' && s.family === family && !isMemory(s) && !weight.has(s.id)) })),
    { id: 'rest', name: SCOPE_LABEL.rest, note: 'Measured, without a name', family: 'core' as const, list: 'skill' as const, at: (p: Project) => startupSources(p).filter((s) => s.scope === 'rest') },
    { id: 'fixed', name: 'Listed in the log', note: 'Its own tools and helpers', family: 'core' as const, list: 'skill' as const, at: (p: Project) => startupSources(p).filter((s) => s.scope === 'fixed') },
  ]
  return all.filter((l) => ps.some((p) => l.at(p).length > 0))
}

const idleTool = (ss: Source[]) => ss.length > 0 && ss.every(unusedTool)
const STEPS = [150, 500, 1000, 2000, 4000, 8000]
/** Which of seven steps of light a size gets. */
export const light = (n: number) => { const i = STEPS.findIndex((x) => n < x); return i < 0 ? STEPS.length : i }

export function Grid(props: ScreenProps & { visit: (id: string) => void }) {
  const { project, projects, names, drafts, visit, open, deeper, target } = props
  const lever = useLever(props)
  const [asking, setAsking] = useState('')
  const [order, setOrder] = useState<'new' | 'large'>('new')
  const [only, setOnly] = useState<Family | 'all'>('all')
  const lines = useMemo(() => linesOf(projects, project), [projects, project])
  // The chosen project is always the first column, so it can be compared with any other.
  const columns = useMemo(() => [project, ...projects.filter((p) => p.id !== project.id).sort((a, b) => (order === 'new' ? b.last_used - a.last_used : b.start_tokens - a.start_tokens))], [projects, project, order])

  /** Every live copy of a line, by project. */
  const feeds = (l: Line) => projects.map((p) => ({ p, ss: l.at(p) })).filter((x) => x.ss.length > 0)
  /** One choice per project, so each project still has its own setting afterwards. */
  const setLine = (l: Line, on: boolean): Drafts => feeds(l).reduce((d, { p, ss }) => flip(d, p, ss, on), drafts)
  const setCell = (p: Project, ss: Source[], on: boolean): Drafts => flip(drafts, p, ss, on)

  const each = projects.reduce((n, p) => n + totals(p, drafts).after, 0) / projects.length
  const cost = (l: Line) => feeds(l).reduce((n, { p, ss }) => n + ss.reduce((m, s) => m + (noSwitch(s) ? 0 : liveTokens(s, p, drafts)), 0), 0)
  const biggest = [...lines].filter((l) => l.family !== 'core').sort((a, b) => cost(b) - cost(a))[0]

  return (
    <main className="board-page">
      <header>
        <div>
          <h1>{projects.length === 1 ? `One project starts at ${k(each)} tokens` : `${projects.length} projects start at about ${k(each)} tokens each`}</h1>
          {biggest && cost(biggest) > 0 && <p className="lead">Press a light to switch it in that project. Most of what you can switch off is {biggest.name.replace('Your', 'your')}: {k(cost(biggest))} over {plural(feeds(biggest).length, 'project')}.</p>}
        </div>
        <div className="board-tools">
          <Segmented label="Kind" value={only} options={[{ value: 'all', label: 'All kinds' }, { value: 'tools', label: 'Connectors' }, { value: 'skills', label: 'Skills' }, { value: 'rules', label: 'Instructions' }, { value: 'hooks', label: 'Hooks' }]} onChange={setOnly} />
          <Segmented label="Order of projects" value={order} options={[{ value: 'new', label: 'Newest first' }, { value: 'large', label: 'Largest first' }]} onChange={setOrder} />
          <p className="board-key">
            <span className="ramp"><small>Few tokens</small>{[0, 1, 2, 3, 4, 5, 6].map((i) => <i key={i} className={`h${i}`} />)}<small>Many</small></span>
            <span><i className="lamp dark" />Off</span><span><i className="lamp h2 idle" />No use found</span><span><Icon name="lock" size={14} />No switch</span><span>Empty: not loaded there</span>
          </p>
        </div>
      </header>

      <div className="board-wrap"><div className="board-scroll scroll">
        <div className="board" style={{ gridTemplateColumns: `300px repeat(${columns.length}, 96px)` }}>
          <div className="corner"><span>{projects.length > 8 ? `${projects.length} projects, scroll sideways` : plural(projects.length, 'project')}</span></div>
          {columns.map((p) => {
            const t = totals(p, lever.ghost ?? drafts).after
            return (
              <button key={p.id} type="button" className={`town${p.id === project.id ? ' here' : ''}`} aria-label={`Open ${names.get(p.id)}, ${k(t)}`} onClick={() => visit(p.id)}>
                <span><Name>{names.get(p.id)!}</Name></span><b className={t !== totals(p, {}).after ? 'yours' : ''}>{k(t)}</b>
              </button>
            )
          })}
          {FAMILIES.filter((f) => only === 'all' || f === only).map((family) => {
            const of = lines.filter((l) => l.family === family)
            return of.length > 0 && (
              <Fragment key={family}>
                <h2 className={`street ${family}`}><Icon name={ICON[family]} size={18} />{FAMILY_LABEL[family]}</h2>
                {columns.map((p) => { const n = of.reduce((m, l) => m + l.at(p).reduce((x, s) => x + liveTokens(s, p, lever.ghost ?? drafts), 0), 0); return <span key={p.id} className="street-sum">{n > 0 && k(n)}</span> })}
                {of.map((l) => {
                  const all = feeds(l)
                  const fixed = l.family === 'core' || all.every(({ ss }) => ss.every(noSwitch))
                  const lit = all.filter(({ p, ss }) => ss.some((s) => isOn(s, p, drafts))).length
                  // The chosen project first, else the newest one that has it.
                  const from = all.find((x) => x.p.id === project.id) ?? all[0]!
                  const one = !l.id.startsWith('own:') && from.ss.length === 1 && (from.ss[0]!.items.length === 1 || from.ss[0]!.id.startsWith('plugin:')) ? from.ss[0]!.items[0] : undefined
                  const show = () => { if (!one) return deeper(l.list); if (from.p.id !== project.id) props.select(from.p.id); open(targetOf(one)) }
                  const marked = !!one && target !== null && target.name === targetOf(one).name && target.kind === targetOf(one).kind
                  return (
                    <Fragment key={l.id}>
                      <div className={`source${marked ? ' picked' : ''}`}>
                        {l.family === 'core' ? <span className="source-name"><b>{l.name}</b><small>{l.note}</small></span>
                          : <button type="button" className="source-name" aria-label={one ? `Open ${l.name}` : `See the list of ${l.name}`} onClick={show}><b><Name>{l.name}</Name></b><small>Loads in {plural(all.length, 'project')}, {lit === all.length ? 'on in all' : lit === 0 ? 'off in all' : `on in ${lit}`}</small></button>}
                        {fixed ? <Locked label={l.family === 'core' ? 'Fixed' : 'No switch'} /> : <Switch bare on={lit > 0} mixed={lit > 0 && lit < all.length} label={`${l.name} in all ${all.length} projects`} onChange={(v) => (all.length > 1 && !v ? setAsking(l.id) : lever.apply(setLine(l, v)))} onPreview={(s) => lever.preview(s ? setLine(l, lit === 0) : null)} />}
                      </div>
                      {asking === l.id ? (
                        <div className="ask" role="alertdialog" aria-label={`Switch ${l.name} off everywhere?`}>
                          <span>Switch {l.name} off in all {plural(all.length, 'project')}? {k(sum(all.flatMap((x) => x.ss)))} fewer tokens over their starts.</span>
                          <Button onClick={() => { lever.apply(setLine(l, false)); setAsking('') }}>Switch off in all {all.length}</Button>
                          {lit < all.length && <Button onClick={() => { lever.apply(setLine(l, true)); setAsking('') }}>Switch on in all</Button>}
                          <Button variant="bare" onClick={() => setAsking('')}>Cancel</Button>
                        </div>
                      ) : columns.map((p) => {
                        const ss = l.at(p)
                        if (ss.length === 0) return <span key={p.id} className="lamp-cell" aria-label={`${l.name} does not load in ${names.get(p.id)}`} />
                        const on = ss.some((s) => isOn(s, p, drafts))
                        const tokens = on ? ss.reduce((n, s) => n + liveTokens(s, p, drafts), 0) : sum(ss)
                        if (fixed) return <span key={p.id} className="lamp-cell fixed">{k(tokens)}</span>
                        const idle = idleTool(ss)
                        const was = ss.some((s) => isOn(s, p, {}))
                        const point = (yes: boolean) => () => lever.preview(yes ? setCell(p, ss, !on) : null)
                        return (
                          <span key={p.id} className="lamp-cell">
                            <button type="button" role="switch" aria-checked={on} aria-label={`${l.name} in ${names.get(p.id)}, ${k(tokens)}${idle ? ', no use found' : ''}`} className={`lamp ${on ? `h${light(tokens)}${idle ? ' idle' : ''}` : 'dark'}${on === was ? '' : on ? ' came' : ' went'}`}
                              onClick={() => lever.apply(setCell(p, ss, !on))} onPointerEnter={point(true)} onFocus={point(true)} onBlur={point(false)} onPointerLeave={point(false)}>{k(tokens)}</button>
                          </span>
                        )
                      })}
                    </Fragment>
                  )
                })}
              </Fragment>
            )
          })}
        </div>
      </div></div>
    </main>
  )
}
