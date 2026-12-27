export type Kind = 'connector' | 'mcp' | 'skill' | 'agent' | 'instructions' | 'memory' | 'hook' | 'tool' | 'system'
/** `rest` is the measured start minus everything the session log lists. It is never called fixed. */
export type Scope = 'fixed' | 'global' | 'project' | 'rest'
export type When = 'startup' | 'message' | 'tool'

/** What a switch can be set to. `inherit` means: no entry of its own, follow the global setup. */
export type Named = 'inherit' | 'on' | 'name' | 'manual' | 'off' | 'other'
/** A limit is set to a value instead: `=150000` or `=haiku`. `other` is one written by hand that is no known value. */
export type State = Named | `=${string}`
export type Control = 'skill' | 'plugin' | 'server' | 'mcpjson' | 'instructions' | 'memory' | 'hooks' | 'agent' | 'tool' | 'limit' | 'guard' | 'hook' | 'job'
export interface Ref { control: Control; key: string }
export interface Switch extends Ref { own: State; inherited: State; shared: boolean; choices: State[] }
export const refId = (r: Ref) => `${r.control}:${r.key}`

/** Choices not applied yet: per setup (a project id, or '' for the global setup), per switch. */
export type Drafts = Readonly<Record<string, Readonly<Record<string, State>>>>
export const GLOBAL = ''

/** What is blocked above stays blocked: these lists only add up. */
export const ADDITIVE: readonly Control[] = ['server', 'mcpjson', 'instructions', 'agent', 'tool']

/** What Claude Code does where nobody set anything. */
export const unset = (c: Control): State => (c === 'limit' ? 'inherit' : ['plugin', 'guard', 'hook', 'job'].includes(c) ? 'off' : 'on')

/** What applies in a setup when it says nothing itself, counting a waiting global choice. */
export function above(s: Switch, setup: string, drafts: Drafts): State {
  const g = setup === GLOBAL || s.shared ? undefined : drafts[GLOBAL]?.[refId(s)]
  if (g === undefined) return s.inherited
  return g === 'inherit' ? unset(s.control) : g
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

/** Characters of ordinary text in one token, as measured over real sessions. The engine counts with the same number. */
const PER_TOKEN = 2.65
export const tokensOf = (chars: number) => chars / PER_TOKEN
/** Tokens at the start in a given state. A name alone costs about its own length. */
export const cost = (tokens: number, name: string, s: State) => (!loads(s) ? 0 : s === 'name' ? Math.min(tokens, Math.ceil(tokensOf(name.length + 3))) : tokens)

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
  /** In how many of the sessions known here it was loaded. Missing until the timeline was read. */
  loaded?: number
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
  /** The log of the session names Claude Code's own tools. Older versions of Claude Code did not write them down. */
  tools_known?: boolean
  use_sessions: number
  items: Item[]
  timeline: Pulse[]
  timeline_messages: number
  compactions: number[]
}
export interface Feature { id: string; name: string; edition: 'free' | 'team'; built: boolean }
export interface Draft extends Ref { setup: string; state: State }
export interface Report { generated: number; /** The names of connectors that sessions only know by an id. */ names: Record<string, string>; projects: Project[]; features: Feature[]; drafts: Draft[]; versions: Version[]; set: SetMap; /** The version the person is at; 0 is before the first. */ here: number; next: number | null }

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
export interface Target { kind: Kinds; ref: string | null; name: string; note?: string; tab?: 'text' | 'projects' | 'versions' }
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

export interface DiffLine {
  kind: 'gone' | 'new' | 'same' | 'cut'
  text: string
  /** The line's number: in the old text where it went, else in the new one. */
  n?: number
  /** From where to where a line that was reworded differs from its other version. */
  mark?: [number, number]
}
const AROUND = 2
/** Above this many comparisons the middle is shown as one block, so a huge file cannot stop the page. */
const MOST = 4_000_000

