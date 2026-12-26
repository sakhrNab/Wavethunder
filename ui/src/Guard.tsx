/** The usage guard: the week on its way up through four lines, and what these lines mean for every session that is open.
 *  A line can be dragged, and the sessions below answer at once. Nothing is stopped by looking at it. */
import { forOne } from './alone'
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { ScreenProps } from './App'
import { askWeek, guardOwn, useLimits, useWatched, wakeRun } from './api'
import { type Fate, GATES, type Gate, type GuardData, KEY, type Rules, type Watched, apart, callsOf, crossed, day, fateOf, half, leaveAsIs, lineOf, putInPlace, reaches, rulesOf, rulesWith, span, stepOf, takeOut, waitsForPlace, weekCurve } from './rules'
import { AT_ONCE, type Limit, MODEL, voiceOf } from './limit'
import { Block, Choice, type Place, Stand } from './Limits'
import { GLOBAL, type State, k, loads, ownState, pick, plural, refName, stateOf } from './model'
import type { Load } from './api'
import { Button, Icon, Segmented, Switch } from './ui/controls'
import { Handle } from './ui/handle'
import { Reading } from './ui/reading'
import './guard.css'

const TALL = 272
const ROW = 62
const NAMES: Readonly<Record<Gate, string>> = { pause: 'Pause', warn: 'Nearly stop', save: 'Slow down', note: 'Note' }
const FATES: Readonly<Record<Fate, [now: string, would: string, more: string]>> = {
  still: ['Already stopped by another program', 'Already stopped by another program', 'It goes on only when somebody lets it.'],
  refused: ['Paused', 'Would be paused', 'The next tool call is refused. The session stays open, and works again when the week restarts.'],
  waits: ['Waits', 'Would wait', 'Nobody sits in front of it, so its next tool call waits. It goes on by itself when the week restarts.'],
  handover: ['Past its ceiling', 'Would be past its ceiling', 'It may write down what the next session needs, and nothing else.'],
  noted: ['Gets a reminder', 'Would get a reminder', 'Claude is told how much it reads again each time. Nothing is refused.'],
  free: ['Goes on', 'Goes on', 'Nothing stands in the way.'],
}
const ORDER: readonly Fate[] = ['refused', 'waits', 'handover', 'still', 'noted', 'free']
/** What an answer reads above this is counted as waste, here and on the page Spending. */
const FULL = 200_000

type Held = Partial<Record<Gate | 'context_warn' | 'context_stop', number>>
interface Lines { by: ReadonlyMap<string, Limit>; rules: Rules; was: Rules; held: Held; setHeld: (h: Held) => void; at: Place }

/** One line as a person can hold it. Let go, it is a choice that waits for Apply. */
function useLine({ by, rules, held, setHeld, at }: Lines) {
  return (x: keyof Held, least: number, most: number) => {
    const l = by.get(KEY[x])!
    return {
      at: rules[x] ?? least, least, most, held: held[x] !== undefined, mine: held[x] !== undefined || voiceOf(l, at.setup, at.drafts) === 'here',
      hold: (n: number | null) => setHeld(n === null ? {} : { [x]: n }),
      drop: () => {
        const n = held[x]
        if (n !== undefined && n !== rulesWith(rules, by, at.setup, at.drafts)[x]) at.setDrafts(pick(at.drafts, at.setup, l, `=${n}`))
        setHeld({})
      },
    }
  }
}

