/** One project's setup, kind by kind. Every row is a wire: the global switch on the left, this
 *  project's switch on the right. Unbroken means the project follows global; a gap means it is set here. */
import { type CSSProperties, type ReactNode, useState } from 'react'
import type { ScreenProps } from './App'
import { useSetup } from './api'
import { type Change, type Drafts, type Entry, GLOBAL, type Kinds, STATE_LABEL, type Setup, type State, type Switch as Sw, above, cost, flipOne, k, loads, ownState, pick, plural, readable, refId, refName, stateOf } from './model'
import { Button, Icon, Search, Segmented, Switch } from './ui/controls'
import './setup.css'

type Tab = Kinds | 'session' | 'history'
interface Kind { id: Tab; label: string; family: string; is: (e: Entry) => boolean; about: string }
const KINDS: Kind[] = [
  { id: 'skill', label: 'Skills', family: 'skills', is: (e) => e.kind === 'skill', about: 'Claude reads every name and description at the start, and the full text only when it uses one.' },
  { id: 'agent', label: 'Subagents', family: 'skills', is: (e) => e.kind === 'agent', about: 'Helpers Claude can start. Each adds its description at the start.' },
  { id: 'plugin', label: 'Plugins', family: 'skills', is: (e) => e.kind === 'plugin', about: 'A plugin brings its own skills, subagents, hooks and servers. One switch covers all of it.' },
  { id: 'connector', label: 'Connectors and MCP', family: 'tools', is: (e) => e.kind === 'connector' || e.kind === 'mcp', about: 'Each adds the names of its tools and its own instructions.' },
  { id: 'instructions', label: 'Instructions', family: 'rules', is: (e) => e.kind === 'instructions', about: 'CLAUDE.md and rules files. Claude follows them from the first message.' },
  { id: 'memory', label: 'Memory', family: 'rules', is: (e) => e.kind === 'memory', about: 'What Claude wrote down about this project. Every project has its own.' },
  { id: 'hook', label: 'Hooks', family: 'hooks', is: (e) => e.kind === 'hook', about: 'Scripts that run by themselves and can add text at the start, on each message or around each tool.' },
  { id: 'session', label: 'Sessions', family: 'core', is: () => false, about: 'What each session in this project started with. Point at one to see it.' },
  { id: 'history', label: 'Changes', family: 'core', is: () => false, about: 'Everything you applied, for this project and for the global setup, with a way back.' },
]
const kindOf = (t: Tab | null) => KINDS.find((x) => x.id === (t === 'mcp' ? 'connector' : t)) ?? KINDS[0]!