/** What went and what came, line by line, with two lines around each place. */
export function lines(before: string, after: string): DiffLine[] {
  const [a, b] = [before.split('\n'), after.split('\n')]
  let top = 0
  while (top < Math.min(a.length, b.length) && a[top] === b[top]) top++
  let end = 0
  while (end < Math.min(a.length, b.length) - top && a.at(-1 - end) === b.at(-1 - end)) end++
  const [x, y] = [a.slice(top, a.length - end), b.slice(top, b.length - end)]
  const all: DiffLine[] = b.slice(0, top).map((text, i) => ({ kind: 'same', text, n: i + 1 }))
  let [i, j] = [0, 0]
  if (x.length * y.length <= MOST) {
    // same[i][j]: how many lines the rest of both texts have in common from here on.
    const w = y.length + 1
    const same = new Uint32Array((x.length + 1) * w)
    for (let p = x.length - 1; p >= 0; p--) for (let q = y.length - 1; q >= 0; q--) same[p * w + q] = x[p] === y[q] ? same[(p + 1) * w + q + 1]! + 1 : Math.max(same[(p + 1) * w + q]!, same[p * w + q + 1]!)
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) { all.push({ kind: 'same', text: y[j]!, n: top + j + 1 }); i++; j++ }
      else if (same[(i + 1) * w + j]! >= same[i * w + j + 1]!) all.push({ kind: 'gone', text: x[i]!, n: top + ++i })
      else all.push({ kind: 'new', text: y[j]!, n: top + ++j })
    }
  }
  for (; i < x.length; i++) all.push({ kind: 'gone', text: x[i]!, n: top + i + 1 })
  for (; j < y.length; j++) all.push({ kind: 'new', text: y[j]!, n: top + j + 1 })
  b.slice(b.length - end).forEach((text, n) => all.push({ kind: 'same', text, n: b.length - end + n + 1 }))
  return shorten(reworded(all))
}

/** Red before green in every place, and what differs inside a line that was only reworded. */
function reworded(all: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = []
  for (let i = 0; i < all.length;) {
    if (all[i]!.kind === 'same') { out.push(all[i++]!); continue }
    const place: DiffLine[] = []
    while (i < all.length && all[i]!.kind !== 'same') place.push(all[i++]!)
    const [gone, came] = [place.filter((l) => l.kind === 'gone'), place.filter((l) => l.kind === 'new')]
    for (let n = 0; n < Math.min(gone.length, came.length); n++) {
      const [p, q] = [gone[n]!.text, came[n]!.text]
      const least = Math.min(p.length, q.length)
      let from = 0
      while (from < least && p[from] === q[from]) from++
      let to = 0
      while (to < least - from && p.at(-1 - to) === q.at(-1 - to)) to++
      if (from + to >= Math.max(p.length, q.length) * 0.35) { gone[n] = { ...gone[n]!, mark: [from, p.length - to] }; came[n] = { ...came[n]!, mark: [from, q.length - to] } }
    }
    out.push(...gone, ...came)
  }
  return out
}

function shorten(all: DiffLine[]): DiffLine[] {
  const near = all.map((_, i) => all.slice(Math.max(0, i - AROUND), i + AROUND + 1).some((l) => l.kind !== 'same'))
  const out: DiffLine[] = []
  for (let i = 0; i < all.length;) {
    if (near[i]) { out.push(all[i++]!); continue }
    const from = i
    while (i < all.length && !near[i]) i++
    out.push({ kind: 'cut', text: `${plural(i - from, 'line')} the same` })
  }
  return out
}

/** For a version that only a step to it brings back, with all that was in force then. */
export const USE = 'Use this version'
export interface WayBack { label: string; how: 'only' | 'redo' | 'goto'; id: number }
/** The one step that turns a version's changes around. A version that was taken back is put back by taking back
 *  the version that did it, and so on along the chain. */
