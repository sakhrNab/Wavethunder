/** Changes, told the same way on every page: a setting, a text, or what a session loaded, in red and green. */
import { type ReactNode, createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { compare, useTimeline } from './api'
import { type Drafts, type Entry, type Ground, type Lane, type Net, type Project, type Ref, type Seen, type State, type Switch as Sw, type Target, type Version, GLOBAL, flipOne, forgetOne, inProject, k, loads, ownState, parseRef, readable, refId, refName, sayState, stateOf, stateWord, unset, weights } from './model'
import { iconOf, kindOf } from './kinds'
import { dayOf, daysOf, stopsOf } from './story'
import { Button, Icon, Switch } from './ui/controls'
import { Diff, type DiffRow, TextDiff } from './ui/diff'

/** What the newest logs say about everything the timeline names: its switch, where it is set, its size. */
export function known(projects: readonly Project[]) {
  const switches = new Map<string, Sw>()
  const scopes = new Map<string, string>()
  const sizes = new Map<string, number>()
  const names = new Map<string, string>()
  for (const p of projects) for (const i of p.items) {
    if (i.switch && !switches.has(i.id)) switches.set(i.id, i.switch)
    if (!names.has(i.id)) names.set(i.id, i.name)
    scopes.set(i.id, i.scope)
    if (i.when === 'startup') sizes.set(i.id, Math.max(sizes.get(i.id) ?? 0, i.tokens))
  }
  // A skill named like the plugin it comes from says its name once.
  const label = (t: Seen) => readable((names.get(t.item) ?? t.name).split('/').slice(-2).join('/')).replace(/^([^:]+):\1$/, '$1')
  const target = (t: Seen): Target => { const s = switches.get(t.item); return { kind: t.kind as Target['kind'], ref: s && s.control !== 'hooks' && s.control !== 'memory' ? refId(s) : null, name: t.name } }
  return { switches, scopes, sizes, label, target }
}
export type Known = ReturnType<typeof known>

export const NOUN: Record<string, string> = { connector: 'connector', mcp: 'MCP server', skill: 'skill', agent: 'subagent', tool: 'built-in tool', instructions: 'instructions', memory: 'memory', hook: 'hook' }

/** One thing in one project, as it is set now, with the switch to change it. */
export function NowSwitch({ t, id, info, projects, names, drafts, setDrafts, set, said }: { t: Seen; id: string; info: Known; said?: boolean } & Pick<ScreenProps, 'projects' | 'names' | 'drafts' | 'setDrafts' | 'set'>) {
  const p = projects.find((x) => x.id === id)
  const s = p && (p.items.find((i) => i.id === t.item)?.switch ?? info.switches.get(t.item))
  if (!p || !s || !s.choices.length) return said ? <small>No switch</small> : null
  const n = inProject(p, s, set)
  const waits = drafts[id]?.[refId(n)] !== undefined
  return (
    <>
      <Switch bare on={loads(stateOf(n, id, drafts))} label={`${info.label(t)} in ${names.get(id)}, now`} onChange={(v) => setDrafts(flipOne(drafts, id, n, v))} />
      {said && <small className={waits ? 'yours' : ''}>{waits ? 'Waiting' : ownState(n, id, drafts) !== 'inherit' ? 'Set here' : ''}</small>}
    </>
  )
}

type Sign = Entry['kind'] | 'limit' | 'guard'
export const KIND_OF: Record<Ref['control'], Sign> = { skill: 'skill', server: 'connector', mcpjson: 'connector', plugin: 'plugin', agent: 'agent', tool: 'tool', instructions: 'instructions', memory: 'memory', hooks: 'hook', limit: 'limit', guard: 'guard', hook: 'hook', job: 'guard' }
/** The sign of a kind, in its colour. */
export const Mark = ({ kind }: { kind: Sign }) => (kind === 'limit' || kind === 'guard' ? <span className="kind-mark core"><Icon name={kind} size={15} /></span> : <span className={`kind-mark ${kindOf(kind).family}`}><Icon name={iconOf(kind)} size={15} /></span>)

interface TurnProps extends Pick<ScreenProps, 'projects' | 'names' | 'drafts' | 'setDrafts' | 'set'> { /** The projects the line speaks of. */ ids: readonly string[]; info: Known; /** The button says what it does, where the line tells how things are and not what was done. */ plain?: boolean }
/** One thing in the projects of a line: whether it is on there now, and whether a choice for it waits. */
export const standing = (t: Seen, { ids, info, projects, drafts, set }: TurnProps) => ids.flatMap((id) => {
  const p = projects.find((x) => x.id === id)
  const s = p && (p.items.find((i) => i.id === t.item)?.switch ?? info.switches.get(t.item))
  // Hooks and memory only switch all together, so one line must never do it.
  if (!p || !s || !s.choices.length || s.control === 'hooks' || s.control === 'memory') return []
  const n = inProject(p, s, set)
  return [{ id, s: n, on: loads(stateOf(n, id, drafts)), waits: drafts[id]?.[refId(n)] !== undefined }]
})

/** Gone from what loads, but nobody switched it off: some sessions load less. `later`: it loaded again since. */
const asleep = (t: Seen, later: boolean, props: TurnProps) => { const all = standing(t, props); return !later && all.length > 0 && all.every((x) => x.on && !x.waits) }
/** Splits what is gone into what really went and what only did not load. */
export function parted(gone: readonly number[], things: readonly Seen[], later: (i: number) => boolean, props: TurnProps) {
  const quiet = gone.filter((i) => asleep(things[i]!, later(i), props))
  return { gone: gone.filter((i) => !quiet.includes(i)), quiet }
}

/** The way back for one line: Undo while things stand as the line says, Redo once a choice against it waits, else why not. */
export function turnOf(t: Seen, came: boolean, later: boolean, props: TurnProps): { why: string; act: ReactNode } {
  const { drafts, setDrafts, info, ids, names, plain } = props
  const all = standing(t, props)
  const where = ids.length === 1 ? names.get(ids[0]!) : `${ids.length} projects`
  const as = all.filter((x) => x.on === came)
  if (all.length === 0) return { why: t.kind === 'hook' || t.kind === 'memory' ? `${came ? 'goes off' : 'comes on'} only with all ${t.kind === 'hook' ? 'hooks' : 'memory'}` : 'no switch', act: null }
  if (as.length > 0) return { why: '', act: <Button {...(plain ? {} : { icon: 'undo' as const })} label={`${plain ? 'Switch' : 'Undo: switch'} ${info.label(t)} ${came ? 'off' : 'on'} in ${where}`} onClick={() => setDrafts(as.reduce((d, x) => flipOne(d, x.id, x.s, !came), drafts))}>{plain ? `Switch ${came ? 'off' : 'on'}` : 'Undo'}</Button> }
  const waits = all.filter((x) => x.waits)
  if (waits.length > 0) return { why: '', act: <><small className="yours">Waiting</small><Button icon={plain ? 'undo' : 'redo'} label={`${plain ? 'Undo' : 'Redo'}: leave ${info.label(t)} ${came ? 'on' : 'off'} in ${where}`} onClick={() => setDrafts(waits.reduce((d, x) => forgetOne(d, x.id, refId(x.s)), drafts))}>{plain ? 'Undo' : 'Redo'}</Button></> }
  return { why: came ? 'off by now' : later ? 'on again since' : 'still switched on', act: null }
}

/** The same for all lines of one stop. */
export function TurnAll({ came, gone, ...props }: { came: readonly Seen[]; gone: readonly Seen[] } & TurnProps) {
  const { drafts, setDrafts } = props
  const all = [...came.map((t) => ({ t, came: true })), ...gone.map((t) => ({ t, came: false }))].flatMap((x) => standing(x.t, props).map((y) => ({ ...y, came: x.came })))
  const as = all.filter((x) => x.on === x.came)
  const waits = all.filter((x) => x.on !== x.came && x.waits)
  const many = (list: typeof all) => new Set(list.map((x) => refId(x.s))).size
  if (many(as) > 1) return <Button icon="undo" onClick={() => setDrafts(as.reduce((d, x) => flipOne(d, x.id, x.s, !x.came), drafts))}>Undo {as.length === came.length + gone.length ? 'all ' : ''}{many(as)}</Button>
  if (many(waits) > 1) return <Button icon="redo" onClick={() => setDrafts(waits.reduce((d, x) => forgetOne(d, x.id, refId(x.s)), drafts))}>Redo {many(waits)}</Button>
  return null
}

interface ThingProps extends TurnProps { gone: readonly number[]; came: readonly number[]; things: readonly Seen[]; label: string; most: number; open: (t: Seen) => void; /** It loaded again in the newest session. */ later: (thing: number) => boolean; tag?: (thing: number, came: boolean) => string; /** The first session known: nothing changed, this is what was there. */ still?: boolean; /** What a thing weighed then, where that is not its weight now. */ weigh?: (thing: number) => number }
/** Things that came and went, the largest first. What only did not load is folded away. */
export function ThingDiff({ gone, came, things, label, most, open, later, tag, still, weigh, ...props }: ThingProps) {
  const { info } = props
  const size = weigh ?? ((i: number) => info.sizes.get(things[i]!.item) ?? 0)
  const row = (kind: DiffRow['kind']) => (i: number): DiffRow => {
    const t = things[i]!
    const on = kind === 'new'
    const { why, act } = turnOf(t, on, later(i), props)
    const note = [NOUN[t.kind], tag?.(i, on), kind === 'same' ? '' : why].filter(Boolean).join(', ')
    return { kind, size: size(i) > 0 && k(size(i)), text: <><Mark kind={t.kind as Entry['kind']} /><button type="button" onClick={() => open(t)}>{info.label(t)}</button><small>{note}</small></>, side: act }
  }
  const stood = (i: number): DiffRow => ({ ...row('same')(i), side: <NowSwitch t={things[i]!} id={props.ids[0]!} {...props} /> })
  const heavy = (list: readonly number[]) => [...list].sort((a, b) => size(b) - size(a))
  if (still) return <Diff most={most} label={label} rows={heavy(came).map(stood)} />
  const { gone: really, quiet } = parted(gone, things, later, props)
  return <Diff both most={most} label={label} rows={[...heavy(really).map(row('gone')), ...heavy(came).map(row('new'))]} calm={{ label: `${quiet.length} did not load, still switched on`, rows: heavy(quiet).map(row('same')) }} />
}

const NEWS = 7 * 86_400
export const loadedBefore = (lane: Lane, thing: number, day: number) => lane.sessions.some(([at, , on]) => at < day && on.includes(thing))
/** `again`: it had loaded here before, so it is back and not new. */
export interface News { day: number; came: boolean; again: boolean; t: Seen }
/** What came or went on the last day something changed here, for the lists of things. Older than a week is no news. */
export function useNews(project: Project, projects: readonly Project[], version: number): (e: Entry) => News | undefined {
  const { data } = useTimeline(version)
  return useMemo(() => {
    const lane = data?.projects.find((l) => l.id === project.id)
    const stop = lane && stopsOf(lane, new Set()).find((s) => s.came.length + s.gone.length > 0)
    if (!data || !stop || stop.first || stop.day < Date.now() / 1000 - NEWS) return () => undefined
    const info = known(projects)
    const list = [...stop.came.map((i) => ({ t: data.things[i]!, came: true, again: loadedBefore(lane, i, stop.day) })), ...stop.gone.map((i) => ({ t: data.things[i]!, came: false, again: false }))].map((x) => { const s = info.switches.get(x.t.item); return { ...x, day: stop.day, ref: s ? refId(s) : '' } })
    return (e: Entry) => list.find((x) => x.t.kind === e.kind && (x.t.name === e.name || (e.switch && e.kind !== 'hook' && e.kind !== 'memory' && x.ref === refId(e.switch))))
  }, [data, project, projects])
}

/** What a line about a setting has to know: what is set where, and what a thing weighs. */
const GroundOf = createContext<Ground>({ set: {}, size: () => 0, loaded: () => 0 })
export const GroundProvider = GroundOf.Provider
export const useGround = () => useContext(GroundOf)

interface Step { setup: string | null; ref: string; was: State; now: State; /** It happened, or it will. */ past: boolean; /** Said behind the name, where the lines speak of several places. */ place?: string; /** Nothing but the place is said, in the panel of the thing itself. */ bare?: boolean; act?: ReactNode }
/** One setting. A switch is one line: red when the thing goes off, green when it comes on. Two ways of loading need both. */
function settingRows({ setup, ref, was, now, past, place, bare, act }: Step, ground: Ground): DiffRow[] {
  const r = parseRef(ref)
  const up = ground.set[GLOBAL]?.find((x) => refId(x) === ref)?.state ?? 'inherit'
  const base = unset(r.control)
  const real = (s: State) => stateOf({ ...r, own: s, inherited: setup === GLOBAL || up === 'inherit' ? base : up, shared: false, choices: [] }, setup ?? GLOBAL, {})
  const [a, b] = [real(was), real(now)]
  const weight = weights(ground, setup, ref, [a, b], past)
  const shown = (n: number | undefined) => n !== undefined && k(n)
  const name = bare ? null : <><Mark kind={KIND_OF[r.control]} />{refName(r)}</>
  const at = place ? ` ${setup === GLOBAL ? 'globally' : `in ${place}`}` : ''
  const say = (words: string) => (bare ? words[0]!.toUpperCase() + words.slice(1) : <small>{words}</small>)
  const follow = ground.one ? 'like the project' : 'follows global'
  if (r.control === 'limit') {
    const word = (s: State) => `${s === 'inherit' && setup !== GLOBAL && real(s) !== 'inherit' ? `${follow}, ` : ''}${sayState(r, real(s))}${at}`
    return [{ kind: 'gone', text: <>{name}{say(word(was))}</> }, { kind: 'new', text: <>{name}{say(word(now))}</>, side: act }]
  }
  if (loads(a) !== loads(b)) {
    const on = loads(b)
    const word = b === 'manual' ? 'only when you type it' : on ? (past ? 'came on' : 'goes on') : past ? 'went off' : 'goes off'
    const more = b === 'name' ? ', name only' : on && now === 'inherit' && setup !== GLOBAL ? `, ${follow}` : !on && !weight.was && ground.size(ref) > 0 ? ', not loaded last time' : ''
    return [{ kind: on ? 'new' : 'gone', size: shown(on ? weight.now : weight.was), text: <>{name}{say(`${word}${at}${more}`)}</>, side: act }]
  }
  // The same at the start as before: then no line may carry a number, and the new one says what it is good for.
  const same = a === b
  const word = (s: State) => (s === 'inherit' ? `${ground.one ? 'Like the project' : stateWord(setup, r, s)}${setup === GLOBAL ? '' : `, ${loads(real(s)) ? 'on' : 'off'}`}` : `${stateWord(setup, r, s)}${same && setup !== GLOBAL ? ', whatever global says' : ''}`)
  return [{ kind: 'gone', size: shown(weight.was), text: <>{name}{say(`${word(was)}${at}`)}</> }, { kind: 'new', size: shown(weight.now), text: <>{name}{say(`${word(now)}${at}`)}</>, side: act }]
}

function Texts({ change, only, turned }: { change: number; only?: string | undefined; turned?: boolean | undefined }) {
  const [got, setGot] = useState<{ path: string; before: string; after: string }[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    compare(change).then((x) => { if (live) setGot(x) }).catch((e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [change])
  if (!got) return <p className="soft" aria-busy={!error}>{error || 'Reading the text.'}</p>
  return got.filter((f) => !only || f.path === only).map((f) => <div key={f.path} className="changed-file">{!only && <p className="path">{f.path}</p>}<TextDiff before={turned ? f.after : f.before} after={turned ? f.before : f.after} label={`What changed in ${f.path}`} /></div>)
}

/** What one version changed. In the panel of one item only that item is shown. `turned` shows what taking it back does. */
export function VersionDiff({ v, item, file, turned }: { v: Version; item?: string | undefined; file?: string | undefined; turned?: boolean }) {
  const ground = useGround()
  const all = item === undefined && file === undefined
  const rows = v.changes.flatMap((c) => c.items.filter((i) => all || refId(i) === item).flatMap((i) =>
    settingRows({ setup: c.setup, ref: refId(i), was: turned ? i.after : i.before, now: turned ? i.before : i.after, past: !turned, place: c.name, bare: !all }, ground)))
  return (
    <div className="changed">
      {rows.length > 0 && <Diff rows={rows} most={24} label={`What version ${v.number} changed`} />}
      {v.changes.filter((c) => c.files.some((f) => all || f.path === file)).map((c) => <Texts key={c.id} change={c.id} only={file} turned={turned} />)}
    </div>
  )
}

/** What several versions come to together. */
export const netRows = (list: readonly Net[], ground: Ground): DiffRow[] => list.flatMap((x): DiffRow[] => {
  if (!x.file) return settingRows({ setup: x.setup, ref: x.ref!, was: x.now, now: x.then, past: false, place: x.name }, ground)
  const name = (word: string) => <><Mark kind={/\/memory\//.test(x.file!) ? 'memory' : /SKILL\.md$/.test(x.file!) ? 'skill' : 'instructions'} />{x.file}<small>{word}</small></>
  return [{ kind: 'gone', text: name('your text') }, { kind: 'new', text: name('the text from then') }]
})

/** What a step from one list of choices to another changes. */
export function stepRows(from: Drafts, to: Drafts, ground: Ground, names: ReadonlyMap<string, string>): DiffRow[] {
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((setup) => {
    const [a, b] = [from[setup] ?? {}, to[setup] ?? {}]
    const file = (r: string): State => ground.set[setup]?.find((x) => refId(x) === r)?.state ?? 'inherit'
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((r) => a[r] !== b[r]).flatMap((ref) => settingRows({ setup, ref, was: a[ref] ?? file(ref), now: b[ref] ?? file(ref), past: false, place: names.get(setup) ?? 'global' }, ground))
  })
}

/** Choices that wait, as they will be written. */
export const draftRows = (setup: string, picks: Readonly<Record<string, State>>, ground: Ground, forget: (ref: string) => void, bare = false): DiffRow[] =>
  Object.entries(picks).flatMap(([ref, now]) => settingRows({
    setup, ref, now, was: ground.set[setup]?.find((x) => refId(x) === ref)?.state ?? 'inherit', past: false, bare,
    act: <Button icon="undo" label={`Undo the choice for ${refName(parseRef(ref))}`} onClick={() => forget(ref)}>Undo</Button>,
  }, ground))

const date = (t: number) => new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })
/** From when to when one thing was loaded here, as the logs of the sessions show it. */
export function SeenHere({ e, project, projects, here, version }: { e: Entry; project: Project; projects: readonly Project[]; here: string; version: number }) {
  const { data } = useTimeline(version)
  const rows = useMemo(() => {
    const lane: Lane | undefined = data?.projects.find((l) => l.id === project.id)
    if (!data || !lane) return []
    const ids = new Set(projects.flatMap((p) => p.items.filter((i) => (e.switch && e.kind !== 'hook' && e.kind !== 'memory' && i.switch ? refId(i.switch) === refId(e.switch) : i.kind === e.kind && i.name.endsWith(e.name))).map((i) => i.id)))
    const mine = data.things.flatMap((t, i) => (ids.has(t.item) || (t.kind === e.kind && t.name === e.name) ? [i] : []))
    const out: DiffRow[] = []
    let was: boolean | null = null
    for (const d of daysOf(lane)) {
      const on = mine.some((t) => d.on.has(t))
      if (on !== was && (was !== null || on)) out.push({ kind: was === null ? 'same' : on ? 'new' : 'gone', text: on ? (was === null ? 'Loaded in the first session known' : 'Came on') : 'Not loaded any more', side: d.day === dayOf(Date.now() / 1000) ? 'Today' : date(d.day) })
      was = on
    }
    return out.reverse()
  }, [data, e, project, projects])
  if (rows.length === 0) return null
  return <section className="seen-here"><h3>Seen in the session logs of {here}</h3><Diff rows={rows} most={8} label={`When ${e.name} was loaded in ${here}`} /></section>
}

/** What a list of choices holds, for one item. */
export const waitsFor = (drafts: Drafts, places: readonly string[], ref: string) => places.filter((p) => drafts[p]?.[ref] !== undefined)