function WeekPlot({ g, ...lines }: Lines & { g: GuardData }) {
  const { by, rules, was, at } = lines
  const plot = useRef<HTMLDivElement>(null)
  const line = useLine(lines)
  const week = g.week!
  const curve = useMemo(() => weekCurve(g), [g])
  const begin = week.resets_at - 7 * 86_400
  const x = (t: number) => ((t - begin) / (7 * 86_400)) * 100
  const y = (p: number) => (1 - p / 100) * TALL
  const d = curve.map(([t, p], i) => `${i ? 'L' : 'M'}${(x(t) * 10).toFixed(1)} ${y(p).toFixed(1)}`).join('')
  const end = curve.at(-1)!
  const next = GATES.findLast((x) => rules[x] !== null && rules[x] > week.percent)
  const then = next ? reaches(curve, rules[next]!, week) : null
  const days = Array.from({ length: 8 }, (_, i) => { const t = new Date((begin + i * 86_400) * 1000); t.setHours(24, 0, 0, 0); return t.getTime() / 1000 }).filter((t) => t < week.resets_at)
  const beside = apart(GATES.map((x) => y(rules[x] ?? 0) - ROW / 2), ROW, TALL + 24)
  const [save, last] = [g.saving, g.last]
  const paused = rules.pause !== null && week.percent >= rules.pause
  const live = g.in_place && g.off === null
  const top = y(rules.pause ?? 100)
  const does: Record<Gate, string> = {
    pause: 'All tools refused, sessions stay open',
    warn: `${plural(last[0], 'subagent')}, ${last[1]} an hour, small model`,
    save: `${plural(save[0], 'subagent')}, ${save[1]} an hour, small model`,
    note: 'Only a message to you',
  }
  return (
    <figure className="week">
      <div className="week-plot" ref={plot} style={{ height: TALL }}>
        {paused && <div className="week-shut" style={{ height: top, left: `${x(end[0])}%` }}><span style={{ top: top >= 24 ? top / 2 - 11 : top + 5 }}>{live ? 'Paused' : `Would be paused until ${day(week.resets_at)}`}</span></div>}
        {days.map((t) => <i key={t} className="week-day" style={{ left: `${x(t)}%` }}><span>{new Date(t * 1000).toLocaleDateString('en', { weekday: 'short', day: 'numeric' })}</span></i>)}
        <svg viewBox={`0 0 1000 ${TALL}`} preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="week-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e6f3ef" stopOpacity=".2" /><stop offset="1" stopColor="#e6f3ef" stopOpacity="0" /></linearGradient></defs>
          <path d={`${d}V${TALL}H0Z`} fill="url(#week-fill)" />
          <path className="week-glow" d={d} /><path className="week-line" d={d} />
          {then !== null && <path className="week-then" d={`M${x(end[0]) * 10} ${y(end[1])}L${x(then) * 10} ${y(rules[next!]!)}`} />}
        </svg>
        {GATES.map((x) => rules[x] !== null && (
          <div key={x} className={`week-gate ${x}${week.percent >= rules[x] ? ' past' : ''}`} style={{ top: y(rules[x]) }}>{was[x] !== null && was[x] !== rules[x] && <i style={{ top: y(was[x]) - y(rules[x]) }} />}</div>
        ))}
        {GATES.map((g) => { const t = rules[g] === null ? null : crossed(curve, rules[g]); return t !== null && <i key={g} className="week-crossed" data-tip={`${rules[g]}% was reached about ${day(half(t))}`} style={{ left: `${x(t)}%`, top: y(rules[g]!) }} /> })}
        <div className="week-now" style={{ left: `${x(end[0])}%`, top: y(end[1]) }}><i /></div>
        {then !== null && <p className="week-when" style={{ top: y(rules[next!]!), ...(x(then) > 66 ? { right: 0 } : { left: `${x(then)}%` }) }}>{rules[next!]}% about {day(half(then))}</p>}
      </div>
      <svg className="week-leads" width="40" height={TALL} aria-hidden="true">
        {GATES.map((x, i) => rules[x] !== null && <path key={x} className={x} d={`M0 ${y(rules[x])}C22 ${y(rules[x])} 16 ${beside[i]! + ROW / 2} 40 ${beside[i]! + ROW / 2}`} />)}
      </svg>
      <ul className="week-gates" style={{ height: TALL + 24 }}>
        {GATES.map((x, i) => {
          const l = by.get(KEY[x])!
          const [above, under] = [GATES.slice(0, i).findLast((g) => rules[g] !== null), GATES.slice(i + 1).find((g) => rules[g] !== null)]
          const on = rules[x] !== null
          return (
            <li key={x} style={{ top: beside[i]!, height: ROW }} className={on ? '' : 'out'}>
              {on ? <Handle label={`${NAMES[x]} at so many per cent of the week`} says={`${rules[x]}%`} plot={plot} range={100} up step={1} {...line(x, under ? rules[under]! : 1, above ? rules[above]! : 100)}>{rules[x]}%</Handle> : <span className="week-off">Off</span>}
              <p><b>{NAMES[x]}</b><small>{does[x]}</small></p>
              <Switch bare on={on} label={`${NAMES[x]}`} onChange={(v) => at.setDrafts(pick(at.drafts, at.setup, l, v ? (l.own === 'off' ? 'inherit' : l.own) : 'off'))} />
            </li>
          )
        })}
      </ul>
      <figcaption>{g.read_at === 0 ? 'Reading the logs of this week for the way up to here.' : 'The dot is what Claude Code says. The way there is worked out from the logs on this computer.'}</figcaption>
    </figure>
  )
}