export function wayBack(v: Version, all: readonly Version[], next: number | null): WayBack {
  const n = v.changes.reduce((m, c) => m + c.items.length + c.files.length, 0)
  const each = n > 1 ? ` all ${n}` : ''
  if (v.undone) return v.id === next ? { label: `Redo${each}`, how: 'redo', id: v.id } : { label: USE, how: 'goto', id: v.id }
  let { turns } = rootOf(v, all)
  let last = v
  for (let by = takenBy(v, all); by; by = takenBy(by, all)) { last = by; turns++ }
  // Turned around twice it would say Undo, but what is not in use has nothing to undo.
  return { label: turns % 2 ? `Redo${each}` : counts(v, all) ? `Undo${each}` : USE, how: 'only', id: last.id }
}
/** The change a version is really about, and how often it was turned around on the way: once is undone, twice put back. */
export function rootOf(v: Version, all: readonly Version[]): { root: Version; turns: number } {
  let [root, turns] = [v, 0]
  while (root.undoes !== null) {
    const to: number = root.undoes
    const next = all.find((y) => y.number === to)
    turns++
    if (!next) break
    root = next
  }
  return { root, turns }
}
const takenBy = (v: Version, all: readonly Version[]) => all.find((x) => !x.undone && x.undoes === v.number)
/** Its changes are in force: it is part of how things are now, and nothing took it back. */
export function counts(v: Version, all: readonly Version[]): boolean {
  let on = !v.undone
  for (let by = takenBy(v, all); by; by = takenBy(by, all)) on = !on
  return on
}

export interface Net { setup: string | null; name: string; ref?: string; now: State; then: State; file?: string }
/** What taking all these versions back comes to: per thing how it is now, and how it was before the first of them. */
export function net(list: readonly Version[]): Net[] {
  const out = new Map<string, Net>()
  for (const v of [...list].sort((a, b) => a.number - b.number)) for (const c of v.changes) {
    for (const i of c.items) {
      const id = `${c.setup ?? c.name}|${refId(i)}`
      const was = out.get(id)
      if (was) was.now = i.after; else out.set(id, { setup: c.setup, name: c.name, ref: refId(i), now: i.after, then: i.before })
    }
    for (const f of c.files) out.set(`file|${f.path}`, { setup: c.setup, name: c.name, now: 'on', then: 'on', file: f.path })
  }
  return [...out.values()].filter((x) => x.file || x.now !== x.then)
}

