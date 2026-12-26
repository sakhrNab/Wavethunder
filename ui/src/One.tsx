/** Setting up one session and no other: which one, what differs in it, and the command that starts it that way. */
import { isGuards } from './rules'
import { type RefObject, useMemo, useState } from 'react'
import { copy as copyText } from './desktop'
import { type Running, chooseOwn, forgetOwn, useOwn } from './api'
import { draftRows, useGround } from './Changes'
import { type Ground, type Project, type Session, k, plural, totals } from './model'
import { type Own, type Picks, differing, draftsForOne, picksOf, since } from './alone'
import { Button, Picker, useDismiss } from './ui/controls'
import { Diff } from './ui/diff'
import './one.css'

/** The time alone where it was today, so a name stays short. */
const when = (t: number) => {
  const [d, today] = [new Date(t * 1000), new Date()]
  return d.toLocaleString('en', { ...(d.toDateString() === today.toDateString() ? {} : { day: 'numeric', month: 'short' }), hour: 'numeric', minute: '2-digit' })
}
const kept = (): { project: string; session: string } | null => { try { return JSON.parse(sessionStorage.getItem('wt-one') ?? 'null') } catch { return null } }

/** What a page has to know when it speaks of one session. */
export interface One { id: string; name: string }
type Steps = { session: string; past: Picks[]; now: Picks | null; future: Picks[] }
const NONE: Omit<Steps, 'session'> = { past: [], now: null, future: [] }

interface Needs { project: Project | undefined; running: readonly Running[]; sessions: readonly Session[]; version: number; /** Where every write waits its turn. */ queue: RefObject<Promise<unknown>> }
/** The chosen session and its choices. They are saved at once, for nothing reads them until its command is run. */
export function useOne({ project, running, sessions, version, queue }: Needs) {
  const [chosen, setChosen] = useState(kept)
  const load = useOwn(`${version}.${running.map((r) => r.id).join()}`)
  const [saved, setSaved] = useState<{ over: Own[] | null; list: Own[] } | null>(null)
  const all = saved && saved.over === load.data ? saved.list : load.data ?? []
  const id = chosen && chosen.project === project?.id ? chosen.session : null
  const [kept_, setSteps] = useState<Steps>({ session: '', ...NONE })
  const steps = kept_.session === id ? kept_ : { session: id ?? '', ...NONE }
  const [error, setError] = useState('')
  const own = all.find((o) => o.session === id)
  const picks = steps.now ?? picksOf(own)

  const choose = (session: string | null) => {
    const next = session && project ? { project: project.id, session } : null
    sessionStorage.setItem('wt-one', JSON.stringify(next))
    setChosen(next)
    setSteps({ session: session ?? '', ...NONE })
    setError('')
  }
  const run = (next: Picks, work: () => Promise<Own[]>) => {
    const over = load.data
    queue.current = queue.current.then(work).then((list) => {
      setSaved({ over, list })
      setError('')
      // From here the saved list speaks, unless another choice was made in between.
      setSteps((s) => (s.session === id && s.now === next ? { ...s, now: null } : s))
    }).catch((e: Error) => {
      setSteps({ session: id ?? '', ...NONE })
      setError(e.message)
    })
  }
  const write = (next: Picks, to: Omit<Steps, 'session' | 'now'>) => {
    if (!id || !project) return
    setSteps({ session: id, now: next, ...to })
    const changed = [...new Set([...Object.keys(picks), ...Object.keys(next)])].filter((r) => picks[r] !== next[r])
    // Nothing left that differs: then there is no file to start it with either.
    if (changed.length) run(next, () => Object.keys(next).length === 0 ? forgetOwn(id) : chooseOwn(project.id, id, changed.map((r) => ({ control: r.slice(0, r.indexOf(':')), key: r.slice(r.indexOf(':') + 1), state: next[r] ?? null }))))
  }
  const name = (session: string) => {
    const open = running.find((r) => r.id === session)
    if (open) return open.name || 'Open session without a name'
    const old = sessions.find((s) => s.id === session)
    if (old) return `Session, ${when(old.file_modified)}`
    const mine = all.find((o) => o.session === session)
    return mine ? `New session, ${when(mine.made_at)}` : 'A new session'
  }
  return {
    id, own, picks, error, name, choose,
    /** Sessions of this project that differ from it. */
    mine: all.filter((o) => o.project === project?.id && o.picks.length > 0),
    set: (next: Picks, ground: Ground) => write(differing(next, ground), { past: [...steps.past, picks], future: [] }),
    begin: () => choose(crypto.randomUUID()),
    back: steps.past.at(-1), ahead: steps.future[0],
    undo: () => { const b = steps.past.at(-1); if (b) write(b, { past: steps.past.slice(0, -1), future: [picks, ...steps.future] }) },
    redo: () => { const f = steps.future[0]; if (f) write(f, { past: [...steps.past, picks], future: steps.future.slice(1) }) },
    forget: () => { if (!id) return; const none = {}; setSteps({ session: id, past: [...steps.past, picks], now: none, future: [] }); run(none, () => forgetOwn(id)) },
  }
}
export type OneState = ReturnType<typeof useOne>

