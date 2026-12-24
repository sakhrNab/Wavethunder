export type Kind = 'connector' | 'mcp' | 'skill' | 'agent' | 'instructions' | 'memory' | 'hook' | 'system'
/** `rest` is the measured start minus everything the session log lists. It is never called fixed. */
export type Scope = 'fixed' | 'global' | 'project' | 'rest'
export type When = 'startup' | 'message' | 'tool'

/** What a switch can be set to. `inherit` means: no entry of its own, follow the global setup. */
export type State = 'inherit' | 'on' | 'name' | 'manual' | 'off'
export type Control = 'skill' | 'plugin' | 'server' | 'mcpjson' | 'instructions' | 'memory' | 'hooks' | 'agent'
export interface Ref { control: Control; key: string }
export interface Switch extends Ref { own: State; inherited: State; shared: boolean; choices: State[] }
export const refId = (r: Ref) => `${r.control}:${r.key}`

/** Choices not applied yet: per setup (a project id, or '' for the global setup), per switch. */
export type Drafts = Readonly<Record<string, Readonly<Record<string, State>>>>
export const GLOBAL = ''

const ADDITIVE: readonly Control[] = ['server', 'mcpjson', 'instructions', 'agent']

/** What applies in a setup when it says nothing itself, counting a waiting global choice. */
export function above(s: Switch, setup: string, drafts: Drafts): State {
  const g = setup === GLOBAL || s.shared ? undefined : drafts[GLOBAL]?.[refId(s)]
  if (g === undefined) return s.inherited
  return g === 'inherit' ? (s.control === 'plugin' ? 'off' : 'on') : g
}
export const ownState = (s: Switch, setup: string, drafts: Drafts): State => drafts[setup]?.[refId(s)] ?? s.own

export function stateOf(s: Switch, setup: string, drafts: Drafts): State {
  const up = above(s, setup, drafts)
  const own = ownState(s, setup, drafts)
  return own === 'inherit' || (up === 'off' && ADDITIVE.includes(s.control)) ? up : own
}
export const loads = (s: State) => s === 'on' || s === 'name'

/** Sets one switch in one setup. Going back to what is already set forgets the choice. */
export function pick(drafts: Drafts, setup: string, s: Switch, state: State): Drafts {
  const { [refId(s)]: _, ...rest } = drafts[setup] ?? {}
  return { ...drafts, [setup]: state === s.own ? rest : { ...rest, [refId(s)]: state } }
}

/** The plain on/off switch: "on" goes back to what was set before, or follows the global setup. */
export function flipOne(drafts: Drafts, setup: string, s: Switch, on: boolean): Drafts {
  if (s.choices.length === 0) return drafts
  if (!on) return pick(drafts, setup, s, 'off')
  if (loads(s.own)) return pick(drafts, setup, s, s.own)
  return pick(drafts, setup, s, loads(above(s, setup, drafts)) && s.choices.includes('inherit') ? 'inherit' : s.choices.includes('on') ? 'on' : 'inherit')
}

/** Tokens at the start in a given state. A name alone costs about its own length. */
export const cost = (tokens: number, name: string, s: State) => (!loads(s) ? 0 : s === 'name' ? Math.min(tokens, Math.ceil((name.length + 3) / 4)) : tokens)

export interface Item {
  id: string
  kind: Kind
  name: string
  scope: Scope
  when: When
  chars: number
  tokens: number
  count: number
  used: number | null
  builtin: boolean
  switch: Switch | null
  why: string | null
}
export interface Pulse { at: number; when: When; chars: number }
export interface Project {
  id: string
  name: string
  path: string
  exists: boolean
  worktree: boolean
  temporary: boolean
  sessions: number
  last_used: number
  version: string | null
  start_tokens: number
  unexplained_tokens: number
  use_sessions: number
  items: Item[]
  timeline: Pulse[]
  timeline_messages: number
  compactions: number[]
}
export interface Feature { id: string; name: string; edition: 'free' | 'team'; built: boolean }
export interface Draft extends Ref { setup: string; state: State }
export interface Report { generated: number; projects: Project[]; features: Feature[]; drafts: Draft[]; versions: Version[]; set: SetMap; /** The version the person is at; 0 is before the first. */ here: number; next: number | null }

