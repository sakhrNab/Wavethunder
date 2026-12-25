/** Asks the person's own Claude or Codex what is not needed. The whole start comes down at the left and every piece of
 *  advice cuts off its share, so at the foot stands what would be left. Nothing changes here: what is taken waits for Apply. */
import { useEffect, useMemo, useState } from 'react'
import type { ScreenProps } from './App'
import { askAdvice, showQuestion, stopAdvice, useAdvice } from './api'
import { arrive } from './bolt'
import { KIND_OF } from './Changes'
import { iconOf, kindOf, switchesOf } from './kinds'
import { GLOBAL, type Drafts, type Kinds, k, plural, readable, refId, refName, totals } from './model'
import { SIDE, moment } from './News'
import { type Act, type Advice, type Tip, type Tool, TOOL, leave, standing, take, wants } from './tips'
import { Button, Icon, Name, Segmented } from './ui/controls'
import { BigBolt, DIGITS, Flow } from './ui/flow'
import { useMarks } from './ui/marks'
import { Reading } from './ui/reading'
import './news.css'
import './advice.css'

const DO: Record<Act, string> = { off: 'Switch off', name: 'Name only', manual: 'Typed only', shorten: 'Open the text' }
const WHO: Record<Tool, string> = { claude: 'Anthropic', codex: 'OpenAI' }
/** How long an answer took so far, so that nobody thinks it hangs. */
const LASTS: Record<Tool, string> = { claude: 'less than half a minute', codex: 'one to two minutes' }

/** One tip with everything the page needs to know about it. */
interface Line { tip: Tip; list: ReturnType<typeof wants>; kind: Kinds; name: string; /** Tokens it takes off, over all starts it reaches. */ saves: number; /** What it weighs, for a text that is only long. */ size: number; at: ReturnType<typeof standing> }

/** Before the question: what is sent, to whom, and what it costs. */
function Ask({ about, name, tools, problem, blocked, back, asked }: { about: string; name: string; tools: Tool[]; problem: string | null; blocked: string; back?: () => void; asked: () => void }) {
  const [tool, setTool] = useState<Tool>(tools[0] ?? 'claude')
  const [show, setShow] = useState<{ of: string; text: string; tokens: number; things: number } | null>(null)
  const [wrong, setWrong] = useState('')
  const [reading, setReading] = useState(false)
  const [sent, setSent] = useState(false)
  const of = `${about} ${tool}`
  useEffect(() => {
    if (tools.length === 0) return
    let live = true
    showQuestion(about, tool).then((q) => { if (live) { setShow({ of, ...q }); setWrong('') } }).catch((e: Error) => { if (live) setWrong(e.message) })
    return () => { live = false }
  }, [about, tool, of, tools.length])
  const now = show?.of === of ? show : null
  const go = () => { setSent(true); askAdvice(about, tool).then(asked).catch((e: Error) => { setWrong(e.message); setSent(false) }) }
  if (tools.length === 0) {
    return <div className="advise"><BigBolt calm /><h1>Advice needs Claude Code or Codex</h1><p className="lead">Neither was found on this computer as a command. Wavethunder has no AI of its own and sends nothing anywhere: it asks the tool you already pay for. Install one of them, then scan again.</p></div>
  }
  return (
    <div className="advise">
      <BigBolt calm={!now} text={now?.text.replace(/\s+/g, ' ').slice(0, 4000) ?? DIGITS} />
      <h1>Ask {TOOL[tool]} what {about === GLOBAL ? 'your projects do' : `${name} does`} not need</h1>
      <p className="lead">{now ? `${TOOL[tool]} gets a list of ${plural(now.things, 'thing')}: names, sizes, how often each was used and the first words of its description. No file and no conversation.` : wrong || 'Writing the list.'} It answers with what to switch off and why. You decide.</p>
      {problem && <p className="advise-wrong" role="alert"><Icon name="bolt" size={15} />{problem}</p>}
      {wrong && now && <p className="advise-wrong" role="alert"><Icon name="bolt" size={15} />{wrong}</p>}
      {tools.length > 1 && <Segmented label="Who to ask" value={tool} options={tools.map((t) => ({ value: t, label: TOOL[t] }))} onChange={setTool} />}
      <div className="news-acts">
        <Button variant="primary" icon="advice" disabled={!now || sent || blocked !== ''} onClick={go}>Ask {TOOL[tool]}{now ? `, about ${k(now.tokens)} tokens` : ''}</Button>
        <Button expanded={reading} disabled={!now} onClick={() => setReading(!reading)}>{reading ? 'Hide what is sent' : 'Read what is sent'}</Button>
        {back && <Button variant="bare" onClick={back}>Back to the last advice</Button>}
      </div>
      <p className="advise-note">{blocked || `It counts on your own ${TOOL[tool]} plan, takes ${LASTS[tool]}, and the list goes to ${WHO[tool]}.${tool === 'codex' ? ' About 14k of the tokens are instructions Codex adds to every question.' : ''}`}</p>
      {reading && now && <pre className="advise-text scroll" tabIndex={0} aria-label="What is sent">{now.text}</pre>}
    </div>
  )
}

