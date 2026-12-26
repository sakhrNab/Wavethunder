/** The limits Claude Code can be given, and what past sessions really did. */
import { type Drafts, GLOBAL, LIMITS, SPARE, type State, type Switch, above, amount, k, ownState, refId, sayState, stateOf } from './model'

export interface Limit extends Switch { kind: 'number' | 'model' | 'flag'; least?: number; most?: number; /** What Claude Code does by itself, or our guard, where that is one number. */ usual: number | null; /** It can be switched off. */ off?: boolean }
/** One past session: how full it got, how often it was compacted, and its subagents. */
export interface Did { id: string; at: number; peak: number; compactions: number; helpers: number; together: number; layers: number }
export interface Limits { limits: Limit[]; /** Sizes saved for one model with /autocompact. They come first. */ saved: [model: string, window: number][]; /** Settings found that decide about compacting before the limit does. */ first: string[]; past: { sessions: Did[]; models: Record<string, number> } }

export const COMPACT = 'autoCompactWindow'
export const AT_ONCE = 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS'
export const MODEL = 'CLAUDE_CODE_SUBAGENT_MODEL'
export const FORCE = 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE'
export const LAYERS = 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH'
export const COMMAND = 'bashOutputMaxChars'
export const ANSWER = 'MAX_MCP_OUTPUT_TOKENS'

/** Each of these switches compacting off altogether. */
const OFF = ['autoCompactEnabled', 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT']
export const switchedOff = (first: readonly string[]) => first.filter((x) => OFF.includes(x))

/** From the lightest to the heaviest. */
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'] as const

/** What is offered as a button. For compacting it is the size at which it happens. */
const PRESETS: Readonly<Record<string, readonly number[]>> = {
  [COMPACT]: [100_000, 150_000, 200_000, 300_000, 500_000, 1_000_000 - SPARE],
  [AT_ONCE]: [1, 2, 3, 5, 10],
  [LAYERS]: [1, 2],
  [COMMAND]: [10_000, 60_000, 128_000],
  [ANSWER]: [10_000, 50_000, 100_000],
  WAVETHUNDER_HELPERS_PER_HOUR: [4, 8, 12, 20],
  WAVETHUNDER_SHORTEST_WAIT: [60, 120, 240, 480],
}

/** A person thinks of the size at which Claude Code compacts. Its setting is the whole room, some of which stays free. */
export const toSetting = (key: string, n: number): State => `=${key === COMPACT ? n + SPARE : n}`
export const fromSetting = (key: string, s: State): number | null => { const n = amount(s); return n === null ? null : key === COMPACT ? n - SPARE : n }

/** Whose word counts now. */
export type Voice = 'here' | 'above' | 'team' | 'claude'
export const voiceOf = (l: Limit, setup: string, drafts: Drafts): Voice =>
  ownState(l, setup, drafts) !== 'inherit' ? 'here' : above(l, setup, drafts) === 'inherit' ? 'claude' : l.shared ? 'team' : 'above'

/** What Claude Code does by itself, as a person thinks of it. */
export const usualOf = (l: Limit) => (l.usual === null ? null : fromSetting(l.key, `=${l.usual}`))
/** What is set here, or what holds when nothing is. */
export const valueOf = (l: Limit, setup: string, drafts: Drafts): number | null => fromSetting(l.key, stateOf(l, setup, drafts)) ?? usualOf(l)

const bare = (key: string, s: State) => {
  if (key === 'WAVETHUNDER_SHORTEST_WAIT' && amount(s) !== null) return LIMITS[key]!.say(amount(s)!)
  const n = fromSetting(key, s); return n === null ? sayState({ control: 'limit', key }, s) : k(n) }
/** The buttons of one limit: first to leave it alone, then the usual values, and one of its own where that is none of them. */
export function optionsOf(l: Limit, setup: string, drafts: Drafts, one: boolean): { value: string; label: string }[] {
  const up = above(l, setup, drafts)
  const own = ownState(l, setup, drafts)
  const alone = up !== 'inherit' ? `${one ? 'Project' : l.shared ? 'Team' : 'Global'}: ${bare(l.key, up)}` : l.usual !== null ? `${l.off ? 'Usual' : 'Default'}: ${bare(l.key, toSetting(l.key, usualOf(l)!))}` : 'Claude decides'
  const values: State[] = l.kind === 'model' ? MODELS.map((m): State => `=${m}`) : (PRESETS[l.key] ?? []).map((n) => toSetting(l.key, n))
  // Not twice: what holds anyway is the first button.
  const list = values.filter((v) => v === own || (v !== up && !(up === 'inherit' && l.usual !== null && amount(v) === l.usual)))
  if (l.off && up !== 'off') list.push('off')
  if (own !== 'inherit' && !list.includes(own)) { list.push(own); list.sort((a, b) => (amount(a) ?? 0) - (amount(b) ?? 0)) }
  return [{ value: 'inherit', label: alone }, ...list.map((v) => ({ value: v, label: bare(l.key, v) }))]
}

export const waits = (l: Limit, setup: string, drafts: Drafts) => drafts[setup]?.[refId(l)] !== undefined || drafts[GLOBAL]?.[refId(l)] !== undefined

/** The axis for how full sessions got. Always the whole room, so it never moves under the hand that drags the line. */
export function room(fullest: number): { top: number; steps: number[] } {
  const step = 200_000
  const many = Math.ceil(Math.max(1_000_000, fullest) / step)
  return { top: many * step, steps: Array.from({ length: many }, (_, i) => (i + 1) * step) }
}