/** For whom the switches count: every session of the project, or one. `here`: the page can speak of one. */
export function Scope({ one, running, project, here, turnTo }: { one: OneState; running: readonly Running[]; project: string; here: boolean; turnTo: (session: string) => void }) {
  const open = running.filter((r) => r.project === project)
  const known = new Set(one.mine.map((o) => o.session))
  const id = one.id
  const said = (session: string) => { const n = one.mine.find((o) => o.session === session)?.picks.length; return [n ? `${plural(n, 'thing differs', 'things differ')}` : '', open.some((r) => r.id === session) ? 'open now' : ''].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase()) }
  // The chosen one, as long as nothing differs in it, and it is in no other list.
  const blank = id !== null && !known.has(id) && !open.some((r) => r.id === id) ? id : null
  const unborn = blank !== null && one.name(blank) === 'A new session'
  const list = [...(blank && !unborn ? [blank] : []), ...one.mine.map((o) => o.session), ...open.filter((r) => !known.has(r.id)).map((r) => r.id)]
  return (
    <Picker label="Session" over={id && !here ? 'This page is about' : 'Changes count for'} value={id && here ? id : 'every'} onChange={turnTo}
      options={[{ value: 'every', label: 'Every session', note: 'The whole project' }, { value: unborn ? blank : 'new', label: 'A new session', note: 'Started with a command in a terminal' }, ...list.map((s) => ({ value: s, label: one.name(s), note: said(s) || 'Like the project' }))]} />
  )
}

export function CopyCommand({ command, primary, again }: { command: string; primary?: boolean; /** The session was held before, or is open. */ again: boolean }) {
  const [done, setDone] = useState<'' | 'yes' | 'no'>('')
  const copy = () => copyText(command).then(() => setDone('yes'), () => setDone('no')).finally(() => setTimeout(() => setDone(''), 2500))
  return <Button variant={primary ? 'primary' : 'quiet'} icon={done === 'yes' ? 'check' : 'copy'} onClick={() => { void copy() }}>{done === 'yes' ? 'Copied' : done === 'no' ? 'Not copied, see Review' : again ? 'Copy command to reopen it' : 'Copy start command'}</Button>
}