/** While it is answered. The list itself runs through the bolt. */
function Asking({ tool, since, stop }: { tool: Tool; since: number; stop: () => void }) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.round(now - since))
  return (
    <div className="advise">
      <BigBolt />
      <h1>{TOOL[tool]} is reading the list</h1>
      <p className="lead" role="status">This takes {LASTS[tool]}. You can use every other page meanwhile, the answer waits here.</p>
      <div className="news-acts"><Button icon="close" onClick={stop}>Stop</Button><span className="advise-clock">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span></div>
    </div>
  )
}

/** How thick the whole start is, and how many lines get a branch before the rest is asked for. */
const [FULL, FIRST] = [112, 8]

function Answer({ a, lines, about, props, now, busy, again }: { a: Advice; lines: readonly Line[]; about: string; props: ScreenProps; now: number; busy: boolean; again: () => void }) {
  const { drafts, setDrafts, names, open, select, project } = props
  const [more, setMore] = useState(false)
  const todo = lines.filter((l) => l.at !== 'done')
  const done = lines.length - todo.length
  const shown = more ? todo : todo.slice(0, FIRST)
  const n = shown.length
  const [root, at] = useMarks<HTMLUListElement>(n)
  const after = (list: readonly Line[]) => { const d = list.reduce((x, l) => take(l.list, x), {} as Drafts); return (about === GLOBAL ? props.projects : [project]).reduce((s, p) => s + totals(p, d).after, 0) }
  const switched = todo.filter((l) => l.at !== 'none')
  const openOnes = switched.filter((l) => l.at === 'open')
  const waits = switched.filter((l) => l.at === 'waits')
  const [left, shownLeft] = useMemo(() => [after(switched), after(shown.filter((l) => l.at !== 'none'))], [lines, n, about, project])
  const saved = now - left
  const wide = (tokens: number) => (tokens / Math.max(1, now)) * FULL
  const marks = shown.map((l, i) => ({ ...(at.at[i] ?? { x: 0, y: 0 }), width: l.at === 'waits' || l.saves <= 0 ? 0 : Math.max(2.2, wide(l.saves)) }))
  const ready = at.at.length === n && n > 0
  const { ways, foot } = ready ? arrive(marks, { width: Math.max(4, wide(shownLeft)), to: at.h - 8 }) : { ways: [], foot: [] }
  const where = about === GLOBAL ? 'over all your projects' : `at every start of ${names.get(project.id)}`
  const act = (l: Line) => {
    if (l.tip.act === 'shorten') return <Button onClick={() => open({ kind: l.kind, ref: refId(l.tip), name: l.name, tab: 'text' })}>{DO.shorten}</Button>
    if (l.at === 'none') return <small>no switch</small>
    if (l.at === 'waits') return <><small className="yours">Waiting</small><Button icon="undo" disabled={busy} label={`Leave ${l.name} as it is`} onClick={() => setDrafts(leave(l.list, drafts))}>Undo</Button></>
    return <Button disabled={busy} label={`${DO[l.tip.act]}: ${l.name}`} onClick={() => setDrafts(take(l.list, drafts))}>{DO[l.tip.act]}</Button>
  }
  /** Said in full, so nobody finds out after Apply where a thing stayed on. */
  const reach = (t: Tip) => {
    if (about !== GLOBAL || t.act === 'shorten') return ''
    const kept = t.keep.map((id) => names.get(id)).filter((x): x is string => Boolean(x))
    return kept.length === 0 ? 'In every project.' : `Stays on in ${kept.length > 3 ? `${kept.slice(0, 3).join(', ')} and ${kept.length - 3} more` : kept.join(', ')}.`
  }
  const model = a.model?.replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2').replace(/^./, (c) => c.toUpperCase())
  return (
    <>
      <header>
        <h1>{switched.length === 0 ? `${TOOL[a.tool]} would leave everything as it is` : `${TOOL[a.tool]} would take ${k(saved)} tokens off ${where}`}</h1>
        <p className="lead"><q>{a.summary}</q></p>
        <div className="news-acts">
          {openOnes.length > 0 && <Button variant="primary" icon="check" disabled={busy} onClick={() => setDrafts(openOnes.reduce((d, l) => take(l.list, d), drafts))}>Take {openOnes.length === switched.length ? 'all ' : 'the other '}{plural(openOnes.length, 'choice')}</Button>}
          {openOnes.length === 0 && waits.length > 0 && <Button icon="undo" disabled={busy} onClick={() => setDrafts(waits.reduce((d, l) => leave(l.list, d), drafts))}>Take none of it</Button>}
          <Button icon="refresh" onClick={again}>Ask again</Button>
          <span className="advise-by">{TOOL[a.tool]}{model ? ` ${model}` : ''}, {moment(a.made_at)}, {k(a.tokens_in + a.tokens_out)} tokens{done > 0 ? `. ${done} of its ${plural(lines.length, 'point')} ${done === 1 ? 'is' : 'are'} done already` : ''}</span>
        </div>
      </header>
      {n > 0 && (
        <ul className="arrivals cuts" ref={root}>
          {ready && <li className="arrivals-bolt" aria-hidden="true" style={{ width: SIDE, height: at.h }}><Flow w={SIDE} h={at.h} strands={[
            { way: foot, width: Math.max(4, wide(shownLeft)), tip: 0.5, tone: 'dark', loads: [{ tokens: 1, text: DIGITS }] },
            ...shown.map((l, i) => ({ way: ways[i]!, width: marks[i]!.width, tip: 0.7, tone: 'lit' as const, loads: [{ tokens: Math.max(1, l.saves), text: `${l.name} ${l.saves}  ` }] })),
          ]} /></li>}
          <li className="cut-end"><p><b>{k(now)}</b> {about === GLOBAL ? 'tokens over the starts of all projects now' : 'tokens before you type, now'}</p></li>
          {shown.map((l) => (
            <li key={refId(l.tip)} className={`arrival ${kindOf(l.kind).family}${l.at === 'waits' ? ' taken' : ''}`}>
              <span className="mark"><Icon name={iconOf(l.kind)} size={20} /></span>
              <div className="arrival-name">
                <button type="button" onClick={() => { const first = props.projects.find((p) => p.items.some((i) => i.switch && refId(i.switch) === refId(l.tip))); if (about === GLOBAL && first && !project.items.some((i) => i.switch && refId(i.switch) === refId(l.tip))) select(first.id); open({ kind: l.kind, ref: refId(l.tip), name: l.name }) }}><b><Name>{l.name}</Name></b></button>
                <p>{l.tip.why} {reach(l.tip)}</p>
              </div>
              <span className="arrival-size">{l.saves > 0 ? <b className="cut">−{k(l.saves)}</b> : l.tip.act === 'shorten' && l.size > 0 ? <b>{k(l.size)}</b> : <small>no size</small>}</span>
              <span className="arrival-act">{act(l)}</span>
            </li>
          ))}
          <li className="cut-end"><p><b>{k(shownLeft)}</b> {n < todo.length ? `after these ${n}` : 'would be left'}</p>{(more || n < todo.length) && todo.length > FIRST && <Button icon="chevron" expanded={more} onClick={() => setMore(!more)}>{more ? 'Show the first only' : `Show the other ${todo.length - n}, ${k(shownLeft - left)} more`}</Button>}</li>
        </ul>
      )}
      {n === 0 && <p className="none">{lines.length > 0 ? 'Everything it said is done.' : 'It found nothing that is clearly not needed.'} Ask again when something new loads.</p>}
    </>
  )
}