/** `skill:name` back into what it switches. */
export const parseRef = (id: string): Ref => { const at = id.indexOf(':'); return { control: id.slice(0, at) as Switch['control'], key: id.slice(at + 1) } }
export function forgetOne(drafts: Drafts, setup: string, ref: string): Drafts {
  const { [ref]: _, ...rest } = drafts[setup] ?? {}
  return { ...drafts, [setup]: rest }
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
export const SCOPE_LABEL: Record<Scope, string> = { global: 'Global', project: 'This project', fixed: 'Has to stay', rest: 'Sent with your first message' }

/** What Claude Code's own tools are for, in words a person can decide by. A tool that is not here only shows its name. */
export const TOOL_SAYS: Readonly<Record<string, string>> = {
  Agent: 'Starts subagents. Without it there are none.', Workflow: 'Many subagents from one script', AskUserQuestion: 'Questions with answers to click', ScheduleWakeup: 'Wakes itself later, for /loop',
  ReportFindings: 'Code review results as a list', ListAgents: 'Finds your other open sessions', Artifact: 'Publishes pages on claude.ai', SendUserFile: 'Hands you a file in the app', SendFeedback: 'Drafts feedback about Claude Code',
  SuggestPluginInstall: 'Suggests plugins', SearchPlugins: 'Looks for plugins', SuggestSkills: 'Suggests skills', Grep: 'Searches in files', Glob: 'Finds files by name', WebSearch: 'Searches the web', WebFetch: 'Reads web pages', Yield: 'Waits for what runs in the background',
  Bash: 'Runs commands', PowerShell: 'Runs commands', Read: 'Reads files', Edit: 'Changes files', Write: 'Writes files',
}

const familyOf = (i: Item): Family => {
  if (i.scope === 'fixed' || i.kind === 'tool') return 'core'
  if (i.kind === 'connector' || i.kind === 'mcp') return 'tools'
  if (i.kind === 'skill' || i.kind === 'agent') return 'skills'
  if (i.kind === 'hook') return 'hooks'
  return 'rules'
}

/** One thing a person would recognise: a connector, a file, a hook, or a bundle such as all skills. */
/** Things as the data that runs in the bolt: the heaviest first, each name with its tokens. */
export const spelled = (things: readonly { name: string; tokens: number }[]): string =>
  `${[...things].filter((x) => x.tokens > 0).sort((a, b) => b.tokens - a.tokens).slice(0, 80).map((x) => `${x.name.replace(/^mcp__(claude_ai_)?/, '').replace(/_+/g, ' ')} ${x.tokens}`).join('  ') || '0'}  `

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

/** Where a thing comes from. Every list can show one of these alone. */
export type Part = 'project' | 'global' | 'builtin' | 'account' | 'app'
export function partOf(x: Pick<Item, 'scope' | 'builtin' | 'name' | 'switch'> & { kind: Kind | Kinds }): Part {
  if (x.scope === 'project') return 'project'
  if (x.builtin) return 'builtin'
  if (x.kind === 'connector') return 'account'
  // No file on this computer names these: the Claude app, an editor or a plugin brings them along at the start.
  if (x.kind === 'mcp' ? !x.switch || x.switch.control === 'tool' : (x.kind === 'skill' || x.kind === 'agent') && !x.switch && x.name.includes(':')) return 'app'
  return 'global'
}
/** The name of such a part. What a person presses and what then opens are called the same. */
export function partName(many: string, part: Part): string {
  const first = many[0]!.toUpperCase() + many.slice(1)
  return { project: `This project's ${many}`, global: `Your global ${many}`, builtin: `Built-in ${many}`, account: `${first} of your account`, app: `${first} from an app` }[part]
}

const bundle = (i: Item): [string, string] => {
  if (i.scope === 'fixed') return [i.id, i.name]
  if (i.switch?.control === 'plugin') return [`plugin:${i.switch.key}`, `${i.switch.key.split('@')[0]} (plugin)`]
  if (i.kind === 'skill' || i.kind === 'agent') return [`${i.kind}s:${partOf(i)}`, partName(i.kind === 'skill' ? 'skills' : 'subagents', partOf(i))]
  return [i.id, readable(i.name)]
}

/** Scopes nothing can change. */
export const locked = (s: { scope: Scope }) => s.scope === 'fixed' || s.scope === 'rest'
/** Claude Code offers no switch for this, for example a server the Claude app adds. */
export const noSwitch = (s: Source) => !s.items.some((i) => i.switch && i.switch.choices.length > 0)

/** The Claude app gives some connectors to a session under a long id. Their names come with the report. */
let named: Report['names'] = {}
export const learnNames = (r: Report): Report => { named = r.names; return r }
/** The last way out is for what only old sessions had, and no file on this computer names any more. */
export const readable = (name: string) => (/^[0-9a-f]{8}[-_ ][0-9a-f]{4}/.test(name) ? named[name.replace(/[_ ]/g, '-')] ?? `Connector no longer listed (${name.slice(0, 8)})` : name)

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
  for (const x of p.timeline) if (x.when !== 'startup') out[x.at]! += tokensOf(x.chars)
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
  const unknown = Object.entries(d[p.id] ?? {}).filter(([id, s]) => loads(s) && !seen.has(id) && !id.startsWith('limit:')).length
  return { now: p.start_tokens, after: p.start_tokens - saved, saved, byScope, unknown }
}

/** Loaded in fewer sessions than this, a thing had no real chance to be used, so nothing is said against it. */
export const ENOUGH = 10
/** A connector, server or built-in tool nobody was seen to use, though enough sessions loaded it. For the rest, use cannot be observed. */
export const unusedTool = (s: Source) => (s.family === 'tools' || s.items[0]?.kind === 'tool') && s.used === 0 && !noSwitch(s) && loadedIn(s) >= ENOUGH
export const loadedIn = (s: Source) => Math.max(0, ...s.items.map((i) => i.loaded ?? 0))
export const idle = (p: Project) => startupSources(p).filter(unusedTool)
/** What may be said of a thing without a use, by the number of sessions that loaded it. */
export const noUse = (seen: number) => (seen >= ENOUGH ? `No use found in ${seen} sessions` : seen === 0 ? 'No use yet' : `No use yet, only in ${plural(seen, 'session')}`)

