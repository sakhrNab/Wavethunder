/** How far Claude Code may go: how full a conversation gets before it is compacted, how many subagents run and on
 *  which model, and how long one answer may be. Every limit stands beside what the sessions here really did. */
import { type ReactNode, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { useLimits } from './api'
import { ANSWER, AT_ONCE, COMMAND, COMPACT, FORCE, LAYERS, type Limit, MODEL, MODELS, fromSetting, optionsOf, room, switchedOff, toSetting, usualOf, valueOf, voiceOf } from './limit'
import { GLOBAL, LIMITS, SPARE, type State, forgetOne, k, loads, pick, plural, refId, sayState, stateOf } from './model'
import { forOne } from './alone'
import { Button, Segmented, Switch } from './ui/controls'
import { Swap } from './ui/diff'
import { Reading } from './ui/reading'
import { Wall } from './ui/wall'
import './limits.css'

const when = (t: number) => new Date(t * 1000).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Claude Code stops a little before or after the line, so only what is clearly beyond counts. */
const LOOSE = 5000

export type Place = Pick<ScreenProps, 'drafts' | 'setDrafts'> & { /** Where a choice goes: one project, or all of them. */ setup: string; one: boolean }

/** Whose word counts where it is not Claude Code's own, or what will change, with the way back. */
export function Stand({ l, setup, drafts, setDrafts, one }: { l: Limit } & Place) {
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
  if (voice === 'claude') return null
  if (voice !== 'here') return <span className="stand"><small>{voice === 'team' ? "From the project's shared file" : one ? 'Like the project' : 'From your global setup'}</small></span>
  return <span className="stand"><small>{setup === GLOBAL ? 'Set for every project' : 'Set here'}</small><Button variant="bare" icon="undo" label="Leave it to what is above" onClick={() => setDrafts(pick(drafts, setup, l, 'inherit'))} /></span>
}

export function Choice({ l, ...at }: { l: Limit } & Place) {
  const { setup, drafts, setDrafts, one } = at
  const own = drafts[setup]?.[refId(l)] ?? l.own
  return <Segmented label={LIMITS[l.key]!.name} value={own as string} options={optionsOf(l, setup, drafts, one)} onChange={(v) => setDrafts(pick(drafts, setup, l, v as State))} />
}

export const Block = ({ l, title, children, ...at }: { l: Limit; title?: string; children: ReactNode } & Place) => (
  <section className="limit">
    <header><h2>{title ?? LIMITS[l.key]!.name}</h2><Stand l={l} {...at} /></header>
    {children}
  </section>
)

export function LimitsPage({ project, names, drafts, setDrafts, setup, version, one }: ScreenProps) {
  const [scope, setScope] = useState<'here' | 'all'>('here')
  /** Where the line is held while it is dragged. It is a choice only once it is let go. */
  const [held, setHeld] = useState<number | null>(null)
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
  const stands = valueOf(compact, id, drafts)!
  const line = held ?? stands
  const past = done.filter((d) => d.peak > line + LOOSE).length
  // Where no session came near, the limit does not matter yet, and a few lines say so.
  const calm = fullest < usualOf(compact)! / 2
  const shown = [...done].sort((a, b) => b.peak - a.peak).slice(0, calm ? 5 : undefined)
  const off = switchedOff(data.first)
  const other = data.first.filter((x) => !off.includes(x))
  const helped = done.filter((d) => d.helpers > 0)
  const deepest = Math.max(0, ...done.map((d) => d.layers))
  const waiting = (l: Limit) => drafts[id]?.[refId(l)] !== undefined || drafts[GLOBAL]?.[refId(l)] !== undefined
  const used = MODELS.map((m) => ({ m, n: data.past.models[m] ?? 0 }))
  const runs = used.reduce((n, x) => n + x.n, 0)
  const chosen = stateOf(model, id, drafts)
  const seenCompact = done.reduce((n, d) => n + d.compactions, 0)
  const compacted = done.filter((d) => d.compactions > 0).length

  return (
    <main className="limits scroll">
      <header>
        <div>
          <h1>{off.length > 0 ? 'Automatic compacting is off' : `${one ? 'This session compacts' : 'New sessions compact'} at ${k(line)}`}</h1>
          <p className="lead">
            A fuller conversation makes every answer cost more. Compacting replaces the older part with a summary, and details can get lost.
            {all && ' A project with a limit of its own keeps it.'}
            {done.length > 0 && <b> {calm && past === 0 ? `The fullest session ${place} reached ${k(fullest)}, so this limit has not mattered yet.` : `${past === 0 ? 'None' : past} of the last ${plural(done.length, 'session')} went further.`}</b>}
          </p>
        </div>
        {which}
      </header>

      <Block l={compact} {...(done.length > 0 ? { title: `How full ${calm ? `the ${plural(shown.length, 'fullest session', 'fullest sessions')}` : `the last ${plural(done.length, 'session')}`} got, in tokens` } : {})} {...at}>
        {done.length > 0 && (
          <Wall
            label="Compact at" low={calm} step={5000} loose={LOOSE} say={k} {...room(fullest)}
            at={line} was={waiting(compact) || held !== null ? valueOf(compact, id, {}) : null} mine={held !== null || voiceOf(compact, id, drafts) === 'here'} waits={held !== null || waiting(compact)} held={held !== null}
            least={fromSetting(COMPACT, `=${compact.least!}`)!} most={fromSetting(COMPACT, `=${compact.most!}`)!}
            hold={setHeld} drop={() => { if (held !== null && held !== stands) setDrafts(pick(drafts, id, compact, toSetting(COMPACT, held))); setHeld(null) }}
            runs={shown.map((d) => ({ id: d.id, n: d.peak, ended: d.compactions > 0, text: `${when(d.at)}: up to ${k(d.peak)} tokens${d.compactions ? `, compacted ${plural(d.compactions, 'time')}` : ''}` }))}
          />
        )}
        <div className="limit-choice"><Choice l={compact} {...at} /><p>{voiceOf(compact, id, drafts) === 'claude' ? 'Claude Code picks this itself for current models. A model with only 200k of room compacts near its end.' : `Claude Code's own setting will show ${sayWindow(compact, id, drafts)}: 33k stays free for the summary.`}{seenCompact > 0 && ` ${plural(compacted, 'session was', 'sessions were')} compacted, ${plural(seenCompact, 'time')} in all, by hand or by Claude Code: a bright end marks them.`}</p></div>
        {off.length > 0 && <p className="limit-saved"><b>{off.join(' and ')}</b> in your settings {off.length === 1 ? 'switches' : 'switch'} it off. This limit counts once that is gone.</p>}
        {off.length === 0 && other.length > 0 && <p className="limit-saved"><b>{other.join(' and ')}</b> in your settings {other.length === 1 ? 'decides' : 'decide'} before this limit does.</p>}
        {(all || drafts[id]?.[refId(compact)] === undefined) && data.saved.map(([m, n]) => <p key={m} className="limit-saved">For {m} you saved {k(n - SPARE)} with /autocompact. For that model it comes before this limit.</p>)}
      </Block>

      <div className="limit-pair">
        <Block l={once} {...at}>
          <p>{helped.length ? `${helped.length} of ${plural(done.length, 'session')} used subagents, at most ${Math.max(...helped.map((d) => d.together))} at the same moment.` : `No session ${place} used a subagent.`} Beyond the limit Claude Code refuses to start another.</p>
          <Choice l={once} {...at} />
        </Block>
        <div>
          <Block l={model} {...at}>
            {runs > 0 ? (
              <>
              <p>{plural(runs, 'subagent')} ran {place}, by model:</p>
              <figure className="models">
                <div aria-hidden="true">{used.filter((x) => x.n > 0).map((x) => <i key={x.m} className={x.m} style={{ flexGrow: x.n }} />)}</div>
                <figcaption>{used.map((x) => <span key={x.m} className={x.m}><i aria-hidden="true" />{sayState(model, `=${x.m}`)}<b>{x.n}</b></span>)}</figcaption>
              </figure>
              </>
            ) : <p>No subagent ran {place} yet.</p>}
            <Choice l={model} {...at} />
            {chosen === 'inherit' ? <p>Now Claude, or the subagent's own file, says which model it runs on.</p> : (
              <div className="limit-force">
                <Switch on={loads(stateOf(force, id, drafts))} label="Same model for every subagent" onChange={(v) => setDrafts(pick(drafts, id, force, v ? 'on' : force.inherited === 'on' ? 'off' : 'inherit'))} />
                <p>{loads(stateOf(force, id, drafts)) ? `Every subagent runs on ${sayState(model, chosen)}, whatever it asks for.` : `${sayState(model, chosen)} is only the default. A subagent that asks for another model still gets it.`}</p>
                {waiting(force) && <Stand l={force} {...at} />}
              </div>
            )}
          </Block>
          <Block l={layers} {...at}>
            <p>How many layers deep. 1 means only Claude itself can start them.{deepest > 0 && ` The deepest ${place} was ${deepest}.`}</p>
            <Choice l={layers} {...at} />
          </Block>
        </div>
      </div>

      <div className="limit-pair">
        <Block l={command} {...at}>
          <p>In characters. The rest goes to a file. Claude sees a short preview and where the file is.</p>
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