type Show = 'all' | 'on' | 'off' | 'own' | 'idle'
const DAY = 86_400
const now = Date.now() / 1000
const ago = (t: number) => {
  const d = Math.floor((now - t) / DAY)
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`
}
const when = (t: number) => new Date(t * 1000).toLocaleString('en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function useOf(e: Entry, sessions: number): string {
  if (e.last_used) return `last used ${ago(e.last_used)}`
  if (e.used === null) return ''
  return e.used > 0 ? `used ${plural(e.used, 'time')} here` : `no use found in ${plural(sessions, 'session')}`
}

const HOW: Record<'on' | 'name' | 'manual' | 'off', string> = { on: 'Full', name: 'Name only', manual: 'Typed only', off: 'Off' }
const HOW_TEXT: Record<'on' | 'name' | 'manual' | 'off', string> = {
  on: 'Claude sees the name and the description.',
  name: 'Claude sees the name only, so it costs less and is found less easily.',
  manual: 'Claude does not see it. You can still start it by typing its name after a slash.',
  off: 'Hidden from Claude and from the slash menu.',
}

interface Shared { setup: string; project: string; drafts: Drafts; set: (d: Drafts) => void; global: Map<string, Sw> }

/** One joined bolt while the project follows global. Set here, it snaps and the ends hang loose. */
const Bolt = ({ lit, snapped }: { lit: boolean; snapped: boolean }) => (
  <svg className={`wire${lit ? ' lit' : ''}${snapped ? ' snapped' : ''}`} viewBox="0 0 84 30" role="img" aria-label={snapped ? 'Set here, does not follow global' : 'Follows global'}>
    {snapped ? <><path d="M0 15H15L25 24" /><path className="far" d="M84 15H69L59 6" /></> : <path d="M0 15H30L48 6L38 24L54 15H84" />}
  </svg>
)

/** The two switches and the wire between them. */
function Wire({ s, name, own: belongs, setup, project, drafts, set, global }: { s: Sw; name: string; own: boolean } & Shared) {
  const on = loads(stateOf(s, setup, drafts))
  const follows = ownState(s, setup, drafts) === 'inherit'
  const waits = (id: string) => drafts[id]?.[refId(s)] !== undefined
  const g = global.get(refId(s))
  const up = loads(above(s, setup, drafts))
  const here = (
    <div className="lane-here">
      <Switch on={on} follows={!belongs && follows} label={`${name} in ${project}`} onChange={(v) => set(flipOne(drafts, setup, s, v))} />
      {waits(setup) ? <small className="set-here">Not applied yet</small> : !follows && <small className="set-here">Set here</small>}
    </div>
  )
  if (belongs) return <><div className="lane-global" /><span className="wire none" />{here}</>
  return (
    <>
      <div className="lane-global">
        {g && g.choices.length > 0 && !s.shared
          ? <Switch on={loads(stateOf(g, GLOBAL, drafts))} label={`${name} in every project that follows global`} onChange={(v) => set(flipOne(drafts, GLOBAL, g, v))} />
          : <span className="lane-word">{up ? 'On' : 'Off'}</span>}
        {waits(GLOBAL) && <small className="set-here">Not applied yet</small>}
      </div>
      <Bolt lit={up} snapped={!follows} />
      {here}
    </>
  )
}

function Row({ e, max, sessions, ...shared }: { e: Entry; max: number; sessions: number } & Shared) {
  const [open, setOpen] = useState(false)
  const { setup, drafts, set } = shared
  const s = e.switch
  const state = s ? stateOf(s, setup, drafts) : 'on'
  const waiting = s && (drafts[setup]?.[refId(s)] !== undefined || drafts[GLOBAL]?.[refId(s)] !== undefined)
  const n = cost(e.tokens, e.name, state)
  const name = readable(e.name)
  const each = e.when === 'startup' ? '' : e.when === 'message' ? 'per message' : 'per tool call'
  const text = [e.note, useOf(e, sessions)].filter(Boolean).join(', ')
  const four = s?.control === 'skill'
  const belongs = e.scope === 'project'
  const set_here = s && ownState(s, setup, drafts) !== 'inherit'
  const together = e.kind === 'hook' || e.kind === 'memory'
  return (
    <li className={`thing${loads(state) ? '' : ' off'}${waiting ? ' waiting-here' : ''}${loads(state) && s && e.used === 0 && !e.last_used ? ' idle' : ''}`}>
      <div className="thing-text"><b>{name}</b>{text && <small>{text[0]!.toUpperCase() + text.slice(1)}</small>}</div>
      <span className="thing-size">{loads(state) ? (n > 0 || e.kind !== 'hook' ? k(n) : '') : e.tokens ? <s>{k(e.tokens)}</s> : ''}{n > 0 && each && <small>{each}</small>}</span>
      <span className="thing-bar"><i style={{ width: `${n ? Math.max(1.5, (n / max) * 100) : 0}%` }} /></span>
      {s ? <Wire s={s} name={name} own={belongs} {...shared} /> : <p className="thing-why">{together ? '' : e.why}</p>}
      <span className="thing-open">{s && (four || set_here) && <Button icon="chevron" label={`More about ${name}`} expanded={open} onClick={() => setOpen(!open)} />}</span>
      {open && s && (
        <div className="thing-more">
          {four && <Segmented label={`How ${name} loads here`} value={state as keyof typeof HOW} options={(['on', 'name', 'manual', 'off'] as const).map((v) => ({ value: v, label: HOW[v] }))} onChange={(v) => set(pick(drafts, setup, s, v))} />}
          {four && <p>{HOW_TEXT[state as keyof typeof HOW]}</p>}
          {set_here && <Button icon="undo" onClick={() => set(pick(drafts, setup, s, 'inherit'))}>{belongs ? 'Remove this setting' : 'Follow global again'}</Button>}
        </div>
      )}
    </li>
  )
}

function Rows({ list, title, ...row }: { list: Entry[]; title: string; sessions: number; max: number } & Shared) {
  if (list.length === 0) return null
  const sorted = [...list].sort((a, b) => Number(b.when === 'startup') - Number(a.when === 'startup') || b.tokens - a.tokens || a.name.localeCompare(b.name))
  return (
    <>
      <li className="part"><h2>{title}</h2></li>
      {sorted.map((e, i) => <Row key={`${e.kind}:${e.switch?.key ?? e.name}:${e.note}:${i}`} e={e} {...row} />)}
    </>
  )
}

/** Hooks and memory have one switch for everything. */
const Master = ({ s, title, text, ...shared }: { s: Sw; title: string; text: string } & Shared) => (
  <li className={`thing master${loads(stateOf(s, shared.setup, shared.drafts)) ? '' : ' off'}`}>
    <div className="thing-text"><b>{title}</b><small>{text}</small></div>
    <span className="thing-size" />
    <Wire s={s} name={title} own={false} {...shared} />
    <span className="thing-open" />
  </li>
)

function Sessions({ setup }: { setup: Setup }) {
  const list = setup.sessions
  const known = list.filter((s) => s.start_tokens !== null)
  const [at, setAt] = useState('')
  if (known.length === 0) return <p className="empty">No finished session to measure yet.</p>
  const max = Math.max(...known.map((s) => s.start_tokens!))
  const chosen = known.find((s) => s.id === at) ?? known[0]!
  const missing = list.length - known.length
  return (
    <section className="sessions">
      <header><h2>{k(chosen.start_tokens!)} at the start</h2><p>{when(chosen.file_modified)}, Claude Code {chosen.claude_version ?? 'version unknown'}, log of {(chosen.file_bytes / 1e6).toFixed(1)} MB</p></header>
      <p className="scale">{k(max)}</p>
      <div className="skyline" role="group" aria-label="Start size of each session, oldest to newest">
        {[...known].reverse().map((s) => (
          <button key={s.id} type="button" aria-pressed={s === chosen} aria-label={`${when(s.file_modified)}: ${k(s.start_tokens!)}`} onClick={() => setAt(s.id)} onPointerEnter={() => setAt(s.id)} onFocus={() => setAt(s.id)}>
            <i style={{ height: `${(s.start_tokens! / max) * 100}%` }} />
          </button>
        ))}
      </div>
      <p className="ends"><span>Older</span><span>Newest</span></p>
      <p className="note">A resumed session starts higher, because it brings its old conversation along.{missing > 0 ? ` ${plural(missing, 'session')} never got a reply and ${missing === 1 ? 'is' : 'are'} left out.` : ''}</p>
    </section>
  )
}

function History({ list, busy, undo }: { list: (Change & { where: string })[]; busy: boolean; undo: (id: number) => void }) {
  if (list.length === 0) return <p className="empty">Nothing applied yet. When you apply a choice, it is listed here with a way back.</p>
  return (
    <ul className="changes">
      {list.map((c) => (
        <li key={c.id} className={c.undone ? 'undone' : ''}>
          <header><b>{c.where}</b><span>{when(c.applied_at)}, {plural(c.items.length, 'setting')}{c.undone ? ', undone' : ''}</span>{!c.undone && <Button icon="undo" disabled={busy} onClick={() => undo(c.id)}>Undo this</Button>}</header>
          <ul>{c.items.map((i) => <li key={`${i.control}:${i.key}`}><span>{refName(i)}</span><span>{STATE_LABEL[i.before]} <Icon name="right" size={13} /> <b>{STATE_LABEL[i.after]}</b></span></li>)}</ul>
        </li>
      ))}
    </ul>
  )
}

interface Props extends ScreenProps { start: Kinds | null; version: number; busy: boolean; undoApplied: (id: number) => void }
export function SetupPage({ project, projects, names, drafts, setDrafts, start, version, busy, undoApplied }: Props) {
  const [tab, setTab] = useState<Tab>(kindOf(start ?? (sessionStorage.getItem('wt-kind') as Tab | null)).id)
  const [show, setShow] = useState<Show>('all')
  const [query, setQuery] = useState('')
  const id = project.id
  const { data, error } = useSetup(id, version)
  const everywhere = useSetup(GLOBAL, version).data
  const kind = kindOf(tab)
  const name = names.get(id)!
  const go = (t: Tab) => { sessionStorage.setItem('wt-kind', t); setTab(t); setShow('all'); setQuery('') }

  const stateIn = (e: Entry, d: Drafts): State => {
    const s = e.kind === 'hook' ? data!.hooks : e.kind === 'memory' ? data!.memory : e.switch
    return s ? stateOf(s, id, d) : 'on'
  }
  const state = (e: Entry) => stateIn(e, drafts)
  const size = (list: Entry[], d: Drafts) => list.reduce((n, e) => n + (e.when === 'startup' ? cost(e.tokens, e.name, stateIn(e, d)) : 0), 0)
  const all = data?.entries ?? []
  const changes = [...(data?.history ?? []).map((c) => ({ ...c, where: name })), ...(everywhere?.history ?? []).map((c) => ({ ...c, where: 'Global setup' }))].sort((a, b) => b.id - a.id)
  const rail = KINDS.map((x) => {
    const list = all.filter(x.is)
    return { ...x, list, on: list.filter((e) => loads(state(e))).length, tokens: size(list, drafts) }
  })
  const most = Math.max(1, ...rail.map((r) => r.tokens))
  const here = rail.find((r) => r.id === kind.id)!
  const today = size(here.list, {})
  const q = query.trim().toLowerCase()
  const isIdle = (e: Entry) => e.used === 0 && !e.last_used && !!e.switch && loads(state(e))
  const match = (e: Entry) => (!q || `${e.name} ${e.note}`.toLowerCase().includes(q))
    && (show === 'all' || (show === 'on' ? loads(state(e)) : show === 'off' ? !loads(state(e)) : show === 'idle' ? isIdle(e) : !!e.switch && ownState(e.switch, id, drafts) !== 'inherit'))
  const shown = here.list.filter(match)
  const canSwitch = shown.filter((e) => e.switch)
  const anyOn = canSwitch.some((e) => loads(state(e)))
  const flipShown = () => setDrafts(canSwitch.reduce((d, e) => flipOne(d, id, e.switch!, !anyOn), drafts))
  const idle = here.list.filter(isIdle).length
  const own = here.list.filter((e) => e.switch && ownState(e.switch, id, drafts) !== 'inherit').length
  const filters: { value: Show; label: string }[] = [
    { value: 'all', label: `All ${here.list.length}` }, { value: 'on', label: `On ${here.on}` }, { value: 'off', label: `Off ${here.list.length - here.on}` },
    { value: 'own', label: `Set here ${own}` }, ...(idle ? [{ value: 'idle' as const, label: `No use found ${idle}` }] : []),
  ]
  const siblings = (kind.id === 'connector' ? data?.servers_shared_with : data?.shared_with) ?? []
  const listed = kind.id !== 'session' && kind.id !== 'history'
  const switchable = here.list.some((e) => e.switch)
  const mine = shown.filter((e) => e.scope === 'project')
  const global = new Map((everywhere ? [everywhere.hooks, everywhere.memory, ...everywhere.entries.flatMap((e) => (e.switch ? [e.switch] : []))] : []).map((s) => [refId(s), s]))
  const shared: Shared = { setup: id, project: name, drafts, set: setDrafts, global }
  const row = { ...shared, sessions: project.use_sessions, max: Math.max(1, ...here.list.map((e) => e.tokens)) }

  let body: ReactNode
  if (error && !data) body = <p className="empty">{error}</p>
  else if (!data) body = <p className="empty" aria-busy="true">Reading this setup.</p>
  else if (kind.id === 'session') body = <Sessions setup={data} />
  else if (kind.id === 'history') body = <History list={changes} busy={busy} undo={undoApplied} />
  else body = (
    <div className="wires">
      <header className="lanes">
        <p className="key"><span><Bolt lit snapped={false} />Follows global</span><span><Bolt lit snapped />Set here only</span></p>
        <span className="lane-global"><b>Global</b><small>{plural(projects.length, 'project')}</small></span>
        <span className="wire-key" />
        <span className="lane-here"><b>{name}</b><small>only here</small></span>
      </header>
      <ul>
        {kind.id === 'hook' && <Master s={data.hooks} title="All hooks" text="Claude Code can only switch them together. Off also stops hooks that protect you, hooks from plugins and your status line." {...shared} />}
        {kind.id === 'memory' && <Master s={data.memory} title="Memory" text="One switch for all of it. Off means Claude neither reads nor writes it. The files stay." {...shared} />}
        <Rows title={`Belongs to ${name}`} list={mine} {...row} />
        <Rows title="Comes from your global setup" list={shown.filter((e) => e.scope !== 'project')} {...row} />
        {shown.length === 0 && <li className="empty">{q || show !== 'all' ? 'Nothing matches.' : 'None here.'}</li>}
      </ul>
      {mine.length === 0 && !q && show === 'all' && shown.length > 0 && <p className="note">{name} has none of its own.</p>}
    </div>
  )

  return (
    <main className="setup">
      <nav className="rail" aria-label="Kinds">
        <ol>
          {rail.map((r) => (
            <li key={r.id} className={r.family} style={{ '--lit': r.tokens / most } as CSSProperties}>
              <button type="button" aria-current={r.id === kind.id} onClick={() => go(r.id)}>
                <span className="node" aria-hidden="true" />
                <b>{r.label}</b>
                <span className="rail-size">{r.id === 'session' ? data?.sessions.length ?? '' : r.id === 'history' ? (data ? changes.length : '') : k(r.tokens)}</span>
                {r.id !== 'session' && r.id !== 'history' && <small>{r.on} of {r.list.length} on</small>}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section className={`deep ${kind.family}`}>
        <header className="deep-head">
          <div>
            <h1>{kind.label} <em>in {name}</em></h1>
            <p className="lead">{kind.about}</p>
          </div>
          {listed && data && (
            <p className="deep-sum">
              <b>{k(here.tokens)}</b>
              <span>{today === here.tokens ? 'tokens at the start' : `after you apply, ${k(today)} now`}</span>
            </p>
          )}
        </header>
        {listed && siblings.length > 0 && <p className="file">Claude Code keeps one setup per repository, so {siblings.slice(0, 4).join(', ')}{siblings.length > 4 ? ` and ${siblings.length - 4} more` : ''} {siblings.length === 1 ? 'changes' : 'change'} along with {name}.</p>}
        {listed && switchable && (
          <div className="tools-row">
            <Search value={query} onChange={setQuery} label="Find by name" />
            <Segmented label="Show" value={show} options={filters} onChange={setShow} />
            {canSwitch.length > 0 && (q || show !== 'all') && <Button onClick={flipShown}>Switch {anyOn ? 'off' : 'on'} these {canSwitch.length} here</Button>}
          </div>
        )}
        <div className="deep-body">{body}</div>
      </section>
    </main>
  )
}