/** Any thing as a page knows it. */
export interface Thing { kind: string; name: string; switch: Switch | null }
/** Counts for each project the sessions that loaded a thing, over as many sessions as its uses were counted in. */
export function countLoaded(projects: readonly Project[], data: TimelineData | null): (project: string, x: Thing, id?: string) => number | undefined {
  if (!data) return () => undefined
  const switches = new Map(projects.flatMap((p) => p.items.flatMap((i) => (i.switch && i.switch.control !== 'hooks' && i.switch.control !== 'memory' ? [[i.id, refId(i.switch)] as const] : []))))
  const all = new Map(projects.map((p) => {
    const n = new Map<string, number>()
    for (const [, , on] of data.projects.find((l) => l.id === p.id)?.sessions.slice(-p.use_sessions) ?? []) {
      // One session counts once, however many of its things share a name or a switch.
      const keys = new Set(on.flatMap((i) => { const t = data.things[i]!; const s = switches.get(t.item); return [`id ${t.item}`, `${t.kind} ${t.name.toLowerCase()}`, ...(s ? [`ref ${s}`] : [])] }))
      for (const key of keys) n.set(key, (n.get(key) ?? 0) + 1)
    }
    return [p.id, n] as const
  }))
  return (project, x, id) => {
    const n = all.get(project)
    const own = x.switch && x.switch.control !== 'hooks' && x.switch.control !== 'memory' ? `ref ${refId(x.switch)}` : ''
    return n && Math.max(n.get(`id ${id}`) ?? 0, n.get(`${x.kind} ${x.name.toLowerCase()}`) ?? 0, n.get(own) ?? 0)
  }
}
export function withLoaded(projects: readonly Project[], count: ReturnType<typeof countLoaded>): Project[] {
  return projects.map((p) => ({ ...p, items: p.items.map((i) => { const n = count(p.id, i, i.id); return n === undefined ? i : { ...i, loaded: n } }) }))
}
export const sum = (xs: readonly Source[]) => xs.reduce((n, s) => n + s.tokens, 0)

export const k = (n: number): string => n >= 999_500 ? `${(n / 1e6).toFixed(1).replace('.0', '')}M` : (n >= 1000 ? `${(n / 1000).toFixed(n >= 99_950 ? 0 : 1).replace('.0', '')}k` : String(Math.round(n)))
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

export type Kinds = 'skill' | 'agent' | 'plugin' | 'connector' | 'mcp' | 'tool' | 'instructions' | 'memory' | 'hook'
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
export interface Session { id: string; start_tokens: number | null; started_at: number | null; claude_version: string | null; file_bytes: number; file_modified: number }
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

/** Claude Code keeps this much of the conversation's room free for its summary, whatever the room is. Measured on
 *  2.1.358 with two sizes, and the sessions here that ran full stop at the same distance. */