/** What each setup sets itself, by project id ('' is global). */
export type SetMap = Record<string, (Ref & { state: State })[]>
export interface FileChange { path: string; grew: number }
export interface Version {
  id: number
  number: number
  at: number
  /** Not part of how things are now. */
  undone: boolean
  /** The number of the version this one only takes back. */
  undoes: number | null
  /** It only notes what was changed outside Wavethunder. */
  outside: boolean
  /** `setup` is null when that project is gone. */
  changes: { id: number; setup: string | null; name: string; items: Change['items']; files: FileChange[] }[]
}
export interface Seen { item: string; kind: string; name: string }
/** Sessions oldest first: when, start size, things loaded. */
export interface Lane { id: string; sessions: [number, number, number[]][] }
export interface TimelineData { things: Seen[]; projects: Lane[] }

/** One item to open in the side panel. */
export interface Target { kind: Kinds; ref: string | null; name: string; note?: string; tab?: 'where' | 'text' | 'versions' }
export function targetOf(i: Item): Target {
  const s = i.switch
  if (s?.control === 'plugin') return { kind: 'plugin', ref: refId(s), name: s.key.split('@')[0]! }
  return { kind: i.kind === 'system' ? 'skill' : i.kind, ref: s && s.control !== 'hooks' && s.control !== 'memory' ? refId(s) : null, name: i.name }
}

/** A text box only knows one kind of line end. Files with the Windows kind get it back when saved; a mix
 *  could not be put back, so such a file is only shown. */
export const lineEnd = (t: string) => (!t.includes('\r') ? '\n' : /[\r\n]/.test(t.replaceAll('\r\n', '')) ? 'mixed' : '\r\n')
export const toBox = (t: string) => t.replaceAll('\r\n', '\n')
export const fromBox = (t: string, end: string) => (end === '\r\n' ? t.replaceAll('\n', '\r\n') : t)

/** The same switch as another project sees it. */
export function inProject(p: Project, s: Switch, set: SetMap): Switch {
  const mine = p.items.find((i) => i.switch && refId(i.switch) === refId(s))?.switch
  return mine ?? { ...s, own: set[p.id]?.find((x) => refId(x) === refId(s))?.state ?? 'inherit', shared: false }
}

/** Clears everything these setups set themselves, and any choice still waiting there. */
export function reset(d: Drafts, set: SetMap, setups: readonly string[]): Drafts {
  return { ...d, ...Object.fromEntries(setups.map((id) => [id, Object.fromEntries((set[id] ?? []).map((x) => [refId(x), 'inherit' as State]))])) }
}

/** The part of two texts that differs, with one line around it. */
export function lines(before: string, after: string): { kind: 'gone' | 'new' | 'same' | 'cut'; text: string }[] {
  const [a, b] = [before.split('\n'), after.split('\n')]
  let top = 0
  while (top < Math.min(a.length, b.length) && a[top] === b[top]) top++
  let end = 0
  while (end < Math.min(a.length, b.length) - top && a.at(-1 - end) === b.at(-1 - end)) end++
  const same = (text: string | undefined) => (text === undefined ? [] : [{ kind: 'same' as const, text }])
  return [
    ...(top > 1 ? [{ kind: 'cut' as const, text: `${plural(top - 1, 'line')} the same` }] : []),
    ...same(a[top - 1]),
    ...a.slice(top, a.length - end).map((text) => ({ kind: 'gone' as const, text })),
    ...b.slice(top, b.length - end).map((text) => ({ kind: 'new' as const, text })),
    ...(end > 0 ? same(a[a.length - end]) : []),
    ...(end > 1 ? [{ kind: 'cut' as const, text: `${plural(end - 1, 'line')} the same` }] : []),
  ]
}

export function draftsOf(list: readonly Draft[]): Drafts {
  const out: Record<string, Record<string, State>> = {}
  for (const d of list) (out[d.setup] ??= {})[refId(d)] = d.state
  return out
}

export const TIMELINE_STEPS = 160

/** Five families at most, so colour stays readable. Scope is never shown by colour alone. */
export type Family = 'tools' | 'skills' | 'rules' | 'hooks' | 'core'
export const FAMILY_LABEL: Record<Family, string> = {
  tools: 'Connectors and MCP',
  skills: 'Skills and subagents',
  rules: 'Instructions and memory',
  hooks: 'Hooks',
  core: 'Claude Code itself',
}
export const SCOPE_LABEL: Record<Scope, string> = { global: 'Global', project: 'This project', fixed: 'Fixed', rest: 'Not itemised' }

const familyOf = (i: Item): Family => {
  if (i.scope === 'fixed') return 'core'
  if (i.kind === 'connector' || i.kind === 'mcp') return 'tools'
  if (i.kind === 'skill' || i.kind === 'agent') return 'skills'
  if (i.kind === 'hook') return 'hooks'
  return 'rules'
}

