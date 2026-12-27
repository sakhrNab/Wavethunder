/** One kind of thing in one project: the list by weight, the picked one open beside it. */
import { type ReactNode, useState } from 'react'
import type { ScreenProps } from './App'
import { type News, useGround, useNews } from './Changes'
import { type Kind, ago, entriesOf, sizeOf, stateIn as stateOfEntry, switchesOf } from './kinds'
import { type Drafts, type Entry, GLOBAL, type Part, type Setup, TOOL_SAYS, partName, partOf, type Switch as Sw, type Target, cost, flipOne, forgetOne, k, loads, ownState, plural, refId, sayState, spelled, stateOf, titleOf, ENOUGH, noUse } from './model'
import { Sessions } from './Sessions'
import { Button, Icon, Locked, Name, Search, Segmented, Switch, useWide } from './ui/controls'
import { Swap } from './ui/diff'
import { Limb } from './ui/limb'
import { hookCost } from './ui/parts'
import { Pile } from './ui/pile'
import { Reading } from './ui/reading'
import './setup.css'

type Show = 'all' | 'off' | 'own' | 'idle' | 'waits'
function useOf(e: Entry, seen: number): string {
  if (e.last_used) return `Last used ${ago(e.last_used)}`
  if (e.used === null) return ''
  return e.used > 0 ? `Used ${plural(e.used, 'time')} here` : noUse(seen)
}

const ACCOUNT = 'From your claude.ai account'
/** The parts of a list, as its first row of choices names them. */
const PART: Record<Part, string> = { project: 'This project', global: 'Global', builtin: 'Built in', account: 'Your account', app: 'From an app' }
/** The same in a sentence that counts them: 18 built-in skills. */
const counted = (word: string, part: Part) => ({ project: `${word} of this project`, global: `global ${word}`, builtin: `built-in ${word}`, account: `${word} of your account`, app: `${word} from an app` })[part]
const dayText = (t: number) => (new Date(t * 1000).toDateString() === new Date().toDateString() ? 'today' : `on ${new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })}`)

/** Facts in one line. One that ends as a sentence is not followed by a comma. */
const joined = (list: readonly string[]) => list.map((t, i) => (i === 0 || list[i - 1]!.endsWith('.') ? t[0]!.toUpperCase() + t.slice(1) : t)).map((t, i) => [t, i === 0 ? '' : list[i - 1]!.endsWith('.') ? ' ' : ', '] as const)
/** What is worth saying beside the name: not what the group or the column already says. */
const noteOf = (e: Entry): string => {
  if (e.kind === 'tool') return TOOL_SAYS[e.name] ?? ''
  if (e.kind === 'memory' || e.builtin || e.note === 'Seen in your sessions' || e.note === ACCOUNT) return ''
  const t = e.note.replace(/, from your global settings$/, '')
  if (e.kind === 'hook') return t.replace(/^(At the start|On each message)/, '').replace(/^, /, '').replace(/^ ?\((.*?)\)/, (_, w: string) => `on ${w.replace(/, ([^,]*)$/, ' and $1')}`)
  return t.replace(/^(From your|Built into)/, (w) => w.toLowerCase())
}

interface Shared { setup: string; project: string; drafts: Drafts; set: (d: Drafts) => void; global: Map<string, Sw>; /** Some of these can be switched globally. */ both: boolean; /** The choices count for one session only. */ one: boolean }

/** Two switches: for every project that follows global, and for this one. */
function Wire({ s, name, belongs, setup, project, drafts, set, global, both }: { s: Sw; name: string; belongs: boolean } & Shared) {
  const g = belongs || s.shared ? undefined : global.get(refId(s))
  return (
    <>
      {both && <span className="at-global">{g && g.choices.length > 0 && <Switch bare on={loads(stateOf(g, GLOBAL, drafts))} label={`${name} in every project that follows global`} onChange={(v) => set(flipOne(drafts, GLOBAL, g, v))} />}</span>}
      <span className="at-here">{s.choices.length === 0 && !loads(stateOf(s, setup, drafts)) ? <Locked bare label="No switch" /> : <Switch bare on={loads(stateOf(s, setup, drafts))} label={`${name} in ${project}`} onChange={(v) => set(flipOne(drafts, setup, s, v))} />}</span>
    </>
  )
}