export const SPARE = 33_000
interface Named1 { name: string; /** How a value reads. */ say: (n: number) => string; /** A number of our own guard, where nobody else decides. `null`: a switch that is off. */ usual?: number | null }
/** The limits of Claude Code this app sets, in words. */
export const LIMITS: Readonly<Record<string, Named1>> = {
  autoCompactWindow: { name: 'Compact at', say: (n) => `${k(n - SPARE)} tokens` },
  CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: { name: 'Subagents at once', say: (n) => String(n) },
  CLAUDE_CODE_SUBAGENT_MODEL: { name: 'Model for subagents', say: String },
  CLAUDE_CODE_SUBAGENT_MODEL_FORCE: { name: 'Same model for every subagent', say: String },
  CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: { name: 'Subagents that start subagents', say: (n) => (n === 1 ? 'only Claude starts them' : plural(n, 'layer')) },
  bashOutputMaxChars: { name: 'Longest command output', say: (n) => `${k(n)} characters` },
  MAX_MCP_OUTPUT_TOKENS: { name: 'Longest connector answer', say: (n) => `${k(n)} tokens` },
  WAVETHUNDER_WEEK_NOTE: { name: 'Week: note', say: (n) => `at ${n}%`, usual: 60 },
  WAVETHUNDER_WEEK_SAVE: { name: 'Week: slow down', say: (n) => `at ${n}%`, usual: 70 },
  WAVETHUNDER_WEEK_WARN: { name: 'Week: nearly stop', say: (n) => `at ${n}%`, usual: 85 },
  WAVETHUNDER_WEEK_PAUSE: { name: 'Week: pause every session', say: (n) => `at ${n}%`, usual: 90 },
  WAVETHUNDER_CONTEXT_WARN: { name: 'Reminder of a full context', say: (n) => `at ${k(n)}`, usual: 200_000 },
  WAVETHUNDER_CONTEXT_STOP: { name: 'Only a handover', say: (n) => `at ${k(n)}`, usual: 400_000 },
  WAVETHUNDER_HELPERS_PER_HOUR: { name: 'New subagents in an hour', say: (n) => `at most ${n}`, usual: 8 },
  WAVETHUNDER_SHORTEST_WAIT: { name: 'Shortest wait', say: (n) => (n % 60 ? `${n} seconds` : plural(n / 60, 'minute')), usual: 240 },
  WAVETHUNDER_ASK_FOR_WEEK: { name: 'Look the week up', say: String, usual: null },
  WAVETHUNDER_HOURLY_NOTE: { name: 'Word of the hour', say: String, usual: null },
}
/** The number behind a limit's state, if it is one. */
export const amount = (s: State): number | null => (/^=\d+$/.test(s) ? Number(s.slice(1)) : null)
const DECIDES = 'Claude Code decides'

