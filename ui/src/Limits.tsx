/** How far Claude Code may go: how full a conversation gets before it is compacted, how many subagents run and on
 *  which model, and how long one answer may be. Every limit stands beside what the sessions here really did. */
import { type ReactNode, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { useLimits } from './api'
import { ANSWER, AT_ONCE, COMMAND, COMPACT, FORCE, LAYERS, type Limit, MODEL, MODELS, axis, fromSetting, optionsOf, toSetting, usualOf, valueOf, voiceOf } from './limit'
import { GLOBAL, LIMITS, SPARE, type State, forgetOne, k, loads, pick, plural, refId, sayState, stateOf } from './model'
import { forOne } from './alone'
import { Button, Segmented, Switch } from './ui/controls'
import { Swap } from './ui/diff'
import { Reading } from './ui/reading'
import { Wall } from './ui/wall'
import './limits.css'

const day = (t: number) => new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })
const when = (t: number) => new Date(t * 1000).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

type Place = Pick<ScreenProps, 'drafts' | 'setDrafts'> & { /** Where a choice goes: one project, or all of them. */ setup: string; one: boolean }

/** Whose word counts, or what will change, with the way back. */
function Stand({ l, setup, drafts, setDrafts, one }: { l: Limit } & Place) {
  const ref = refId(l)
  const at = drafts[setup]?.[ref] !== undefined ? setup : drafts[GLOBAL]?.[ref] !== undefined ? GLOBAL : null
  const voice = voiceOf(l, setup, drafts)
  if (at !== null) {
    return (
      <span className="stand">
        <Swap was={sayState(l, stateOf(l, setup, {}))} now={sayState(l, stateOf(l, setup, drafts))} />
        {at !== setup && <small>Global</small>}
        <Button icon="undo" label={`Undo the change to ${LIMITS[l.key]!.name}`} onClick={() => setDrafts(forgetOne(drafts, at, ref))}>Undo</Button>
      </span>
    )
  }
  if (voice !== 'here') return <span className="stand"><small>{voice === 'claude' ? "Claude Code's own" : voice === 'team' ? "From the project's shared file" : one ? 'Like the project' : 'From your global setup'}</small></span>
  return <span className="stand"><small>{setup === GLOBAL ? 'Set for every project' : 'Set here'}</small><Button variant="bare" icon="undo" label="Leave it to what is above" onClick={() => setDrafts(pick(drafts, setup, l, 'inherit'))} /></span>
}

function Choice({ l, ...at }: { l: Limit } & Place) {
  const { setup, drafts, setDrafts, one } = at
  const own = drafts[setup]?.[refId(l)] ?? l.own
  return <Segmented label={LIMITS[l.key]!.name} value={own as string} options={optionsOf(l, setup, drafts, one)} onChange={(v) => setDrafts(pick(drafts, setup, l, v as State))} />
}

const Block = ({ l, title, children, ...at }: { l: Limit; title?: string; children: ReactNode } & Place) => (
  <section className="limit">
    <header><h2>{title ?? LIMITS[l.key]!.name}</h2><Stand l={l} {...at} /></header>
    {children}
  </section>
)

