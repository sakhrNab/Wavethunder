/** The kinds of things a project loads, as the places on the left and the lists behind them name them. */
import { type Drafts, type Entry, type Kinds, type Setup, type State, cost, loads, stateOf } from './model'
import type { IconName } from './ui/controls'

export type Tab = Exclude<Kinds, 'mcp'> | 'session'
export interface Kind { id: Tab; label: string; one: string; many: string; icon: IconName; family: string; is: (e: Entry) => boolean; about: string }

export const KINDS: readonly Kind[] = [
  { id: 'skill', label: 'Skills', one: 'skill', many: 'skills', icon: 'skill', family: 'skills', is: (e) => e.kind === 'skill', about: 'Claude reads every name and description at the start, and the full text only when it uses one.' },
  { id: 'agent', label: 'Subagents', one: 'subagent', many: 'subagents', icon: 'agent', family: 'skills', is: (e) => e.kind === 'agent', about: 'Helpers Claude can start. Each adds its description at the start.' },
  { id: 'plugin', label: 'Plugins', one: 'plugin', many: 'plugins', icon: 'plugin', family: 'skills', is: (e) => e.kind === 'plugin', about: 'A plugin brings its own skills, subagents, hooks and servers. One switch covers all of it.' },
  { id: 'connector', label: 'Connectors', one: 'connector', many: 'connectors', icon: 'connector', family: 'tools', is: (e) => e.kind === 'connector' || e.kind === 'mcp', about: 'Connectors and MCP servers. Each adds the names of its tools and its own instructions.' },
  { id: 'tool', label: 'Built-in tools', one: 'built-in tool', many: 'built-in tools', icon: 'tool', family: 'core', is: (e) => e.kind === 'tool', about: 'Tools that come with Claude Code. Claude reads the whole description of each one at every start, used or not.' },
  { id: 'instructions', label: 'Instructions', one: 'instruction file', many: 'instruction files', icon: 'instructions', family: 'rules', is: (e) => e.kind === 'instructions', about: 'CLAUDE.md and rules files. Claude follows them from the first message.' },
  { id: 'memory', label: 'Memory', one: 'memory', many: 'memories', icon: 'memory', family: 'rules', is: (e) => e.kind === 'memory', about: 'What Claude wrote down about this project. Every project has its own.' },
  { id: 'hook', label: 'Hooks', one: 'hook', many: 'hooks', icon: 'hook', family: 'hooks', is: (e) => e.kind === 'hook', about: 'Scripts that run by themselves and can add text at the start, on each message or around each tool.' },
  { id: 'session', label: 'Sessions', one: 'session', many: 'sessions', icon: 'session', family: 'core', is: () => false, about: '' },
]
export const kindOf = (t: string | null): Kind => KINDS.find((x) => x.id === (t === 'mcp' ? 'connector' : t)) ?? KINDS[0]!
export const iconOf = (kind: Kinds): IconName => kindOf(kind).icon

const DAY = 86_400
export const ago = (t: number) => {
  const d = Math.floor((Date.now() / 1000 - t) / DAY)
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`
}

/** The one switch behind an entry. Hooks and memory have a single switch for all of them. */
export const switchOf = (e: Entry, setup: Setup) => (e.kind === 'hook' ? setup.hooks : e.kind === 'memory' ? setup.memory : e.switch)
export const stateIn = (e: Entry, setup: Setup, drafts: Drafts): State => {
  const s = switchOf(e, setup)
  return s ? stateOf(s, setup.id, drafts) : 'on'
}
export const sizeOf = (list: readonly Entry[], setup: Setup, drafts: Drafts) =>
  list.reduce((n, e) => n + (e.when === 'startup' ? cost(e.tokens, e.name, stateIn(e, setup, drafts)) : 0), 0)
/** The things of one kind. A connector that was renamed is listed once, not again under its old name without a size. */
export function entriesOf(k: Kind, setup: Setup): Entry[] {
  const list = setup.entries.filter(k.is)
  const sized = new Set(list.filter((e) => e.kind === 'connector' && e.tokens > 0).map((e) => e.name.toLowerCase()))
  return list.filter((e) => e.kind !== 'connector' || e.tokens > 0 || !sized.has(e.name.toLowerCase()))
}
/** How many things of a kind load. For sessions, how many there are. */
export const countOf = (k: Kind, setup: Setup, drafts: Drafts) =>
  k.id === 'session' ? setup.sessions.length : entriesOf(k, setup).filter((e) => loads(stateIn(e, setup, drafts))).length
/** Every switch of a setup, by what it switches. */
export const switchesOf = (s: Setup) => [s.hooks, s.memory, ...s.entries.flatMap((e) => (e.switch ? [e.switch] : []))]
