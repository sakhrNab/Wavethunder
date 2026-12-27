/** The sessions that are open right now, and what of a change gets into them. A session keeps what it has loaded,
 *  but not everything it does: hooks, for one, stop at once. */
import { isGuards } from './rules'
import type { ScreenProps } from './App'
import type { Running } from './api'
import { VersionDiff } from './Changes'
import { GLOBAL, type Ref, type Version, counts, k, parseRef, plural } from './model'
import { hasOwn } from './One'
import { Button } from './ui/controls'
import './open.css'

const when = (t: number) => new Date(t * 1000).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** When a changed setting gets into a session that is already open. Hooks, permissions (subagents) and plugins are
 *  documented by Claude Code; so is that instructions and memory are read again at /clear and /compact. For skills
 *  only the general rule is, that most settings are read again at once. For connectors nothing is, so the safe
 *  answer is the next start. */
const REACH: Record<Ref['control'], [thing: string, when: string]> = {
  hooks: ['Hooks', 'at once'],
  agent: ['Subagents', 'at once'],
  tool: ['Tools', 'from their next start'],
  skill: ['Skills', 'most likely at once'],
  plugin: ['Plugins', 'after /reload-plugins there'],
  instructions: ['Instructions', 'after /clear or /compact there'],
  memory: ['Memory', 'after /clear or /compact there'],
  server: ['Connectors and servers', 'from their next start'],
  mcpjson: ['Connectors and servers', 'from their next start'],
  limit: ['Limits', 'most likely at once'],
  guard: ['The usage guard', 'at once'],
  hook: ['Hooks', 'at once'],
  job: ['Background jobs', 'at once'],
}
/** One short sentence for each kind of thing in these choices. */
export const reachText = (refs: readonly string[]) => [...new Set(refs.map((r) => REACH[isGuards(r) ? 'guard' : parseRef(r).control].join(' ')))].join('. ')

/** The open sessions a list of choices touches: global ones touch all. */
export const touched = (running: readonly Running[], setups: readonly string[]) => (setups.includes(GLOBAL) ? running : running.filter((r) => r.project !== null && setups.includes(r.project)))
/** What a list of choices does to the sessions that are open where it goes. Nothing where none is. */
export function ReachOpen({ running, setup, refs }: { running: readonly Running[]; setup: string; refs: readonly string[] }) {
  const n = touched(running, [setup]).length
  if (n === 0) return null
  return (
    <p className="reach-open">
      <b>{plural(n, 'session is', 'sessions are')} open {setup === GLOBAL ? 'on this computer' : 'here'}.</b> The change gets there: {lower(reachText(refs))}. What {n === 1 ? 'it has' : 'they have'} already loaded stays in the conversation until /clear or /compact.
    </p>
  )
}
const lower = (s: string) => s.slice(0, 1).toLowerCase() + s.slice(1)

const about = (v: Version, project: string) => v.changes.some((c) => c.setup === project || c.setup === GLOBAL)

export function OpenNow({ project, running, versions, setup, own }: ScreenProps) {
  const mine = running.filter((r) => r.project === project.id)
  if (mine.length === 0) return null
  return (
    <section className="open-now" aria-label="Open now">
      <h2>{plural(mine.length, 'session')} open now</h2>
      <ul>
        {mine.map((r) => {
          const size = setup.data?.sessions.find((s) => s.id === r.id)?.start_tokens
          const since = versions.filter((v) => v.at > r.started_at && counts(v, versions) && about(v, project.id))
          const refs = since.flatMap((v) => v.changes.filter((c) => c.setup === project.id || c.setup === GLOBAL).flatMap((c) => c.items.map((i) => `${i.control}:${i.key}`)))
          const texts = since.some((v) => v.changes.some((c) => c.files.length > 0))
          return (
            <li key={r.id}>
              <i className={`beat${r.busy ? ' busy' : ''}`} aria-hidden="true" />
              <p><b>{r.name || 'Without a name'}</b><small>{r.busy ? 'Working' : 'Waiting for you'}, open since {when(r.started_at)}{size ? `, started at ${k(size)}` : ''}{since.length === 0 && '. Nothing changed with Wavethunder since'}</small></p>
              <Button onClick={() => own.go(r.id)}>{hasOwn(own.state, r.id) ? 'Open its own setup' : 'Change only this session'}</Button>
              {since.length > 0 && (
                <div className="open-since">
                  <p><b>Changed since it opened.</b> {[refs.length > 0 && reachText(refs), texts && 'Texts after /clear or /compact there'].filter(Boolean).join('. ')}.</p>
                  {since.map((v) => <VersionDiff key={v.id} v={v} />)}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