/** One thing a person would recognise: a connector, a file, a hook, or a bundle such as all skills. */
export interface Source {
  id: string
  name: string
  family: Family
  scope: Scope
  when: When
  /** At startup, or on average each time for hooks that repeat. */
  tokens: number
  items: Item[]
  /** `null` when use cannot be observed, so the screen says so and never shows "0". */
  used: number | null
}

const bundle = (i: Item): [string, string] => {
  if (i.scope === 'fixed') return ['fixed', FAMILY_LABEL.core]
  if (i.switch?.control === 'plugin') return [`plugin:${i.switch.key}`, `${i.switch.key.split('@')[0]} (plugin)`]
  if (i.kind === 'skill' && i.builtin) return ['skills:builtin', 'Built-in skills']
  if (i.kind === 'agent' && i.builtin) return ['agents:builtin', 'Built-in subagents']
  if (i.kind === 'skill') return [`skills:${i.scope}`, i.scope === 'global' ? 'Your global skills' : "This project's skills"]
  if (i.kind === 'agent') return [`agents:${i.scope}`, i.scope === 'global' ? 'Your global subagents' : "This project's subagents"]
  return [i.id, readable(i.name)]
}

/** Scopes nothing can change. */
export const locked = (s: { scope: Scope }) => s.scope === 'fixed' || s.scope === 'rest'
/** Claude Code offers no switch for this, for example a server the Claude app adds. */
export const noSwitch = (s: Source) => !s.items.some((i) => i.switch && i.switch.choices.length > 0)

/** A connector with no name is recorded under a long id. */
export const readable = (name: string) => (/^[0-9a-f]{8}[-_ ][0-9a-f]{4}/.test(name) ? `Unnamed connector (${name.slice(0, 8)})` : name)

const cache = new WeakMap<Project, Source[]>()

/** All sources, largest first, plus the part no record explains. */
export function sourcesOf(p: Project): Source[] {
  const hit = cache.get(p)
  if (hit) return hit
  const map = new Map<string, Source>()
  const get = (id: string, name: string, i: Pick<Item, 'scope' | 'when'>, family: Family) => {
    const s = map.get(id) ?? { id, name, family, scope: i.scope, when: i.when, tokens: 0, items: [], used: null }
    map.set(id, s)
    return s
  }
  for (const i of p.items) {
    const s = get(...bundle(i), i, familyOf(i))
    s.tokens += i.tokens
    s.items.push(i)
    if (i.used !== null && i.scope !== 'fixed') s.used = (s.used ?? 0) + i.used
  }
  if (p.unexplained_tokens > 0) get('rest', SCOPE_LABEL.rest, { scope: 'rest', when: 'startup' }, 'core').tokens = p.unexplained_tokens
  const out = [...map.values()].sort((a, b) => b.tokens - a.tokens)
  cache.set(p, out)
  return out
}

/** Hook tokens in context after each step. They pile up until Claude Code compacts the session. */
export function hookLevels(p: Project): number[] {
  const out = Array.from({ length: TIMELINE_STEPS }, () => 0)
  for (const x of p.timeline) if (x.when !== 'startup') out[x.at]! += x.chars / 4
  let level = 0
  return out.map((added, i) => (level = (p.compactions.includes(i) ? 0 : level) + added))
}

export const startupSources = (p: Project) => sourcesOf(p).filter((s) => s.when === 'startup')
export const repeatingHooks = (p: Project) => sourcesOf(p).filter((s) => s.when !== 'startup')

/** Sources that share a scope and a family: the level people think at first. */
export interface Layer { id: string; scope: Scope; family: Family; tokens: number; sources: Source[] }
const SCOPE_ORDER: Scope[] = ['rest', 'fixed', 'global', 'project']

export function layersOf(p: Project): Layer[] {
  const map = new Map<string, Layer>()
  for (const s of startupSources(p)) {
    const id = `${s.scope}:${s.family}`
    const l = map.get(id) ?? { id, scope: s.scope, family: s.family, tokens: 0, sources: [] }
    l.tokens += s.tokens
    l.sources.push(s)
    map.set(id, l)
  }
  return [...map.values()].sort((a, b) => SCOPE_ORDER.indexOf(a.scope) - SCOPE_ORDER.indexOf(b.scope) || b.tokens - a.tokens)
}

