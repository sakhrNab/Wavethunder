/** Turns the advice of Claude or Codex into choices. A choice waits for Apply like any other. */
import { type Drafts, type Project, type Ref, type SetMap, type State, type Switch, ADDITIVE, GLOBAL, flipOne, forgetOne, inProject, loads, pick, refId, stateOf } from './model'

export type Act = 'off' | 'name' | 'manual' | 'shorten'
export interface Tip extends Ref { act: Act; why: string; /** Projects that need it, where the advice is about all of them. */ keep: string[] }
export interface Advice { tool: Tool; model: string | null; made_at: number; summary: string; tokens_in: number; tokens_out: number; tips: Tip[] }
export type Tool = 'claude' | 'codex'
export interface AdviceState { tools: Tool[]; asking: { setup: string | null; tool: Tool; since: number } | null; problem: string | null; advice: Advice | null }
export const TOOL: Record<Tool, string> = { claude: 'Claude', codex: 'Codex' }

/** One switch a tip wants to stand in a certain way. */
interface Want { setup: string; s: Switch; to: Exclude<State, 'inherit'> }
interface Where { projects: readonly Project[]; set: SetMap; /** The switches of the setup the advice is about. */ switches: ReadonlyMap<string, Switch> }

/** What has to be switched for one tip. For all projects: once globally where that is possible, with the projects that
 *  need it set on; else in each project that loads it and does not need it. */
export function wants(t: Tip, about: string, { projects, set, switches }: Where): Want[] {
  const to = t.act
  if (to === 'shorten') return []
  const id = refId(t)
  const s = switches.get(id)
  if (about !== GLOBAL) return s?.choices.length ? [{ setup: about, s, to }] : []
  if (!ADDITIVE.includes(t.control)) {
    if (!s?.choices.length) return []
    const here = (p: Project): Want => ({ setup: p.id, s: inProject(p, s, set), to: 'on' })
    return [{ setup: GLOBAL, s, to }, ...projects.filter((p) => t.keep.includes(p.id)).map(here)]
  }
  return projects.filter((p) => !t.keep.includes(p.id)).flatMap((p) => {
    const mine = p.items.find((i) => i.switch && refId(i.switch) === id)?.switch
    return mine?.choices.length ? [{ setup: p.id, s: mine, to }] : []
  })
}

const stands = ({ setup, s, to }: Want, d: Drafts) => { const now = stateOf(s, setup, d); return to === 'on' ? loads(now) : to === 'off' ? !loads(now) : now === to || now === 'off' }

/** `done`: it is so already. `waits`: a choice for it waits. `open`: nothing was done about it. */
export type Standing = 'open' | 'waits' | 'done' | 'none'
export function standing(list: readonly Want[], d: Drafts): Standing {
  if (list.length === 0) return 'none'
  if (list.every((w) => stands(w, {}))) return 'done'
  return list.every((w) => stands(w, d)) ? 'waits' : 'open'
}

/** The projects that need it are set first, so that they are on whatever comes globally. */
export const take = (list: readonly Want[], d: Drafts): Drafts =>
  list.reduce((all, w) => (stands(w, all) && w.to !== 'on' ? all : w.to === 'off' ? flipOne(all, w.setup, w.s, false) : pick(all, w.setup, w.s, w.to)), d)
export const leave = (list: readonly Want[], d: Drafts): Drafts => list.reduce((all, w) => forgetOne(all, w.setup, refId(w.s)), d)
