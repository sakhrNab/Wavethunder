/** Where the tokens go: every session as a bar, the wasted part of it in orange, and in words why and what helps. */
import { type ReactNode, useState } from 'react'
import type { ScreenProps } from './App'
import { useLimits, useSpent } from './api'
import { KEY, type Spender, type Why, span, tokens } from './rules'
import { Stand } from './Limits'
import { GLOBAL, k, loads, pick, plural, stateOf } from './model'
import { Button, Segmented, Switch } from './ui/controls'
import { Reading } from './ui/reading'
import './spending.css'

const TIMES = [{ value: '1', label: 'Last hour' }, { value: '24', label: '24 hours' }, { value: '168', label: '7 days' }] as const
type Hours = (typeof TIMES)[number]['value']
const SHOWN = 8

/** Why it cost so much, from its own numbers, and what helps. */
const REASONS: Readonly<Record<Why, (s: Spender) => [because: string, helps: string]>> = {
  full: (s) => [`Every answer read ${k(s.context / s.answers)} again, on average.`, 'Compact it earlier, or start fresh with a handover.'],
  waits: (s) => [`It woke up ${plural(s.waits, 'time')} to wait${s.short ? `, ${s.short} of them for less than 4 minutes` : ''}.`, 'Let it wait in one call, or in the background.'],
  looks: (s) => [`${plural(s.looks, 'small look')}, one at a time.`, 'Let it put them into one command.'],
  helpers: (s) => [`It started ${plural(s.helpers, 'subagent')}.`, 'Fewer of them, or set a limit for an hour.'],
  heavy: (s) => [`${Math.round((s.heavy / s.tokens) * 100)}% ran on the largest models.`, 'Give simple work to Sonnet or Haiku.'],
}
const share = (n: number, of: number) => { const p = (n / of) * 100; return p > 0 && p < 1 ? 'less than 1%' : `${Math.round(p)}%` }

export function SpendingPage({ projects, names, drafts, setDrafts, version, running, select }: ScreenProps) {
  const [hours, setHours] = useState<Hours>('24')
  const [all, setAll] = useState(false)
  const load = useSpent(hours)
  const limits = useLimits(GLOBAL, version)
  const { data } = load
  const which = <Segmented label="How far back" value={hours} options={TIMES} onChange={(v) => { setAll(false); setHours(v) }} />
  const time = { 1: 'the last hour', 24: 'the last 24 hours', 168: 'the last 7 days' }[hours]
  if (!data || data.read_at === 0) return <main className="limits spending scroll"><header><div><h1>Where the tokens go</h1><Reading what="Reading the logs of the last days. The first time this takes up to a minute." load={load} /></div>{which}</header></main>

  const hourly = limits.data?.limits.find((l) => l.key === KEY.hourly)
  const list = data.sessions.filter((s) => s.tokens > 0)
  const most = Math.max(1, ...list.map((s) => s.tokens))
  const shown = all ? list : list.slice(0, SHOWN)
  const open = new Map(running.map((r) => [r.id, r]))
  const fine = data.tokens - data.wasted
  const full = data.wasted - data.idle
  const part = (name: string, n: number, text: ReactNode) => n > 0 && <div className={name} style={{ flexGrow: n }}><i /><p><b>{tokens(n)}</b><small>{text}</small></p></div>

  return (
    <main className="limits spending scroll">
      <header>
        <div>
          <h1>{data.wasted > 0 ? `${share(data.wasted, data.tokens)} of all tokens bought nothing` : 'Nothing was wasted'}</h1>
          <p className="lead">{plural(data.count, 'session')} read and wrote {tokens(data.tokens)} tokens in {time}. Read from the logs on this computer {span(Math.max(0, Date.now() / 1000 - data.read_at))} ago.</p>
        </div>
        {which}
      </header>
      {data.tokens > 0 && (
        <div className="spent-all" role="img" aria-label={`${tokens(fine)} of use, ${tokens(full)} for contexts above 200k, ${tokens(data.idle)} for waits and small looks`}>
          {part('fine', fine, 'did the work')}
          {part('full', full, 'what answers read above 200k of context')}
          {part('idle', data.idle, 'answers that only waited or looked')}
        </div>
      )}
      <ol className="spent">
        {shown.map((s) => {
          const [first, second] = s.why
          const live = open.get(s.session)
          const reason = first && REASONS[first](s)
          const more = second && REASONS[second](s)
          const known = projects.find((p) => p.id === s.project)
          return (
            <li key={`${s.project}.${s.session}`}>
              <div className="spent-who">
                <b>{live?.name || s.title || `Session ${s.session.slice(0, 8)}`}</b>
                {known ? <Button variant="bare" label={`Choose ${names.get(known.id)} on the left`} onClick={() => select(known.id)}>{names.get(known.id)!}</Button> : <small>Another folder</small>}
                {live && <small className="live"><i className={`beat${live.busy ? ' busy' : ''}`} />open</small>}
              </div>
              <div className="spent-what">
                <div className="spent-bar" data-tip={`${tokens(s.tokens)} tokens in ${plural(s.answers, 'answer')}, ${tokens(s.wasted)} of them wasted`}>
                  <i className="fine" style={{ width: `${((s.tokens - s.wasted) / most) * 100}%` }} /><i className="full" style={{ width: `${((s.wasted - s.idle) / most) * 100}%` }} /><i className="idle" style={{ width: `${(s.idle / most) * 100}%` }} />
                </div>
                {reason ? <p>{reason[0]} {more && `${more[0]} `}<b>{reason[1]}</b></p> : <p>{s.wasted > 0 ? 'Only a little was wasted.' : 'Nothing was wasted here.'}</p>}
              </div>
              <p className="spent-size"><b>{tokens(s.wasted)}</b><small>of {tokens(s.tokens)}</small></p>
            </li>
          )
        })}
      </ol>
      {list.length === 0 && <p className="lead">No session did anything in {time}.</p>}
      {list.length > SHOWN && <Button onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${list.length - SHOWN} more`}</Button>}
      {data.count > data.sessions.length && all && <p className="limits-foot">{plural(data.count - data.sessions.length, 'smaller session')} {data.count - data.sessions.length === 1 ? 'is' : 'are'} not listed.</p>}
      {hourly && (
        <section className="spent-hour">
          <Switch on={loads(stateOf(hourly, GLOBAL, drafts))} label="Tell me once an hour" onChange={(v) => setDrafts(pick(drafts, GLOBAL, hourly, v ? 'on' : hourly.own === 'on' ? 'inherit' : hourly.own))} />
          <p><b>Tell me once an hour which session wastes most.</b> A message of your system, only above 20 million tokens, and only while Wavethunder is open.</p>
          <Stand l={hourly} setup={GLOBAL} drafts={drafts} setDrafts={setDrafts} one={false} />
        </section>
      )}
    </main>
  )
}