/** Before and after, while a choice for this thing waits. */
function Waits({ s, setup, drafts, global }: { s: Sw } & Pick<Shared, 'setup' | 'drafts' | 'global'>) {
  const id = refId(s)
  if (drafts[setup]?.[id] !== undefined) return <Swap was={sayState(s, stateOf(s, setup, {}))} now={sayState(s, stateOf(s, setup, drafts))} />
  const g = global.get(id)
  return g && drafts[GLOBAL]?.[id] !== undefined ? <><Swap was={sayState(g, stateOf(g, GLOBAL, {}))} now={sayState(g, stateOf(g, GLOBAL, drafts))} /><small>Global</small></> : null
}
const waiting = (s: Sw, setup: string, drafts: Drafts) => drafts[setup]?.[refId(s)] !== undefined || drafts[GLOBAL]?.[refId(s)] !== undefined

const meOf = (e: Entry): Target => ({ kind: e.kind, ref: e.switch ? refId(e.switch) : null, name: e.name, note: e.note })
const same = (a: Target, b: Target) => a.kind === b.kind && (a.ref ? a.ref === b.ref : a.name === b.name && (!a.note || a.note === b.note))

interface Look { open: (t: Target) => void; picked: Target | null; /** The largest in the list, as long as a whole bar. */ top: number; missing: ReadonlySet<Entry>; /** Say how it differs from global, not how it is used. */ diff: boolean; news: (e: Entry) => News | undefined }
function Row({ e, open, picked, top, missing, diff, news, ...shared }: { e: Entry } & Look & Shared) {
  const { setup, drafts, set } = shared
  const s = e.switch
  const state = s ? stateOf(s, setup, drafts) : 'on'
  const on = loads(state)
  const n = cost(e.tokens, e.name, state)
  const name = titleOf(e)
  const each = e.when === 'startup' ? '' : e.when === 'message' ? 'each message' : 'each tool call'
  const own = s && ownState(s, setup, drafts) !== 'inherit'
  const differs = s && own && !s.shared && loads(s.inherited) !== on
  const ground = useGround()
  const seenIn = ground.loaded(shared.setup, e)
  const idle = on && s && e.used === 0 && !e.last_used && seenIn >= ENOUGH
  // Off and not in the last session: what it weighed where it did load.
  const weight = e.tokens || (s && !on && e.when === 'startup' ? ground.size(refId(s)) : 0)
  // Red or green: a choice that waits, else what the newest sessions showed, as long as things still stand that way.
  const [waitsHere, waitsAbove] = [!!s && drafts[setup]?.[refId(s)] !== undefined, !!s && drafts[GLOBAL]?.[refId(s)] !== undefined]
  const turned = s && (waitsHere || waitsAbove) && loads(stateOf(s, setup, {})) !== on
  const seen = news(e)
  const fresh = !waitsHere && !waitsAbove && seen && seen.came === on ? seen : undefined
  const turn = turned || fresh ? (on ? 'new' : 'gone') : ''
  const back = waitsHere ? () => set(forgetOne(drafts, setup, refId(s!))) : waitsAbove ? () => set(forgetOne(drafts, GLOBAL, refId(s!))) : fresh && s ? () => set(flipOne(drafts, setup, s, !on)) : null
  const told = turned ? <small className="told"><b className="yours">{on ? 'Goes on' : 'Goes off'}</b>{waitsHere ? '' : ' in global'}, {shared.one ? 'in this session only' : 'waits for Apply'}</small>
    : fresh ? <small className="told"><b>{!on ? 'Went off' : fresh.again ? 'Back' : 'New'} {dayText(fresh.day)}</b>{s || e.kind === 'hook' || e.kind === 'memory' ? '' : ', no switch'}{on && s && e.used === 0 && !e.last_used && <span className={idle ? 'idle' : ''}>, {noUse(seenIn).toLowerCase()}</span>}</small> : null
  const blocked = shared.one && !!s && !on && s.choices.length === 0
  const use = blocked ? 'blocked in the project' : useOf(e, seenIn)
  // What a built-in tool does comes first: its name alone says little.
  const text = (e.kind === 'tool' ? [noteOf(e) && `${noteOf(e).replace(/\.$/, '')}.`, s ? use : (e.why ?? '')]
    : [use, noteOf(e), missing.has(e) ? 'not in the last session' : '', !s && e.kind !== 'hook' && e.kind !== 'memory' ? 'no switch' : '']).concat(own ? 'set here' : '').filter(Boolean)
  const me = meOf(e)
  const here = picked !== null && same(picked, me)
  const together = e.kind === 'hook' || e.kind === 'memory'
  return (
    <li className={`thing${here ? ' picked' : ''}${on ? '' : ' off'}${turn && ` turn-${turn}`}`}>
      <div className="thing-lead">
      <button type="button" className="thing-name" aria-current={here || undefined} onClick={() => open(me)}>
        <b>{turn && <i className="turn-sign" aria-hidden="true">{on ? '+' : '−'}</i>}<Name>{name}</Name></b>
        {told ?? (s && waiting(s, setup, drafts) ? <span className="thing-waits"><Waits s={s} {...shared} /></span> : diff && differs ? <span className="thing-waits"><Swap was={`${sayState(s, s.inherited)} in global`} now={`${sayState(s, state)} here`} /></span> : text.length > 0 && <small>{joined(text).map(([t, by], i) => <span key={t} className={text[i] === use && idle && !blocked ? 'idle' : ''}><Name>{by + t}</Name></span>)}</small>)}
      </button>
      {back && <Button icon="undo" label={`Undo the change to ${name}`} onClick={back}>Undo</Button>}
      </div>
      <span className="weight" aria-hidden="true">{e.when === 'startup' && weight > 0 && <i style={{ width: `${Math.min(100, Math.max(1.5, ((on ? n : weight) / top) * 100))}%` }} />}</span>
      <span className="thing-size">{on ? (n > 0 ? k(n) : e.kind === 'hook' ? <small>Not in the log</small> : e.kind === 'memory' ? '' : k(n)) : weight ? <s>{k(weight)}</s> : ''}{n > 0 && each && <small>{each}</small>}</span>
      {s ? <Wire s={s} name={name} belongs={e.scope === 'project'} {...shared} /> : !together && <span className="thing-why"><Locked bare label="No switch" /></span>}
    </li>
  )
}

