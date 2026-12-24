export type Kind = 'connector' | 'mcp' | 'skill' | 'agent' | 'instructions' | 'memory' | 'hook' | 'system'
/** `rest` is the measured start minus everything the session log lists. It is never called fixed. */
export type Scope = 'fixed' | 'global' | 'project' | 'rest'
export type When = 'startup' | 'message' | 'tool'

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
export interface Report { generated: number; projects: Project[]; features: Feature[] }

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
  if (i.kind === 'skill') return [`skills:${i.scope}`, i.scope === 'global' ? 'Your global skills' : "This project's skills"]
  if (i.kind === 'agent') return [`agents:${i.scope}`, i.scope === 'global' ? 'Your global subagents' : "This project's subagents"]
  return [i.id, readable(i.name)]
}

export const locked = (s: { scope: Scope }) => s.scope === 'fixed' || s.scope === 'rest'

/** A connector with no name is recorded under a long id. */
const readable = (name: string) => (/^[0-9a-f]{8}[-_ ][0-9a-f]{4}/.test(name) ? `Unnamed connector (${name.slice(0, 8)})` : name)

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

/** Switched-off source ids per project id. */
export type Off = Readonly<Record<string, readonly string[]>>
export const isOff = (off: Off, projectId: string, sourceId: string) => off[projectId]?.includes(sourceId) ?? false

export interface Totals { now: number; after: number; saved: number; byScope: Record<Scope, number> }

/** Only startup sources change the startup total. */
export function totals(p: Project, off: Off): Totals {
  const byScope: Record<Scope, number> = { global: 0, project: 0, fixed: 0, rest: 0 }
  let saved = 0
  for (const s of startupSources(p)) {
    if (!locked(s) && isOff(off, p.id, s.id)) saved += s.tokens
    else byScope[s.scope] += s.tokens
  }
  return { now: p.start_tokens, after: p.start_tokens - saved, saved, byScope }
}

/** Tools that load here with no use found. Only tools: for the rest, use cannot be observed. */
export const idle = (p: Project) => startupSources(p).filter((s) => s.family === 'tools' && s.used === 0)
export const sum = (xs: readonly Source[]) => xs.reduce((n, s) => n + s.tokens, 0)

export type Choice = 'everywhere' | 'only' | 'off'
const without = (off: Off, projectId: string, sourceId: string) => (off[projectId] ?? []).filter((x) => x !== sourceId)

/** The other projects that load this too. With none, "everywhere" and "only here" mean the same. */
export const othersWith = (ps: readonly Project[], here: string, sourceId: string) =>
  ps.filter((p) => p.id !== here && sourcesOf(p).some((s) => s.id === sourceId))

export function choiceOf(off: Off, ps: readonly Project[], here: string, sourceId: string): Choice {
  if (isOff(off, here, sourceId)) return 'off'
  const others = othersWith(ps, here, sourceId)
  return others.length > 0 && others.every((p) => isOff(off, p.id, sourceId)) ? 'only' : 'everywhere'
}

/** `everywhere` and `only` also decide for the other projects; `off` touches this project alone. */
export function choose(off: Off, ps: readonly Project[], here: string, sourceIds: readonly string[], choice: Choice): Off {
  const next: Record<string, readonly string[]> = { ...off }
  for (const id of sourceIds) {
    if (choice === 'off') {
      next[here] = [...without(next, here, id), id]
      continue
    }
    for (const p of ps) {
      if (!sourcesOf(p).some((s) => s.id === id)) continue
      const rest = without(next, p.id, id)
      next[p.id] = choice === 'only' && p.id !== here ? [...rest, id] : rest
    }
  }
  return next
}

/** One project only: the plain on/off switch. */
export function flip(off: Off, here: string, sourceIds: readonly string[], on: boolean): Off {
  const rest = (off[here] ?? []).filter((x) => !sourceIds.includes(x))
  return { ...off, [here]: on ? rest : [...rest, ...sourceIds] }
}

export const k = (n: number): string => n >= 999_500 ? `${(n / 1e6).toFixed(1).replace('.0', '')}M` : (n >= 1000 ? `${(n / 1000).toFixed(n >= 99_950 ? 0 : 1).replace('.0', '')}k` : String(Math.round(n)))
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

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
