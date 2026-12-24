/** Changes, told the same way on every page: a setting, a text, or what a session loaded, in red and green. */
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { compare, useTimeline } from './api'
import { type Drafts, type Entry, GLOBAL, type Lane, type Project, type Ref, type Seen, type SetMap, type State, type Switch as Sw, type Target, type Version, type Net, STATE_LABEL, flipOne, forgetOne, inProject, k, loads, ownState, parseRef, readable, refId, refName, stateOf, stateWord } from './model'
import { iconOf, kindOf } from './kinds'
import { dayOf, daysOf } from './story'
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
  const label = (t: Seen) => readable((names.get(t.item) ?? t.name).split('/').slice(-2).join('/'))
  const target = (t: Seen): Target => { const s = switches.get(t.item); return { kind: t.kind as Target['kind'], ref: s && s.control !== 'hooks' && s.control !== 'memory' ? refId(s) : null, name: t.name } }
  return { switches, scopes, sizes, label, target }
}
export type Known = ReturnType<typeof known>

const NOUN: Record<string, string> = { connector: 'connector', mcp: 'MCP server', skill: 'skill', agent: 'subagent', instructions: 'instructions', memory: 'memory', hook: 'hook' }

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

const KIND_OF: Record<Ref['control'], Entry['kind']> = { skill: 'skill', server: 'connector', mcpjson: 'connector', plugin: 'plugin', agent: 'agent', instructions: 'instructions', memory: 'memory', hooks: 'hook' }
/** The sign of a kind, in its colour. */
const Mark = ({ kind }: { kind: Entry['kind'] }) => <span className={`kind-mark ${kindOf(kind).family}`}><Icon name={iconOf(kind)} size={15} /></span>

interface TurnProps extends Pick<ScreenProps, 'projects' | 'names' | 'drafts' | 'setDrafts' | 'set'> { /** The projects the line speaks of. */ ids: readonly string[]; info: Known }
/** One thing in the projects of a line: whether it is on there now, and whether a choice for it waits. */
const standing = (t: Seen, { ids, info, projects, drafts, set }: TurnProps) => ids.flatMap((id) => {
  const p = projects.find((x) => x.id === id)
  const s = p && (p.items.find((i) => i.id === t.item)?.switch ?? info.switches.get(t.item))
  // Hooks and memory only switch all together, so one line must never do it.
  if (!p || !s || !s.choices.length || s.control === 'hooks' || s.control === 'memory') return []
  const n = inProject(p, s, set)
  return [{ id, s: n, on: loads(stateOf(n, id, drafts)), waits: drafts[id]?.[refId(n)] !== undefined }]
})