export const liveItem = (i: Item, p: Project, d: Drafts) => (i.switch ? cost(i.tokens, i.name, stateOf(i.switch, p.id, d)) : i.tokens)
/** Tokens a source still adds with these choices. */
export const live = (s: Source, p: Project, d: Drafts) => (s.items.length === 0 ? s.tokens : s.items.reduce((n, i) => n + liveItem(i, p, d), 0))
export const isOn = (s: Source, p: Project, d: Drafts) => s.items.length === 0 || s.items.some((i) => !i.switch || loads(stateOf(i.switch, p.id, d)))

/** Switches sources in one project, and only there. */
export function flip(d: Drafts, p: Project, sources: readonly Source[], on: boolean): Drafts {
  return sources.flatMap((s) => s.items).reduce((all, i) => (i.switch ? flipOne(all, p.id, i.switch, on) : all), d)
}

export interface Totals { now: number; after: number; saved: number; byScope: Record<Scope, number>; unknown: number }

/** Only startup sources change the startup total. `unknown` counts things switched on that the last session did not have. */
export function totals(p: Project, d: Drafts): Totals {
  const byScope: Record<Scope, number> = { global: 0, project: 0, fixed: 0, rest: 0 }
  let saved = 0
  for (const s of startupSources(p)) {
    const n = live(s, p, d)
    byScope[s.scope] += n
    saved += s.tokens - n
  }
  const seen = new Set(p.items.flatMap((i) => (i.switch ? [refId(i.switch)] : [])))
  const unknown = Object.entries(d[p.id] ?? {}).filter(([id, s]) => loads(s) && !seen.has(id)).length
  return { now: p.start_tokens, after: p.start_tokens - saved, saved, byScope, unknown }
}

/** Tools that load here with no use found. Only tools: for the rest, use cannot be observed. */
export const idle = (p: Project) => startupSources(p).filter((s) => s.family === 'tools' && s.used === 0 && !noSwitch(s))
export const sum = (xs: readonly Source[]) => xs.reduce((n, s) => n + s.tokens, 0)

export const k = (n: number): string => n >= 999_500 ? `${(n / 1e6).toFixed(1).replace('.0', '')}M` : (n >= 1000 ? `${(n / 1000).toFixed(n >= 99_950 ? 0 : 1).replace('.0', '')}k` : String(Math.round(n)))
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

export type Kinds = 'skill' | 'agent' | 'plugin' | 'connector' | 'mcp' | 'instructions' | 'memory' | 'hook'
export interface Entry {
  kind: Kinds
  scope: 'global' | 'project'
  builtin: boolean
  when: When
  name: string
  note: string
  tokens: number
  used: number | null
  last_used: number | null
  switch: Switch | null
  why: string | null
  file: string | null
  editable: boolean
}
export interface Session { id: string; start_tokens: number | null; claude_version: string | null; file_bytes: number; file_modified: number }
export interface Change { items: (Ref & { before: State; after: State })[] }
export interface Setup {
  id: string
  path: string
  settings_file: string
  /** Folders of the same repository, which share this setup. */
  shared_with: string[]
  servers_shared_with: string[]
  entries: Entry[]
  hooks: Switch
  memory: Switch
  sessions: Session[]
}

/** A name a person recognises for one switch. */
export function refName(r: Ref): string {
  if (r.control === 'memory') return 'Project memory'
  if (r.control === 'hooks') return 'All hooks'
  if (r.control === 'plugin') return `${r.key.split('@')[0]} plugin`
  if (r.control === 'instructions') return r.key.split('/').slice(-2).join('/')
  return r.key.replace(/^claude\.ai /, '')
}
export const STATE_LABEL: Record<State, string> = { inherit: 'Not set here', on: 'On', name: 'Name only', manual: 'Only when you type it', off: 'Off' }

/** What the screen may honestly say about use. Helper sessions are not read. */
export function useText(s: Source, p: Project): string {
  if (s.scope === 'fixed') return 'Always loads'
  if (s.scope === 'rest') return 'Measured, but not listed in the session log'
  if (s.used === null) return 'Use cannot be measured'
  if (s.used === 0) return `No use found in ${plural(p.use_sessions, 'session')}`
  return `Used ${plural(s.used, 'time')} in ${plural(p.use_sessions, 'session')}`
}

export const visible = (r: Report) => r.projects.filter((p) => p.exists && !p.temporary)

/** Adds the parent folder when two projects share a name. */
export function labels(ps: readonly Project[]): Map<string, string> {
  const n = new Map<string, number>()
  for (const p of ps) n.set(p.name, (n.get(p.name) ?? 0) + 1)
  return new Map(ps.map((p) => [p.id, n.get(p.name)! > 1 ? `${p.name} (${p.path.split('/').at(-2) ?? ''})` : p.name]))
}