export function LimitsPage({ project, names, drafts, setDrafts, setup, version, one }: ScreenProps) {
  const [scope, setScope] = useState<'here' | 'all'>('here')
  const all = scope === 'all' && !one
  const id = all ? GLOBAL : project.id
  const load = useLimits(id, version)
  const { data } = load
  const by = useMemo(() => new Map((data?.limits ?? []).map((l) => [l.key, one ? forOne(l) : l])), [data, one])
  const which = !one && <Segmented label="Where these limits hold" value={scope} options={[{ value: 'here', label: names.get(project.id)! }, { value: 'all', label: 'Every project' }]} onChange={setScope} />
  if (!data) return <main className="limits scroll"><header><div><h1>Limits</h1><Reading what="Reading how far past sessions went." load={load} /></div>{which}</header></main>

  const at: Place = { setup: id, drafts, setDrafts, one: !!one }
  const [compact, once, model, force, layers, command, answer] = [COMPACT, AT_ONCE, MODEL, FORCE, LAYERS, COMMAND, ANSWER].map((x) => by.get(x)!) as [Limit, Limit, Limit, Limit, Limit, Limit, Limit]
  const done = data.past.sessions
  const place = all ? 'in any project' : 'here'
  const fullest = Math.max(0, ...done.map((d) => d.peak))
  const line = valueOf(compact, id, drafts)!
  // Claude Code stops a little before or after the line, so only what is clearly beyond counts.
  const past = done.filter((d) => d.peak > line + 5000).length
  const room = axis(Math.max(fullest, line), 200_000, Math.max(1_000_000, fullest))
  const many = axis(Math.max(0, ...done.map((d) => d.together), voiceOf(once, id, drafts) === 'claude' ? 0 : valueOf(once, id, drafts) ?? 0), 8)
  const every = Math.max(1, Math.ceil(done.length / 9))
  /** Its date, for some of the lines and only once a day. */
  const mark = (i: number, step = every) => (i % step === 0 && (i === 0 || day(done[i]!.at) !== day(done[i - step]!.at)) ? day(done[i]!.at) : '')
  const helped = done.filter((d) => d.helpers > 0)
  const deepest = Math.max(0, ...done.map((d) => d.layers))
  const waiting = (l: Limit) => drafts[id]?.[refId(l)] !== undefined || drafts[GLOBAL]?.[refId(l)] !== undefined
  const wall = (l: Limit) => ({
    at: valueOf(l, id, drafts), was: waiting(l) ? valueOf(l, id, {}) : null, mine: voiceOf(l, id, drafts) === 'here', waits: waiting(l),
    least: fromSetting(l.key, `=${l.least!}`)!, most: fromSetting(l.key, `=${l.most!}`)!, set: (n: number) => setDrafts(pick(drafts, id, l, toSetting(l.key, n))),
  })
  const used = MODELS.map((m) => ({ m, n: data.past.models[m] ?? 0 }))
  const runs = used.reduce((n, x) => n + x.n, 0)
  const chosen = stateOf(model, id, drafts)
  const seenCompact = done.reduce((n, d) => n + d.compactions, 0)

  return (
    <main className="limits scroll">
      <header>
        <div>
          <h1>{one ? 'This session compacts' : all ? 'Every session compacts' : 'Sessions here compact'} at {k(line)}</h1>
          <p className="lead">
            Claude reads the whole conversation again for every answer, so a full one makes each answer cost more. Compacting puts a summary in place of the older part, and details can get lost.
            {done.length > 0 && ` ${past === 0 ? 'None' : past} of the last ${plural(done.length, 'session')} went past ${k(line)}.`} Move the line to where it should happen.
          </p>
        </div>
        {which}
      </header>

      <Block l={compact} {...(done.length > 0 ? { title: `How full the last ${plural(done.length, 'session')} got, in tokens` } : {})} {...at}>
        {done.length > 0 && <Wall label="Compact at" none="" step={5000} say={k} {...wall(compact)} {...room}
          runs={done.map((d, i) => ({ id: d.id, n: d.peak, mark: mark(i), text: `${when(d.at)}: up to ${k(d.peak)} tokens${d.compactions ? `, compacted ${plural(d.compactions, 'time')}` : ''}` }))} />}
        <div className="limit-choice"><Choice l={compact} {...at} /><p>{voiceOf(compact, id, drafts) === 'claude' ? 'Claude Code picks this itself for current models. A model with only 200k of room compacts near its end.' : `Claude Code calls this a window of ${sayWindow(compact, id, drafts)}, because it keeps 33k free for the summary.`}{seenCompact > 0 && ` These sessions were compacted ${plural(seenCompact, 'time')}, by hand or by Claude Code.`}</p></div>
        {!one && data.saved.map(([m, n]) => <p key={m} className="limit-saved">For {m} you saved {k(n - SPARE)} with /autocompact. For that model it comes before this limit.</p>)}
      </Block>

      <div className="limit-pair">
        <Block l={once} {...at}>
          <p>{helped.length ? `${helped.length} of ${plural(done.length, 'session')} used subagents, at most ${Math.max(...helped.map((d) => d.together))} at the same moment.` : 'No session here used a subagent.'} Beyond the limit Claude Code refuses to start another.</p>
          {helped.length > 0 && <Wall label="Subagents at once" none={`Usual: ${usualOf(once)}`} step={1} say={String} {...wall(once)} {...many}
            runs={helped.slice(0, 20).map((d) => ({ id: d.id, n: d.together, mark: '', text: `${when(d.at)}: ${plural(d.helpers, 'subagent')}, at most ${d.together} at once` }))} />}
          <Choice l={once} {...at} />
        </Block>
        <div>
          <Block l={model} {...at}>
            {runs > 0 ? (
              <figure className="models">
                <div aria-hidden="true">{used.filter((x) => x.n > 0).map((x) => <i key={x.m} className={x.m} style={{ flexGrow: x.n }} />)}</div>
                <figcaption>{used.map((x) => <span key={x.m} className={x.m}><i aria-hidden="true" />{sayState(model, `=${x.m}`)}<b>{x.n}</b></span>)}</figcaption>
              </figure>
            ) : <p>No subagent ran here yet.</p>}
            <Choice l={model} {...at} />
            {chosen === 'inherit' ? <p>Now Claude, or the subagent's own file, says which model it runs on.</p> : (
              <div className="limit-force">
                <Switch on={loads(stateOf(force, id, drafts))} label="That model for every subagent" onChange={(v) => setDrafts(pick(drafts, id, force, v ? 'on' : force.inherited === 'on' ? 'off' : 'inherit'))} />
                <p>{loads(stateOf(force, id, drafts)) ? `Every subagent runs on ${sayState(model, chosen)}, whatever it asks for.` : `${sayState(model, chosen)} is only the default. A subagent that asks for another model still gets it.`}</p>
                {waiting(force) && <Stand l={force} {...at} />}
              </div>
            )}
          </Block>
          <Block l={layers} {...at}>
            <p>A subagent can start subagents of its own. With 1 only Claude itself can.{deepest > 0 && ` The deepest ${place} was ${deepest}.`}</p>
            <Choice l={layers} {...at} />
          </Block>
        </div>
      </div>

      <div className="limit-pair">
        <Block l={command} {...at}>
          <p>In characters. What a command prints beyond this goes to a file, and Claude gets a short preview and the way to it.</p>
          <Choice l={command} {...at} />
        </Block>
        <Block l={answer} {...at}>
          <p>In tokens. The most one connector or MCP tool may put into the conversation at a time.</p>
          <Choice l={answer} {...at} />
        </Block>
      </div>
      {setup.data && !all && !one && setup.data.shared_with.length > 0 && <p className="limits-foot">{plural(setup.data.shared_with.length, 'other folder')} of the same repository {setup.data.shared_with.length === 1 ? 'shares' : 'share'} these limits.</p>}
    </main>
  )
}

const sayWindow = (l: Limit, setup: string, drafts: ScreenProps['drafts']) => k(Number(stateOf(l, setup, drafts).slice(1)))