/** Hooks and memory have one switch for everything. */
const Master = ({ s, title, text, ...shared }: { s: Sw; title: string; text: string } & Shared) => (
  <li className={`thing master${loads(stateOf(s, shared.setup, shared.drafts)) ? '' : ' off'}`}>
    <div className="thing-name"><b>{title}</b>{waiting(s, shared.setup, shared.drafts) ? <span className="thing-waits"><Waits s={s} {...shared} /></span> : <small>{text}</small>}</div>
    <Wire s={s} name={title} belongs={false} {...shared} />
  </li>
)

interface Props extends ScreenProps { kind: Kind; /** Only this part of the list. */ part: Part | ''; setPart: (p: Part | '') => void; sheet: (t: Target, close?: () => void) => ReactNode }
export function SetupPage({ kind, part, setPart, sheet, ...props }: Props) {
  if (kind.id === 'session') return <Sessions {...props} />
  return <Things kind={kind} part={part} setPart={setPart} sheet={sheet} {...props} />
}

interface Group { title: string; note?: string; list: Entry[] }
/** Hooks by the moment they run, memory by what loads at once, all else by where it is set, the heavier part first. */
function groupsOf(kind: Kind, list: Entry[]): Group[] {
  const by = (title: string, is: (e: Entry) => boolean): Group => ({ title, list: list.filter(is) })
  if (kind.id === 'hook') return [by('At the start', (e) => e.when === 'startup'), by('On each message', (e) => e.when === 'message'), by('Around each tool call', (e) => e.when !== 'startup' && e.when !== 'message')]
  if (kind.id === 'memory') return [by('Loads at every start', (e) => e.tokens > 0), by('Read only when needed', (e) => e.tokens === 0)]
  const weight = (g: Group) => g.list.reduce((n, e) => n + e.tokens, 0)
  return (Object.keys(PART) as Part[]).map((x) => by(partName(kind.many, x), (e) => partOf(e) === x)).sort((a, b) => weight(b) - weight(a))
}

