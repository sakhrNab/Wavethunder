/** All projects: a board of lights. Every line is a thing that loads, every column a project. The brighter a
 *  light, the more tokens; pressing it switches that thing in that project. */
import { Fragment, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { ENOUGH, FAMILY_LABEL, type Drafts, type Family, type Kinds, type Part, type Project, SCOPE_LABEL, partOf, type Source, type Switch as Sw, flip, flipOne, inProject, isOn, k, live as liveTokens, loads, noSwitch, plural, refId, startupSources, stateOf, sum, targetOf, unusedTool, totals } from './model'
import { Button, Icon, type IconName, Locked, Name, Segmented, Switch } from './ui/controls'
import { short, useLever } from './ui/parts'
import './grid.css'

const FAMILIES: Family[] = ['tools', 'skills', 'rules', 'hooks', 'core']
const ICON: Record<Family, IconName> = { tools: 'connector', skills: 'skill', rules: 'instructions', hooks: 'hook', core: 'tool' }
interface Line { id: string; name: string; note: string; family: Family; /** The list behind a line that stands for several things. */ list: Kinds; /** The part of that list it stands for. */ part?: Part | undefined; at: (p: Project) => Source[]; /** The one switch behind a global line, and what it weighs where it loads. */ sw?: Sw | undefined; size?: number }

const isMemory = (s: Source) => s.items[0]?.kind === 'memory'
const listOf = (s: Source): Kinds => (s.items[0]?.kind === 'system' ? 'skill' : (s.items[0]?.kind as Kinds) ?? 'skill')
const OWN: [Family, string, Kinds][] = [['tools', 'Own MCP servers', 'mcp'], ['skills', 'Own skills and subagents', 'skill'], ['rules', 'Own instructions', 'instructions'], ['hooks', 'Own hooks', 'hook']]

const single = (s: Source) => { const w = s.items[0]?.switch; return w && w.choices.length > 0 && s.items.every((i) => i.switch && refId(i.switch) === refId(w)) ? w : undefined }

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
    ...[...weight.values()].sort((a, b) => draw(b.s.id) - draw(a.s.id) || b.total - a.total).map(({ s }): Line => ({ id: s.id, name: short(s), note: '', family: s.family, list: listOf(s), part: s.items[0] && partOf(s.items[0]), at: (p) => startupSources(p).filter((x) => x.id === s.id), sw: single(s), size: s.tokens })),
    { id: 'own:memory', name: 'Memory', note: '', family: 'rules' as const, list: 'memory' as const, at: (p: Project) => startupSources(p).filter((s) => s.scope === 'project' && isMemory(s)) },
    ...OWN.map(([family, name, list]): Line => ({ id: `own:${family}`, name, note: '', family, list, part: 'project', at: (p) => startupSources(p).filter((s) => s.scope === 'project' && s.family === family && !isMemory(s) && !weight.has(s.id)) })),
    { id: 'rest', name: SCOPE_LABEL.rest, note: 'With the date, your folder and reminders', family: 'core' as const, list: 'skill' as const, at: (p: Project) => startupSources(p).filter((s) => s.scope === 'rest') },
    { id: 'fixed', name: 'What Claude Code needs', note: 'Its instructions, and tools for your files', family: 'core' as const, list: 'skill' as const, at: (p: Project) => startupSources(p).filter((s) => s.scope === 'fixed') },
  ]
  return all.filter((l) => ps.some((p) => l.at(p).length > 0))
}

/** Lines nobody can switch. */
const still = (l: Line) => l.id === 'rest' || l.id === 'fixed'
const idleTool = (ss: Source[]) => ss.length > 0 && ss.every(unusedTool)
const STEPS = [150, 500, 1000, 2000, 4000, 8000]
/** Which of seven steps of light a size gets. */
export const light = (n: number) => { const i = STEPS.findIndex((x) => n < x); return i < 0 ? STEPS.length : i }