/** Every open session: how much it carries, against the two lines, and what happens to it next. */
function Sessions({ g, list, load, fates, act, busy, names, ...lines }: Lines & { g: GuardData; list: readonly Watched[]; load: Load<Watched[]>; fates: ReadonlyMap<string, Fate>; act: (work: () => Promise<unknown>) => void; busy: boolean; names: Map<string, string> }) {
  const { rules, was } = lines
  const plot = useRef<HTMLDivElement>(null)
  const line = useLine(lines)
  const top = Math.max(600_000, Math.ceil(Math.max(0, ...list.map((s) => s.context)) / 200_000) * 200_000)
  const x = (n: number) => `${Math.min(100, (n / top) * 100)}%`
  const live = g.in_place && !(g.off !== null)
  const saving = ['save', 'warn'].includes(stepOf(rules, g.week?.percent ?? null) ?? '')
  const acts = list.some((s) => (s.stopped && s.alone) || (live && (saving || fates.get(s.id) === 'handover')))
  const groups = ORDER.flatMap((fate) => { const of = list.filter((s) => fates.get(s.id) === fate); return of.length ? [{ fate, of }] : [] })
  return (
    <div className={`watched${acts ? ' acts' : ''}`}>
      <div className="watched-head">
        <span>Context, read again with every answer</span>
        <div className="watched-rail" ref={plot}>
          {rules.context_warn !== null && <span style={{ left: x(rules.context_warn) }}><Handle label="Reminder of a full context" says={`${k(rules.context_warn)} tokens`} plot={plot} range={top} step={10_000} {...line('context_warn', 20_000, rules.context_stop ?? top)}>Remind {k(rules.context_warn)}</Handle></span>}
          {rules.context_stop !== null && <span style={{ left: x(rules.context_stop) }}><Handle label="Only a handover from here" says={`${k(rules.context_stop)} tokens`} plot={plot} range={top} step={10_000} {...line('context_stop', Math.max(50_000, rules.context_warn ?? 0), top)}>Ceiling {k(rules.context_stop)}</Handle></span>}
        </div>
      </div>
      {groups.map(({ fate, of }) => (
      <section key={fate} className={`watched-group ${fate}`}>
      <header><h3>{FATES[fate][live ? 0 : 1]}</h3><p>{FATES[fate][2]}</p></header>
      <ul>
        {of.map((s) => {
          const pass = g.passes[s.id]
          const over = rules.context_stop !== null && s.context >= rules.context_stop
          return (
            <li key={s.id}>
              <p className="watched-who"><i className={`beat${s.busy && fate !== 'still' ? ' busy' : ''}`} aria-hidden="true" /><span><b>{s.name || 'Without a name'}</b><small>{s.project ? names.get(s.project) ?? 'Another folder' : 'Another folder'}{s.alone && ', runs by itself'}{s.helpers > 0 ? `, ${plural(s.helpers, 'subagent')} at work` : s.begun > 0 ? `, ${plural(s.begun, 'subagent')} this hour` : ''}</small></span></p>
              <div className="watched-bar" data-tip={s.context ? `Every answer reads ${k(s.context)} tokens again` : 'Not known before its next answer'}>
                {rules.context_warn !== null && <i className="mark-line" style={{ left: x(rules.context_warn) }} />}{rules.context_stop !== null && <i className="mark-line ceiling" style={{ left: x(rules.context_stop) }} />}
                {(['context_warn', 'context_stop'] as const).map((c) => was[c] !== null && was[c] !== rules[c] && <i key={c} className="mark-line was" style={{ left: x(was[c]) }} />)}
                {s.context > 0 ? <><i className="full" style={{ width: x(s.context), '--edge': `${Math.min(100, (FULL / s.context) * 100)}%` } as CSSProperties} /><b style={{ left: x(s.context) }}>{k(s.context)}{over && fate !== 'handover' && <span>, handover only</span>}</b></> : <small>not known yet</small>}
              </div>
              <div className="watched-acts">
                {pass && fate === 'handover' && <small>{plural(pass.calls, 'call')} left</small>}
                {s.stopped && s.alone && <Button disabled={busy} label={`Let ${s.name} go on`} onClick={() => act(() => wakeRun(s.id))}>Let it go on</Button>}
                {live && fate === 'handover' && !pass && <Button disabled={busy} label="It may make ten more calls in the next half hour" onClick={() => act(() => guardOwn({ what: 'pass', session: s.id, calls: 10 }))}>10 more calls</Button>}
                {live && saving && fate !== 'still' && <Button variant={g.first === s.id ? 'primary' : 'quiet'} disabled={busy} label="Keeps the usual number of subagents, on any model, while the others save" onClick={() => act(() => guardOwn({ what: 'first', session: g.first === s.id ? null : s.id }))}>{g.first === s.id ? 'Goes first' : 'Put first'}</Button>}
              </div>
            </li>
          )
        })}
      </ul>
      </section>
      ))}
      {list.length === 0 && <p className="lead">{load.busy && !load.data ? 'Asking Claude Code which sessions are open.' : load.error || 'No session is open here.'}</p>}
    </div>
  )
}