/** The bar of one session. What differs is saved already. It counts once the session is started with its command. */
export function OneBar({ one, project, running, sessions, waiting }: { one: OneState; project: Project; running: readonly Running[]; sessions: readonly Session[]; /** Choices for the whole project that wait. */ waiting: number }) {
  const [open, setOpen] = useState(false)
  const [close] = useState(() => () => setOpen(false))
  const root = useDismiss(open, close)
  const ground = useGround()
  const { own, picks, id } = one
  const n = Object.keys(picks).length
  const drafts = useMemo(() => draftsForOne(project.id, picks), [project.id, picks])
  const moved = totals(project, drafts).after - totals(project, {}).after
  const there = running.find((r) => r.id === id)
  const late = there ? since(own, there.started_at) : 0
  const ready = n > 0 && own !== undefined
  const old = there !== undefined || own?.started === true || sessions.some((s) => s.id === id)
  // First what loads, then the limits.
  const sorted = Object.fromEntries(Object.entries(picks).sort(([a], [b]) => Number(a.startsWith('limit:')) - Number(b.startsWith('limit:'))))
  // The guard reads its lines at every call, so they need no new start.
  const lines = Object.keys(picks).every(isGuards)
  const how = lines && old ? 'The guard follows these lines from its next call on. Nothing has to be started again.' : there ? (late === 0 ? 'It was opened after these choices. If you used its command, they are in force.' : 'It is open now. Close it there first, then run the command to go on with it.')
    : own?.started ? 'Run the command in a terminal. It goes on with this session.' : 'Run the command in a terminal. It starts this session, and only this one.'
  if (n === 0) {
    return (
      <div className="waiting one-bar calm" role="status">
        <p><b>This session is still like the project</b><span className={one.error ? 'trouble' : ''}>{one.error || 'What you switch now counts for this session only. When you are done, copy one command and run it in a terminal. The Claude app cannot do this.'}</span></p>
        <Button onClick={() => one.choose(null)}>Back to every session</Button>
      </div>
    )
  }
  return (
    <div className="waiting one-bar" ref={root}>
      {open && (
        <div className="review" role="dialog" aria-label="What differs in this session">
          <section>
            <header><h2>What differs from the project</h2><Button onClick={one.forget}>Forget all</Button></header>
            <Diff rows={draftRows(project.id, sorted, ground, (ref) => one.set(Object.fromEntries(Object.entries(picks).filter(([r]) => r !== ref)), ground))} most={24} label="What differs in this session" />
          </section>
          {!(lines && old) && <section>
            <h2>{old ? 'How to reopen it' : 'How to start it'}</h2>
            <ol className="one-steps">
              {there && <li>Close it where it is open. Your conversation is kept.</li>}
              <li>Run this in a terminal:<code tabIndex={0}>{own?.command ?? 'Saving.'}</code></li>
            </ol>
            <p>{own?.started && 'What it has read already stays in its conversation until /clear or /compact. '}The Claude app cannot start a session this way, only a terminal can.</p>
          </section>}
          {picks['hooks:all'] === 'off' && <p className="warn">Switching hooks off also stops hooks that protect you, and your status line.</p>}
        </div>
      )}
      <p>
        <b>{plural(n, 'thing differs', 'things differ')} in this session{moved !== 0 && `, ${k(Math.abs(moved))} ${moved < 0 ? 'less' : 'more'} at its start`}</b>
        <span className={one.error ? 'trouble' : ''}>{one.error || `${how}${waiting > 0 ? ` ${plural(waiting, 'choice')} for the project still ${waiting === 1 ? 'waits' : 'wait'} there.` : ''}`}</span>
      </p>
      <Button expanded={open} onClick={() => setOpen(!open)}>Review</Button>
      {ready && !(lines && old) && <CopyCommand primary again={old} command={own.command} />}
    </div>
  )
}

/** Sessions of this project that have a setup of their own, on the page Sessions. The open ones stand in their own list. */
export function OwnSetups({ one, running, go }: { one: OneState; running: readonly Running[]; go: (session: string) => void }) {
  const list = one.mine.filter((o) => !running.some((r) => r.id === o.session))
  if (list.length === 0) return null
  return (
    <section className="open-now own-setups" aria-label="Sessions with their own setup">
      <h2>{plural(list.length, 'session has', 'sessions have')} a setup of {list.length === 1 ? 'its' : 'their'} own</h2>
      <ul>
        {list.map((o) => (
          <li key={o.session}>
            <p><b>{one.name(o.session)}</b><small>{plural(o.picks.length, 'thing differs', 'things differ')} from the project{o.started ? '' : ', not started yet'}</small></p>
            <Button onClick={() => go(o.session)}>Open its setup</Button>
            <CopyCommand again={o.started} command={o.command} />
          </li>
        ))}
      </ul>
    </section>
  )
}
export const hasOwn = (one: OneState, session: string) => one.mine.some((o) => o.session === session)
