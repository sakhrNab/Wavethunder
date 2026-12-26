/** One session seen as a project of its own: what holds in the project is its default, and what differs is kept in a
 *  file only its start command names. */
import { ADDITIVE, type Drafts, GLOBAL, type Ground, type Project, type Ref, type Setup, type State, type Switch, refId, stateOf, unset } from './model'
import { isGuards } from './rules'

/** What differs in one session, per switch. */
export type Picks = Readonly<Record<string, State>>
export interface Own { session: string; project: string | null; made_at: number; /** It has a log, so it is gone on with and not begun. */ started: boolean; command: string; picks: (Ref & { state: State; at: number })[] }

export const picksOf = (o: Own | undefined): Picks => Object.fromEntries((o?.picks ?? []).map((p) => [refId(p), p.state]))

/** What the files say in the project, whoever says it. */
const settled = (s: Switch): State => stateOf(s, 'here', {})

/** What the project blocks one session cannot bring back for servers, files and subagents: those lists only add up. */
function offered(s: Switch): State[] {
  if (s.choices.length === 0) return []
  if (ADDITIVE.includes(s.control)) return settled(s) === 'off' ? [] : ['inherit', 'off']
  return s.control === 'skill' ? ['inherit', 'on', 'name', 'manual', 'off'] : ['inherit', 'on', 'off']
}
export const forOne = <S extends Switch>(s: S): S => ({ ...s, own: 'inherit', inherited: settled(s), shared: false, choices: offered(s) })

export const projectForOne = (p: Project): Project => ({ ...p, items: p.items.map((i) => (i.switch ? { ...i, switch: forOne(i.switch) } : i)) })
export const setupForOne = (s: Setup): Setup => ({ ...s, hooks: forOne(s.hooks), memory: forOne(s.memory), entries: s.entries.map((e) => (e.switch ? { ...e, switch: forOne(e.switch) } : e)) })

/** The lines of a review ask what holds above. For one session that is its project. */
export function groundForOne(ground: Ground, project: string, seen: readonly Switch[]): Ground {
  const above = new Map((ground.set[GLOBAL] ?? []).map((x) => [refId(x), x]))
  for (const x of ground.set[project] ?? []) if (!(ADDITIVE.includes(x.control) && above.get(refId(x))?.state === 'off')) above.set(refId(x), x)
  for (const s of seen) above.set(refId(s), { control: s.control, key: s.key, state: settled(s) })
  return { ...ground, one: true, set: { [GLOBAL]: [...above.values()] } }
}

/** What the project does already is no difference. */
export const differing = (picks: Picks, ground: Ground): Picks => Object.fromEntries(Object.entries(picks).filter(([ref, state]) => {
  const up = ground.set[GLOBAL]?.find((x) => refId(x) === ref)?.state ?? unset(ref.slice(0, ref.indexOf(':')) as Ref['control'])
  return state !== 'inherit' && state !== up
}))

/** Choices made after an open session began cannot be in it yet. The guard's lines are: it reads them at every call. */
export const since = (o: Own | undefined, opened: number) => (o?.picks ?? []).filter((p) => p.at > opened && !isGuards(refId(p))).length
export const draftsForOne = (project: string, picks: Picks): Drafts => ({ [project]: picks })