export function Grid(props: ScreenProps & { visit: (id: string) => void }) {
  const { project, projects, names, drafts, visit, open, deeper, target, set } = props
  const lever = useLever(props)
  const [asking, setAsking] = useState('')
  const [order, setOrder] = useState<'new' | 'large'>('new')
  const [only, setOnly] = useState<Family | 'all'>('all')
  const lines = useMemo(() => linesOf(projects, project), [projects, project])
  // The chosen project is always the first column, so it can be compared with any other.
  const columns = useMemo(() => [project, ...projects.filter((p) => p.id !== project.id).sort((a, b) => (order === 'new' ? b.last_used - a.last_used : b.start_tokens - a.start_tokens))], [projects, project, order])

  /** Every live copy of a line, by project. */
  const feeds = (l: Line) => projects.map((p) => ({ p, ss: l.at(p) })).filter((x) => x.ss.length > 0)
  /** Switched off in that project itself, so its sessions do not load it and the log does not name it. */
  const outOf = (l: Line, p: Project): Sw | undefined => { const n = l.sw && l.at(p).length === 0 ? inProject(p, l.sw, set) : undefined; return n && n.own !== 'inherit' && !loads(stateOf(n, p.id, {})) ? n : undefined }
  /** One choice per project, so each project still has its own setting afterwards. */
  const setLine = (l: Line, on: boolean): Drafts => projects.reduce((d, p) => { const n = outOf(l, p); return n ? flipOne(d, p.id, n, on) : d }, feeds(l).reduce((d, { p, ss }) => flip(d, p, ss, on), drafts))
  const setCell = (p: Project, ss: Source[], on: boolean): Drafts => flip(drafts, p, ss, on)

  /** The title and its sentence speak of the kind that is shown. */
  const seen = lines.filter((l) => only === 'all' || l.family === only)
  const each = projects.reduce((n, p) => n + (only === 'all' ? totals(p, drafts).after : seen.reduce((m, l) => m + l.at(p).reduce((x, s) => x + liveTokens(s, p, drafts), 0), 0)), 0) / projects.length
  const cost = (l: Line) => feeds(l).reduce((n, { p, ss }) => n + ss.reduce((m, s) => m + (noSwitch(s) ? 0 : liveTokens(s, p, drafts)), 0), 0)
  const biggest = seen.filter((l) => !still(l)).sort((a, b) => cost(b) - cost(a))[0]

  return (
    <main className="board-page">
      <header>
        <div>
          <h1>{only !== 'all' ? `${FAMILY_LABEL[only]}: about ${k(each)} tokens ${projects.length === 1 ? 'in one project' : `in each of ${projects.length} projects`}` : projects.length === 1 ? `One project starts at ${k(each)} tokens` : `${projects.length} projects start at about ${k(each)} tokens each`}</h1>
          {(!biggest || cost(biggest) === 0) && only !== 'all' && <p className="lead">Nothing in it can be switched off one by one.</p>}
          {biggest && cost(biggest) > 0 && <p className="lead">Press a light to switch it in that project. The most you can switch off{only === 'all' ? '' : ' here'} is {biggest.name.replace('Your', 'your')}: {k(cost(biggest))} over {plural(feeds(biggest).length, 'project')}.</p>}
        </div>
        <div className="board-tools">
          <Segmented label="Kind" value={only} options={[{ value: 'all', label: 'All kinds' }, { value: 'tools', label: 'Connectors' }, { value: 'skills', label: 'Skills' }, { value: 'rules', label: 'Instructions' }, { value: 'hooks', label: 'Hooks' }, { value: 'core', label: 'Claude Code' }]} onChange={setOnly} />
          <Segmented label="Order of projects" value={order} options={[{ value: 'new', label: 'Newest first' }, { value: 'large', label: 'Largest first' }]} onChange={setOrder} />
          <p className="board-key">
            <span className="ramp"><small>Few tokens</small>{[0, 1, 2, 3, 4, 5, 6].map((i) => <i key={i} className={`h${i}`} />)}<small>Many</small></span>
            <span><i className="lamp dark" />Off</span><span><i className="lamp h2 idle" />No use in {ENOUGH} sessions or more</span><span><Icon name="lock" size={14} />Cannot be switched</span><span>Empty: not loaded there</span>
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
                  const fixed = still(l) || all.every(({ ss }) => ss.every(noSwitch))
                  const out = projects.flatMap((p) => { const n = outOf(l, p); return n ? [{ p, n }] : [] })
                  const many = all.length + out.length
                  const lit = all.filter(({ p, ss }) => ss.some((s) => isOn(s, p, drafts))).length + out.filter(({ p, n }) => loads(stateOf(n, p.id, drafts))).length
                  // The chosen project first, else the newest one that has it.
                  const from = all.find((x) => x.p.id === project.id) ?? all[0]!
                  const one = !l.id.startsWith('own:') && from.ss.length === 1 && (from.ss[0]!.items.length === 1 || from.ss[0]!.id.startsWith('plugin:')) ? from.ss[0]!.items[0] : undefined
                  const show = () => { if (from.p.id !== project.id) props.select(from.p.id); if (one) open(targetOf(one)); else deeper(l.list, l.part) }
                  const marked = !!one && target !== null && target.name === targetOf(one).name && target.kind === targetOf(one).kind
                  return (
                    <Fragment key={l.id}>
                      <div className={`source${marked ? ' picked' : ''}`}>
                        {still(l) ? <span className="source-name"><b>{l.name}</b><small>{l.note}</small></span>
                          : <button type="button" className="source-name" aria-label={one ? `Open ${l.name}` : `See the list of ${l.name}`} onClick={show}><b><Name>{l.name}</Name></b><small>{plural(many, 'project')}, {many === 1 ? (lit ? 'on' : 'off') : lit === many ? 'all on' : lit === 0 ? 'all off' : `on in ${lit}`}</small></button>}
                        {fixed ? <Locked label={still(l) ? 'Has to stay' : 'No switch'} /> : <Switch bare on={lit > 0} mixed={lit > 0 && lit < many} label={`${l.name} in all ${many} projects`} onChange={(v) => (many > 1 && !v ? setAsking(l.id) : lever.apply(setLine(l, v)))} onPreview={(s) => lever.preview(s ? setLine(l, lit === 0) : null)} />}
                      </div>
                      {asking === l.id ? (
                        <div className="ask" role="alertdialog" aria-label={`Switch ${l.name} off everywhere?`}>
                          <span>Switch {l.name} off in all {plural(many, 'project')}? {k(sum(all.flatMap((x) => x.ss)))} fewer tokens over their starts.</span>
                          <Button onClick={() => { lever.apply(setLine(l, false)); setAsking('') }}>Switch off in all {many}</Button>
                          {lit < many && <Button onClick={() => { lever.apply(setLine(l, true)); setAsking('') }}>Switch on in all</Button>}
                          <Button variant="bare" onClick={() => setAsking('')}>Cancel</Button>
                        </div>
                      ) : columns.map((p) => {
                        const ss = l.at(p)
                        const cell = (on: boolean, was: boolean, tokens: number, idle: boolean, next: Drafts) => {
                          const point = (yes: boolean) => () => lever.preview(yes ? next : null)
                          return (
                            <span key={p.id} className="lamp-cell">
                              <button type="button" role="switch" aria-checked={on} aria-label={`${l.name} in ${names.get(p.id)}, ${k(tokens)}${idle ? ', no use found' : ''}`} className={`lamp ${on ? `h${light(tokens)}${idle ? ' idle' : ''}` : 'dark'}${on === was ? '' : on ? ' came' : ' went'}`}
                                onClick={() => lever.apply(next)} onPointerEnter={point(true)} onFocus={point(true)} onBlur={point(false)} onPointerLeave={point(false)}>{k(tokens)}</button>
                            </span>
                          )
                        }
                        const n = outOf(l, p)
                        if (n) { const on = loads(stateOf(n, p.id, drafts)); return cell(on, false, l.size ?? 0, false, flipOne(drafts, p.id, n, !on)) }
                        if (ss.length === 0) return <span key={p.id} className="lamp-cell" aria-label={`${l.name} does not load in ${names.get(p.id)}`} />
                        const on = ss.some((s) => isOn(s, p, drafts))
                        const tokens = on ? ss.reduce((n, s) => n + liveTokens(s, p, drafts), 0) : sum(ss)
                        if (fixed) return <span key={p.id} className="lamp-cell fixed">{k(tokens)}</span>
                        return cell(on, ss.some((s) => isOn(s, p, {})), tokens, idleTool(ss), setCell(p, ss, !on))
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