/** A name a person recognises for one switch. */
export function refName(r: Ref): string {
  if (r.control === 'memory') return 'Project memory'
  if (r.control === 'hooks') return 'All hooks'
  if (r.control === 'plugin') return `${r.key.split('@')[0]} plugin`
  if (r.control === 'limit') return LIMITS[r.key]?.name ?? r.key
  if (r.control === 'instructions') return r.key.split('/').slice(-2).join('/')
  if (r.control === 'guard') return r.key === 'status' ? 'Week and context in the terminal' : 'Usage guard'
  // The script says more than the program that runs it.
  if (r.control === 'hook') return (r.key.split(/\s+/).find((w) => /\.\w+["']?$/.test(w)) ?? r.key).replace(/["']/g, '').split('/').at(-1)!
  if (r.control === 'job') return `Background job ${r.key.split('.').at(-1)}`
  if (r.control === 'tool' && r.key.startsWith('mcp__')) return readable(r.key.slice(5).replace(/^claude_ai_/, '').replace(/_+/g, ' '))
  return r.key.replace(/^claude\.ai /, '').replace(/ MCP$/, '')
}
const STATE_LABEL: Record<Named, string> = { inherit: 'Not set here', on: 'On', name: 'Name only', manual: 'Only when you type it', off: 'Off', other: 'Set by hand' }
/** A state in words. A limit without one is left to Claude Code. */
export function sayState(r: Ref, s: State): string {
  if (r.control === 'limit' && s === 'inherit') {
    const l = LIMITS[r.key]
    return r.key.endsWith('_FORCE') || l?.usual === null ? STATE_LABEL.off : l?.usual ? `As usual, ${l.say(l.usual)}` : DECIDES
  }
  if (!s.startsWith('=')) return STATE_LABEL[s as Named]
  const n = amount(s)
  return n === null ? s.slice(1, 2).toUpperCase() + s.slice(2) : (LIMITS[r.key]?.say(n) ?? String(n))
}

/** The same, said for a place: a project without a setting follows global. */
export const stateWord = (setup: string | null, r: Ref, s: State) => (s !== 'inherit' ? sayState(r, s) : setup !== GLOBAL ? 'Follows global' : r.control === 'limit' ? sayState(r, s) : r.control === 'guard' ? 'Not in place' : 'Not set')

const KNOWN_FILE = /^(CLAUDE|AGENTS|MEMORY)(\.local)?\.md$/
/** A file is known by its words, not by its ending: `feedback_ask_first` is "Ask first". */
export function titleOf(e: { kind: Kinds; name: string }): string {
  if (e.kind === 'memory' && !KNOWN_FILE.test(e.name)) {
    const words = e.name.replace(/\.md$/, '').replace(/^(feedback|project|user|reference)[_-]/, '').replace(/[_-]+/g, ' ').trim()
    return words ? words[0]!.toUpperCase() + words.slice(1) : e.name
  }
  return e.kind === 'instructions' || e.kind === 'hook' ? plainFile(e.name) : readable(e.name)
}
/** Without its ending, and without one word broken off at it. */
export const plainFile = (name: string) => (KNOWN_FILE.test(name.split('/').at(-1)!) ? name : name.replace(/\.(md|sh|py|m?js|ts|cmd|rb)$/, ''))


/** A connector that was renamed keeps its key, so it gets its newest name in every project. */
export function visible(r: Report): Project[] {
  const names = new Map<string, string>()
  const list = r.projects.filter((p) => p.exists && !p.temporary)
  for (const p of [...list].sort((a, b) => b.last_used - a.last_used)) for (const i of p.items) if (i.kind === 'connector' && !names.has(i.id)) names.set(i.id, i.name)
  return list.map((p) => (p.items.some((i) => names.has(i.id) && names.get(i.id) !== i.name) ? { ...p, items: p.items.map((i) => ({ ...i, name: names.get(i.id) ?? i.name })) } : p))
}

/** Adds the parent folder when two projects share a name. */
export function labels(ps: readonly Project[]): Map<string, string> {
  const n = new Map<string, number>()
  for (const p of ps) n.set(p.name, (n.get(p.name) ?? 0) + 1)
  return new Map(ps.map((p) => [p.id, n.get(p.name)! > 1 ? `${p.name} (${p.path.split('/').at(-2) ?? ''})` : p.name]))
}

/** What a line about a setting has to know: what is set where, and what a thing weighs. */
export interface Ground {
  set: SetMap
  /** The lines speak of one session, which follows its project and not the global setup. */
  one?: boolean
  /** The most a switch weighs in any project, or what it weighed in the last session of this one. */
  size: (ref: string, project?: string) => number
  /** In how many sessions of a project a thing was loaded. */
  loaded: (project: string, x: Thing) => number
}
export function groundOf(projects: readonly Project[], set: SetMap, count: ReturnType<typeof countLoaded> = () => undefined): Ground {
  const sizes = new Map<string, number>()
  const own = new Map<string, Map<string, number>>()
  for (const p of projects) {
    const mine = new Map<string, number>()
    own.set(p.id, mine)
    for (const i of p.items) if (i.switch && i.when === 'startup') mine.set(refId(i.switch), (mine.get(refId(i.switch)) ?? 0) + i.tokens)
    for (const [ref, n] of mine) sizes.set(ref, Math.max(sizes.get(ref) ?? 0, n))
  }
  return { set, loaded: (project, x) => count(project, x) ?? 0, size: (ref, project) => (project !== undefined && own.has(project) ? own.get(project)!.get(ref) : sizes.get(ref)) ?? 0 }
}
/** What one change of a setting weighs at a start there, before and after. No number where nothing is known or nothing changes.
 *  What goes off can only save what this project loaded last time. What comes on is measured where it did load. */
export function weights(ground: Ground, setup: string | null, ref: string, [a, b]: readonly [State, State], past: boolean): { was?: number; now?: number } {
  if (a === b) return {}
  const most = ground.size(ref)
  const off = !past && setup !== null && loads(a) && !loads(b) ? ground.size(ref, setup) : most
  const some = (s: State, n: number) => { const x = cost(n, refName(parseRef(ref)), s); return x > 0 ? x : undefined }
  const [was, now] = [some(a, off), some(b, most)]
  return { ...(was ? { was } : {}), ...(now ? { now } : {}) }
}