const byWeight = (a: Entry, b: Entry) => Number(b.when === 'startup') - Number(a.when === 'startup') || b.tokens - a.tokens || a.name.localeCompare(b.name)
function Things({ kind, part, setPart, sheet, project, projects, names, drafts, setDrafts, open, target, setup, everywhere, version, one }: Props) {
  const lately = useNews(project, projects, version)
  // What came and went lately is about the project. For one session only what differs in it is red or green.
  const news = one ? () => undefined : lately
  const ground = useGround()
  const { data } = setup
  const [show, setShow] = useState<Show>('all')
  const [query, setQuery] = useState('')
  const beside = useWide('(min-width: 1240px)')
  const id = project.id
  const name = names.get(id)!
  if (!data) return <main className="kind"><section className="kind-list"><header><h1>{kind.label}</h1><Reading what={`Reading the ${kind.label.toLowerCase()} of ${name}.`} load={setup} /></header></section></main>

  const every = entriesOf(kind, data).sort(byWeight)
  // Hooks and memory are told apart by when they load and not by where they come from.
  const parts = kind.id === 'hook' || kind.id === 'memory' ? [] : (Object.keys(PART) as Part[]).filter((x) => every.some((e) => partOf(e) === x))
  const only = parts.find((x) => x === part)
  /** All that this page speaks of: every number, filter and switch on it is about these. */
  const here = only ? every.filter((e) => partOf(e) === only) : every
  const [word, words] = only && parts.length > 1 ? [counted(kind.one, only), counted(kind.many, only)] : [kind.one, kind.many]
  const state = (e: Entry) => stateOfEntry(e, data as Setup, drafts)
  const on = here.filter((e) => loads(state(e)))
  const [size, today] = [sizeOf(here, data, drafts), sizeOf(here, data, {})]
  const isIdle = (e: Entry) => e.used === 0 && !e.last_used && !!e.switch && loads(state(e)) && ground.loaded(id, e) >= ENOUGH
  const isOwn = (e: Entry) => !!e.switch && ownState(e.switch, id, drafts) !== 'inherit'
  const isWaiting = (e: Entry) => !!e.switch && waiting(e.switch, id, drafts)
  /** A choice for it waits, or it came or went lately and still stands that way. */
  const isChanged = (e: Entry) => isWaiting(e) || news(e)?.came === loads(state(e))
  const q = query.trim().toLowerCase()
  const match = (e: Entry) => (!q || `${e.name} ${titleOf(e)} ${e.note}`.toLowerCase().includes(q))
    && (show === 'all' || (show === 'off' ? !loads(state(e)) : show === 'idle' ? isIdle(e) : show === 'waits' ? isChanged(e) : isOwn(e)))
  const shown = here.filter(match)
  const canSwitch = shown.filter((e) => e.switch)
  const anyOn = canSwitch.some((e) => loads(state(e)))
  const count = (is: (e: Entry) => boolean) => here.filter(is).length
  const filters: { value: Show; label: string; count: number }[] = [
    { value: 'all', label: 'All', count: here.length }, { value: 'off', label: 'Off', count: here.length - on.length },
    { value: 'own', label: one ? 'Differs' : 'Set here', count: count(isOwn) }, ...(count(isIdle) || show === 'idle' ? [{ value: 'idle' as const, label: 'No use found', count: count(isIdle) }] : []),
    ...(!one && (count(isChanged) || show === 'waits') ? [{ value: 'waits' as const, label: 'Changed', count: count(isChanged) }] : []),
  ]
  const global = new Map((everywhere ? switchesOf(everywhere) : []).map((s) => [refId(s), s]))
  const together = kind.id === 'hook' || kind.id === 'memory'
  const both = !one && (together || here.some((e) => e.scope !== 'project' && e.switch && !e.switch.shared && (global.get(refId(e.switch))?.choices.length ?? 0) > 0))
  const shared: Shared = { setup: id, project: name, drafts, set: setDrafts, global, both, one: !!one }
  const groups = groupsOf(kind, shown).filter((g) => g.list.length > 0)
  // Beside the list something is always open: what was picked, else the heaviest thing nobody uses, else the heaviest.
  const chosen = target && here.some((e) => e.kind === target.kind) ? target : null
  const first = shown.find(isIdle) ?? groups[0]?.list[0]
  const picked = chosen ?? (beside && first ? meOf(first) : null)
  /** On and in the files, but the last session measured did not list it, so the Overview does not count it. */
  const inLog = new Set(project.items.flatMap((i) => [`${i.kind}:${i.name}`, ...(i.switch ? [refId(i.switch)] : [])]))
  const missing = new Set(together || kind.id === 'instructions' ? [] : on.filter((e) => e.when === 'startup' && e.tokens > 0 && !inLog.has(`${e.kind}:${e.name}`) && !(e.switch && inLog.has(refId(e.switch)))))
  const row = { ...shared, open, picked, top: Math.max(1, ...here.filter((e) => e.when === 'startup').map((e) => e.tokens)), missing, diff: show === 'own', news }
  const loaded = on.filter((e) => e.when === 'startup' && e.tokens > 0).length
  const peak = kind.id === 'hook' ? hookCost(project).peak : 0

  /** 16 of 17 while one is off, so the number agrees with the one on its button. */
  const counts = on.length === here.length ? plural(on.length, word, words) : `${on.length} of ${plural(here.length, word, words)}`
  const headline = here.length === 0 ? (kind.id === 'tool' ? 'Not named in the log yet' : `No ${kind.many} here`)
    : kind.id === 'hook' && size + peak === 0 ? `${plural(on.length, 'hook')}, none adds text`
    : kind.id === 'hook' ? <>Hooks add {k(size)} at the start{peak > 0 && `, then up to ${k(peak)} while you work`}</>
    : kind.id === 'memory' ? <>{k(size)} tokens<span> from {plural(loaded, 'memory file')}</span></>
    : size > 0 ? <>{k(size)} tokens<span> from {counts}</span></> : `${counts} on`
  return (
    <main className={`kind ${kind.family}${here.length <= 6 ? ' few' : ''}`}>
      <section className="kind-list">
        <header>
          {here.length > 0 && <Limb size={size} of={project.start_tokens} icon={kind.icon} loads={on.filter((e) => e.when === 'startup').map((e) => ({ tokens: e.tokens, text: spelled([e]) }))} />}
          <h1>{headline}</h1>
          <p className="lead">
            {today !== size && <b className="yours">{k(Math.abs(today - size))} {size < today ? 'less' : 'more'} {one ? 'in this session' : 'once you apply'}. </b>}
            {kind.id === 'memory' && here.length > loaded && `${here.length - loaded} more are read only when needed. `}{kind.about}{kind.id === 'tool' && here.length === 0 && ' The log of the last session here does not name them. A new session with a current Claude Code will.'}
            {missing.size > 0 && ` ${missing.size} of these did not load in the last session here, so the Overview shows less.`}
          </p>
          {parts.length > 1 && <Segmented label="Where they come from" value={only ?? ''} options={[{ value: '' as Part | '', label: `All ${kind.many}`, count: every.length }, ...parts.map((x) => ({ value: x as Part | '', label: PART[x], count: every.filter((e) => partOf(e) === x).length }))]} onChange={(x) => { setPart(x); open(null) }} />}
          {(here.some((e) => e.switch) || here.length > 8) && (
            <div className="kind-tools">
              {here.some((e) => e.switch) && <Segmented label="Show" value={show} options={filters} onChange={setShow} />}
              <Search value={query} onChange={setQuery} label="Find by name" />
              {canSwitch.length > 0 && (q || show !== 'all') && <Button onClick={() => setDrafts(canSwitch.reduce((d, e) => flipOne(d, id, e.switch!, !anyOn), drafts))}>Switch {anyOn ? 'off' : 'on'} these {canSwitch.length}</Button>}
            </div>
          )}
        </header>
        <div className={`things scroll${both ? '' : ' single'}`}>
          {here.length > 0 && <div className="thing heads"><span>Name</span><span className="weight" /><span className="thing-size">Tokens</span>{both && <span className="at-global">Global</span>}<span className="at-here">{one ? 'Session' : 'Here'}</span></div>}
          <ul>
            {kind.id === 'hook' && <Master s={data.hooks} title="All hooks" text="They only switch together. Off also stops hooks that protect you, hooks from plugins and your status line." {...shared} />}
            {kind.id === 'memory' && <Master s={data.memory} title="All memory" text="One switch for all of it. Off means Claude neither reads nor writes it. The files stay." {...shared} />}
            {groups.map((g) => (
              <li key={g.title} className={`group${kind.id === 'memory' && g.list[0]!.tokens === 0 ? ' dense' : ''}`}>
                {(together || (parts.length > 1 && !only)) && <h2>{g.title}<span>{g.list.length}</span></h2>}
                <ul>{g.list.map((e, i) => <Row key={`${e.kind}:${e.switch?.key ?? e.name}:${e.note}:${i}`} e={e} {...row} />)}</ul>
              </li>
            ))}
            {peak > 0 && !q && show === 'all' && <li className="pile-row"><h2>While you work, hooks pile up</h2><Pile project={project} peak={peak} /></li>}
            {shown.length === 0 && <li className="nothing"><Icon name={kind.icon} size={28} />{q || show !== 'all' ? 'Nothing matches.' : `This project loads no ${kind.many}, and neither does your global setup. There ${projects.length > 1 ? 'may be some in another project' : 'is nothing to switch'}.`}</li>}
          </ul>
        </div>
      </section>
      {beside ? picked && sheet(picked) : chosen && sheet(chosen, () => open(null))}
    </main>
  )
}