/** The way back for one line: Undo while things stand as the line says, Redo once a choice against it waits. */
export function Turn({ t, came, ...props }: { t: Seen; came: boolean } & TurnProps) {
  const { drafts, setDrafts, info, ids, names } = props
  const all = standing(t, props)
  const where = ids.length === 1 ? names.get(ids[0]!) : `${ids.length} projects`
  const as = all.filter((x) => x.on === came)
  if (all.length === 0) return <small>{t.kind === 'hook' ? 'Only with all hooks' : t.kind === 'memory' ? 'Only with all memory' : 'No switch'}</small>
  if (as.length > 0) return <Button icon="undo" label={`Undo: switch ${info.label(t)} ${came ? 'off' : 'on'} in ${where}`} onClick={() => setDrafts(as.reduce((d, x) => flipOne(d, x.id, x.s, !came), drafts))}>Undo</Button>
  const waits = all.filter((x) => x.waits)
  if (waits.length > 0) return <><small className="yours">Waiting</small><Button icon="redo" label={`Redo: leave ${info.label(t)} ${came ? 'on' : 'off'} in ${where}`} onClick={() => setDrafts(waits.reduce((d, x) => forgetOne(d, x.id, refId(x.s)), drafts))}>Redo</Button></>
  return <small>{came ? 'Off by now' : 'Still switched on'}</small>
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

/** Things that came and went, the largest first. */
export function thingRows(gone: readonly number[], came: readonly number[], things: readonly Seen[], info: Known, open: (t: Seen) => void, side: (t: Seen, came: boolean) => ReactNode, tag?: (thing: number, came: boolean) => string): DiffRow[] {
  const row = (kind: 'gone' | 'new') => (i: number): DiffRow => {
    const t = things[i]!
    const n = info.sizes.get(t.item) ?? 0
    const more = tag?.(i, kind === 'new')
    return { kind, text: <><Mark kind={t.kind as Entry['kind']} /><button type="button" onClick={() => open(t)}>{info.label(t)}</button><small>{NOUN[t.kind]}{more && `, ${more}`}</small></>, side: <>{n > 0 && <span className="row-size">{k(n)}</span>}<span className="row-turn">{side(t, kind === 'new')}</span></> }
  }
  const heavy = (list: readonly number[]) => [...list].sort((a, b) => (info.sizes.get(things[b]!.item) ?? 0) - (info.sizes.get(things[a]!.item) ?? 0))
  return [...heavy(gone).map(row('gone')), ...heavy(came).map(row('new'))]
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
  const all = item === undefined && file === undefined
  const rows = v.changes.flatMap((c) => c.items.filter((i) => all || refId(i) === item).flatMap((i): DiffRow[] => {
    const name = <><Mark kind={KIND_OF[i.control]} />{refName(i)}<small>{c.setup === GLOBAL ? 'Global setup' : c.name}</small></>
    return [{ kind: 'gone', text: name, side: stateWord(c.setup, turned ? i.after : i.before) }, { kind: 'new', text: name, side: stateWord(c.setup, turned ? i.before : i.after) }]
  }))
  return (
    <div className="changed">
      {rows.length > 0 && <Diff rows={rows} most={24} label={`What version ${v.number} changed`} />}
      {v.changes.filter((c) => c.files.some((f) => all || f.path === file)).map((c) => <Texts key={c.id} change={c.id} only={file} turned={turned} />)}
    </div>
  )
}

/** What several versions come to together. */
export const netRows = (list: readonly Net[]): DiffRow[] => list.flatMap((x): DiffRow[] => {
  const text = <><Mark kind={x.file ? (/\/memory\//.test(x.file) ? 'memory' : /SKILL\.md$/.test(x.file) ? 'skill' : 'instructions') : KIND_OF[parseRef(x.ref!).control]} />{x.file ?? refName(parseRef(x.ref!))}<small>{x.setup === GLOBAL ? 'Global setup' : x.name}</small></>
  return [{ kind: 'gone', text, side: x.file ? 'Your text' : stateWord(x.setup, x.now) }, { kind: 'new', text, side: x.file ? 'The text from then' : stateWord(x.setup, x.then) }]
})

/** What a step from one list of choices to another changes. */
export function stepRows(from: Drafts, to: Drafts, set: SetMap): DiffRow[] {
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((setup) => {
    const [a, b] = [from[setup] ?? {}, to[setup] ?? {}]
    const refs = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((r) => a[r] !== b[r])
    const file = (r: string): State => set[setup]?.find((x) => refId(x) === r)?.state ?? 'inherit'
    return draftRows(setup, Object.fromEntries(refs.map((r) => [r, b[r] ?? file(r)])), { ...set, [setup]: refs.map((r) => ({ ...parseRef(r), state: a[r] ?? file(r) })) }, parseRef)
  })
}

/** Choices that wait, as they will be written. */
export function draftRows(setup: string, picks: Readonly<Record<string, State>>, set: SetMap, parse: (id: string) => Ref, forget?: (ref: string) => void): DiffRow[] {
  return Object.entries(picks).flatMap(([ref, now]): DiffRow[] => {
    const was = set[setup]?.find((x) => refId(x) === ref)?.state ?? 'inherit'
    const { control } = parse(ref)
    const name = <><Mark kind={KIND_OF[control]} />{refName(parse(ref))}</>
    const up = set[GLOBAL]?.find((x) => refId(x) === ref)?.state ?? 'inherit'
    /** What following global comes to, so a line never leaves open whether the thing is on. */
    const word = (s: State) => (s === 'inherit' && setup !== GLOBAL ? `${STATE_LABEL[up === 'inherit' ? (control === 'plugin' ? 'off' : 'on') : up]}, follows global` : stateWord(setup, s))
    return [
      { kind: 'gone', text: name, side: word(was) },
      { kind: 'new', text: name, side: <>{word(now)}{forget && <Button variant="bare" icon="undo" label="Forget this choice" onClick={() => forget(ref)} />}</> },
    ]
  })
}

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
      if (on !== was && (was !== null || on)) out.push({ kind: on ? 'new' : 'gone', text: on ? (was === null ? 'Loaded in the first session known' : 'Came on') : 'Not loaded any more', side: d.day === dayOf(Date.now() / 1000) ? 'Today' : date(d.day) })
      was = on
    }
    return out.reverse()
  }, [data, e, project, projects])
  if (rows.length === 0) return null
  return <section className="seen-here"><h3>Seen in the session logs of {here}</h3><Diff rows={rows} most={8} label={`When ${e.name} was loaded in ${here}`} /></section>
}

/** What a list of choices holds, for one item. */
export const waitsFor = (drafts: Drafts, places: readonly string[], ref: string) => places.filter((p) => drafts[p]?.[ref] !== undefined)