/** A long text can become half as long, so it stands where that much would stand. */
const gain = (l: Line) => (l.tip.act === 'shorten' ? l.size / 2 : l.saves)

export function AdvicePage(props: ScreenProps & { busy: boolean }) {
  const { project, projects, names, drafts, setup, everywhere, set, version, busy } = props
  const [whose, setWhose] = useState<'one' | 'every'>('one')
  const about = whose === 'one' ? project.id : GLOBAL
  const [turn, setTurn] = useState(0)
  const load = useAdvice(about, version + turn / 1000)
  /** The person wants to ask again, though there is an answer. */
  const [anew, setAnew] = useState<string | null>(null)
  const { data } = load
  const source = whose === 'one' ? setup.data : everywhere
  const switches = useMemo(() => new Map((source ? switchesOf(source) : []).map((s) => [refId(s), s])), [source])
  const at = whose === 'one' ? [project] : projects
  const now = at.reduce((n, p) => n + totals(p, {}).after, 0)
  const lines = useMemo((): Line[] => (data?.advice?.tips ?? []).map((tip): Line => {
    const list = wants(tip, about, { projects, set, switches })
    const d = take(list, {})
    const saves = tip.act === 'shorten' ? 0 : at.reduce((n, p) => n + totals(p, {}).after - totals(p, d).after, 0)
    const entry = source?.entries.find((e) => e.switch && refId(e.switch) === refId(tip))
    const kind = entry?.kind ?? (KIND_OF[tip.control] as Kinds)
    const size = Math.max(0, ...at.map((p) => p.items.filter((i) => i.when === 'startup' && i.switch && refId(i.switch) === refId(tip)).reduce((n, i) => n + i.tokens, 0)))
    return { tip, list, kind, name: entry && (kind === 'connector' || kind === 'mcp') ? readable(entry.name) : refName(tip), saves, size, at: tip.act === 'shorten' ? 'none' : standing(list, drafts) }
  }).sort((a, b) => gain(b) - gain(a)), [data, about, projects, set, switches, drafts, source])
  const asking = data?.asking
  const mine = asking && asking.setup === about
  const other = asking && !mine ? `${TOOL[asking.tool]} is still answering about ${asking.setup === GLOBAL ? 'every project' : names.get(asking.setup ?? '') ?? 'another project'}. One question at a time.` : ''
  const again = () => setTurn((t) => t + 1)
  return (
    <main className="news advice scroll">
      <div className="advice-whose"><Segmented label="Advice about" value={whose} options={[{ value: 'one', label: names.get(project.id)! }, { value: 'every', label: 'Every project' }]} onChange={(v) => { setWhose(v); setAnew(null) }} /></div>
      {!data || !source ? <header><h1>Advice</h1><Reading what="Looking for Claude Code and Codex." load={load} /></header>
        : mine ? <Asking tool={asking.tool} since={asking.since} stop={() => { void stopAdvice(about).then(again) }} />
        : data.advice && anew !== about ? <Answer key={about} a={data.advice} lines={lines} about={about} props={props} now={now} busy={busy} again={() => setAnew(about)} />
        : <Ask key={about} about={about} name={names.get(project.id)!} tools={data.tools} problem={data.problem} blocked={other} {...(data.advice ? { back: () => setAnew(null) } : {})} asked={() => { setAnew(null); again() }} />}
    </main>
  )
}