/** Puts it in place, and says what goes for it. While that would pause sessions, the calm way is the main one. */
function PlaceIt({ g, drafts, setDrafts, would, pauses, held, up, act }: Pick<ScreenProps, 'drafts' | 'setDrafts'> & { g: GuardData; /** What it would stop at once. */ would: string; /** The week is past the pause, so every session stops, the open ones and new ones. */ pauses: boolean; /** So many are open and known. */ held: number; /** Moves the pause above where the week is. */ up: { to: number; go: () => void } | null; act: (work: () => Promise<unknown>) => void }) {
  const waits = waitsForPlace(drafts) === 'on'
  const { hooks, jobs, status, off } = g.rival
  const there = hooks.length > 0
  const idle = jobs.filter((j) => !j.runs).length
  const parts = [...(status ? ['terminal line'] : []), ...(jobs.length ? [plural(jobs.length, 'background job')] : [])]
  const go = () => setDrafts(putInPlace(drafts, g))
  const calm = <Button key="calm" variant={pauses ? 'primary' : 'quiet'} label="Everything is set up, and it refuses nothing before you switch it on" onClick={() => { act(() => guardOwn({ what: 'off', minutes: 0 })); go() }}>{there ? 'Replace, start switched off' : 'Start switched off'}</Button>
  const now = <Button key="now" variant={pauses ? 'quiet' : 'primary'} onClick={go}>{there ? 'Replace' : 'Switch it on'}{pauses ? ` and pause ${held || 'all'}` : there ? ' it' : ''}</Button>
  return (
    <section className={`place-it${waits ? ' waits' : ''}`}>
      <div>
        <h2>{waits ? 'The new guard starts when you press Apply' : there ? 'Replace your old guard' : 'Switch the guard on'}</h2>
        {there ? (
          <p>{off ? <>The old one is switched off today (<code>{off}</code>). </> : 'The old one is on. '}Its script <b>{hooks.map((h) => refName(h)).join(' and ')}</b>{parts.length > 0 && `, ${parts.join(' and ')}`} {hooks.length + parts.length > 1 ? 'go' : 'goes'} out, and Undo brings {hooks.length + parts.length > 1 ? 'them' : 'it'} back.{idle > 0 && ` The ${idle === 1 ? 'job is' : 'jobs are'} not running now, but would be back at your next sign-in.`}</p>
        ) : <p>One hook in Claude Code's settings, called before every tool call. It works with this app closed. If anything goes wrong in it, the call goes through.</p>}
        {would && <p className="place-now"><Icon name="bolt" size={15} />{would} right after Apply.{pauses && up && <Button onClick={up.go}>Move the pause to {up.to}%</Button>}</p>}
      </div>
      <div className="place-acts">
        {waits ? <Button icon="undo" onClick={() => setDrafts(leaveAsIs(drafts, g))}>Leave it as it is</Button> : pauses ? [calm, now] : would ? [now, calm] : now}
      </div>
    </section>
  )
}

export type Aim = 'ceiling' | 'wait'
const Few = ({ title, children }: { title: string; children: ReactNode }) => <section className="limit"><header><h2>{title}</h2></header>{children}</section>

export function GuardPage({ project, names, drafts, setDrafts, version, guard, one, running, aim, aimed }: ScreenProps & { guard: Load<GuardData>; /** What another page sent the person here for. */ aim: Aim | null; aimed: () => void }) {
  const [scope, setScope] = useState<'all' | 'here'>('all')
  const [held, setHeld] = useState<Held>({})
  const [turn, setTurn] = useState(0)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState('')
  const id = scope === 'all' && !one ? GLOBAL : project.id
  const load = useLimits(id, version)
  /** Whether the week may be looked up is one switch for everything. */
  const wide = useLimits(GLOBAL, version)
  const watched = useWatched(`${version}.${turn}`)
  const g = guard.data
  const by = useMemo(() => new Map((load.data?.limits ?? []).map((l) => [l.key, one ? forOne(l) : l])), [load.data, one])
  /** What only a person can do counts at once, so the page asks again how things are. */
  const act = (work: () => Promise<unknown>) => {
    setBusy(true)
    setTrouble('')
    work().catch((e: Error) => setTrouble(e.message)).finally(() => { setBusy(false); setTurn((n) => n + 1); guard.retry() })
  }
  const ask = wide.data?.limits.find((l) => l.key === KEY.ask)
  const ready = Boolean(g && load.data && ask && watched.data)
  useEffect(() => { if (ready && aim) { document.getElementById(`guard-${aim}`)?.scrollIntoView({ block: aim === 'wait' ? 'center' : 'start' }); aimed() } }, [ready, aim, aimed])
  if (!g || !load.data || !ask) return <main className="limits guard scroll"><header><div><h1>Guard</h1><Reading what="Reading how much of the week is used." load={g ? load : guard} /></div></header></main>

  const at: Place = { setup: id, drafts, setDrafts, one: !!one }
  // What is chosen for one session counts at once: the guard reads it at its next call.
  const was = rulesWith(g.rules, by, id, one ? drafts : {})
  const rules = rulesWith(g.rules, by, id, drafts, held)
  const lines: Lines = { by, rules, was, held, setHeld, at }
  const list = (watched.data ?? []).filter((s) => (one ? s.id === one.id : id === GLOBAL || s.project === id))
  const percent = g.week?.percent ?? null
  const fates = new Map(list.map((s) => [s.id, fateOf(s, one ? rules : rulesOf(s, was, rules), percent)]))
  const sorted = [...list].sort((a, b) => ORDER.indexOf(fates.get(a.id)!) - ORDER.indexOf(fates.get(b.id)!) || b.context - a.context)
  const count = (f: Fate) => [...fates.values()].filter((x) => x === f).length
  const [refused, waiting, ceiling] = [count('refused'), count('waits'), count('handover')]
  const off = g.off !== null
  const live = g.in_place && !off
  const paused = stepOf(rules, percent) === 'pause'
  const would = live ? '' : 'would '
  const what = paused
    ? [refused && `${plural(refused, 'open session')} ${live ? (refused === 1 ? 'is' : 'are') : 'would be'} paused`, waiting && `${plural(waiting, 'run')} ${live ? (waiting === 1 ? 'waits' : 'wait') : 'would wait'}`]
    : [ceiling && `${plural(ceiling, 'session')} ${would || ''}${live ? (ceiling === 1 ? 'is' : 'are') : 'be'} past the ceiling`]
  const stops = what.filter(Boolean).join(' and ')
  const used = `${Math.round(percent ?? 0)}% used, `
  const old = !g.in_place && g.rival.hooks.length > 0 && !g.rival.off
  const title = g.week === null ? 'How full the week is, is not known yet' : used + (live && paused ? `paused until ${day(g.week.resets_at)}` : live ? 'and the guard is on' : g.in_place ? 'and the guard is off' : old ? 'and your old guard is on' : 'and no guard is on')
  const above = Math.min(99, Math.ceil(percent ?? 0) + 2)
  const up = above > (percent ?? 0) ? { to: above, go: () => setDrafts(pick(drafts, id, by.get(KEY.pause)!, `=${above}`)) } : null
  const preview = sorted.find((s) => s.busy && s.context > 0) ?? sorted[0]
  const [model, once, hour, wait] = [MODEL, AT_ONCE, KEY.per_hour, KEY.wait].map((x) => by.get(x)!) as [Limit, Limit, Limit, Limit]
  const lineWaits = stateOf(lineOf(g), GLOBAL, drafts)
  const busiest = Math.max(0, ...list.map((s) => s.begun))

  return (
    <main className="limits guard scroll">
      <header>
        <div>
          <h1>{title}</h1>
          <p className="lead">
            {g.week && <>The week restarts {day(g.week.resets_at)}, in {span(g.week.resets_at - g.now)}. This number is {span(g.now - g.week.read_at)} old. </>}
            {live ? <b>{stops ? `${stops}.` : watched.data ? 'Nothing is held back.' : ''}</b> : g.in_place && g.off ? <b>The guard is on again {day(g.off)}.</b> : null}
            {one && <> These lines are only for <b>{one.name}</b>. The guard follows them from its next call on, without Apply.</>}
          </p>
        </div>
        <div className="guard-acts">
          {!one && <Segmented label="Where these lines hold" value={scope} options={[{ value: 'all', label: 'Every project' }, { value: 'here', label: names.get(project.id)! }]} onChange={(v) => { setHeld({}); setScope(v) }} />}
          {g.in_place && !one && <Segmented label="The guard" value={off ? (g.off ? 'hour' : 'off') : 'on'} options={[{ value: 'on', label: 'On' }, { value: 'hour', label: 'Off for an hour' }, { value: 'off', label: 'Off' }]} onChange={(v) => act(() => guardOwn({ what: 'off', minutes: v === 'on' ? null : v === 'hour' ? 60 : 0 }))} />}
        </div>
      </header>
      {trouble && <p className="guard-trouble" role="alert">{trouble}</p>}
      {!g.in_place && !one && <PlaceIt g={g} drafts={drafts} setDrafts={setDrafts} act={act} would={off ? '' : stops || (paused ? 'Every session would be paused' : '')} pauses={!off && paused} held={refused + waiting} up={up} />}

      {g.week ? <WeekPlot g={g} {...lines} /> : (
        <section className="week-none"><p>Claude Code tells it after the first answer of a session, once the line in the terminal is this one. You can also have it looked up now.</p><Button icon="refresh" disabled={g.asking} onClick={() => act(askWeek)}>{g.asking ? 'Looking it up' : 'Look it up now'}</Button></section>
      )}
      {!one && GATES.some((x) => drafts[id]?.[`limit:${KEY[x]}`] !== undefined) && <p className="guard-moved">{GATES.filter((x) => drafts[id]?.[`limit:${KEY[x]}`] !== undefined).map((x) => <span key={x}><b>{NAMES[x]}</b><Stand l={by.get(KEY[x])!} {...at} /></span>)}</p>}

      <section className="limit watched-block" id="guard-ceiling">
        <header><h2>{one ? 'This session' : 'Open sessions'}</h2>
          {(['context_warn', 'context_stop'] as const).map((x) => drafts[id]?.[`limit:${KEY[x]}`] !== undefined && <Stand key={x} l={by.get(KEY[x])!} {...at} />)}
        </header>
        {one && !list.length && !running.some((r) => r.id === one.id) ? <p>This session is not open. The lines wait for it.</p> : <Sessions g={g} list={sorted} load={watched} fates={fates} act={act} busy={busy} names={names} {...lines} />}
      </section>

      <div className="limit-pair">
        <div>
          <Block l={hour} {...at}>
            <p>How many one session may start in an hour.{busiest > 0 && ` The most in the last hour: ${busiest}.`} Less while the week is being saved.</p>
            <Choice l={hour} {...at} />
          </Block>
          <Block l={once} {...at}><p>The same limit as on the page Limits. Claude Code keeps it itself, with or without the guard{one ? ', and only if the session is started with the command below' : ''}.</p><Choice l={once} {...at} /></Block>
          <Block l={model} {...at}><Choice l={model} {...at} /></Block>
        </div>
        <div id="guard-wait">
          <Block l={wait} {...at}>
            <p>Each short wait wakes Claude up, and it reads the whole conversation again. A shorter one is refused, with the advice to wait in one call.</p>
            <Choice l={wait} {...at} />
          </Block>
          {!one && <Few title="Line in the terminal">
            <p>{lineWaits === 'on' ? 'Under the input of every session:' : g.other_line ? 'Another line stands there now. This one would take its place:' : 'It would stand under the input of every session:'}</p>
            {preview && <p className="terminal"><Icon name="bolt" size={14} />{preview.line.map(([tone, text], i) => <span key={i} className={`says-${tone}`}>{text}</span>)}</p>}
            <Switch on={loads(lineWaits)} label="Line in the terminal" onChange={(v) => setDrafts(pick(drafts, GLOBAL, lineOf(g), v ? 'on' : 'inherit'))} />
          </Few>}
        </div>
      </div>

      {!one && <div className="limit-pair">
        <Few title="Where the number comes from">
          <p>Claude Code gives it to the line in the terminal after every answer, and keeps a copy of its own. Wavethunder reads those two and sends nothing. It never reads your sign-in.</p>
          <div className="guard-ask"><Switch on={loads(stateOf(ask, GLOBAL, drafts))} label="Have Claude Code look it up" onChange={(v) => setDrafts(pick(drafts, GLOBAL, ask, v ? 'on' : ownState(ask, GLOBAL, {}) === 'on' ? 'inherit' : ask.own))} /><p><b>Have Claude Code look it up when it is older than 10 minutes.</b> It then asks Anthropic with its own sign-in, as if you typed /usage. That costs no tokens.</p></div>
          <Button icon="refresh" disabled={g.asking || busy} onClick={() => act(askWeek)}>{g.asking ? 'Looking it up' : 'Look it up now'}</Button>
        </Few>
        <Few title="What only you can do">
          <p>Switch the guard off, put one session first, or give a session past its ceiling ten more calls. You do it here, and it counts at once. If Claude tries to change any of it, or the lines above, the guard refuses that too. This stops slips, not a program that sets out to get around it.</p>
          {g.in_place && <Button disabled={waitsForPlace(drafts) !== undefined} onClick={() => setDrafts(takeOut(drafts, g))}>Take the guard out</Button>}
          {g.in_place && <p>The guard you had before comes back when you undo the version that put this one in.</p>}
        </Few>
      </div>}
    </main>
  )
}
/** For the bar with waiting choices: what Apply would stop at once. */
export function stopsNow(g: GuardData | null, open: number, drafts: ScreenProps['drafts']): string {
  if (!g?.week || stateOf(callsOf(g), GLOBAL, drafts) !== 'on' || g.off !== null) return ''
  const pause = drafts[GLOBAL]?.[`limit:${KEY.pause}`] as State | undefined
  const line = pause === 'off' ? null : pause && pause !== 'inherit' ? Number(pause.slice(1)) : pause === 'inherit' ? 90 : g.rules.pause
  const already = g.in_place && g.rules.pause !== null && g.week.percent >= g.rules.pause
  return line !== null && g.week.percent >= line && !already && open > 0 ? `${Math.round(g.week.percent)}% of the week is used and the pause stands at ${line}%: ${plural(open, 'open session')} will stop at the next tool call. ` : ''
}
