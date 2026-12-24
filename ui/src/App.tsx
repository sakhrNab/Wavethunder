import { useEffect, useMemo, useRef, useState } from 'react'
import { applySetups, editText, goToVersion, pageFromUrl, redoVersion, saveDraft, undoOnly, undoVersion, useReport } from './api'
import { Grid } from './Grid'
import { type Drafts, type Feature, type Kinds, type Project, type Report, type SetMap, type State, type Target, type Version, GLOBAL, draftsOf, k, labels, plural, reset, visible } from './model'
import { SetupPage } from './Setup'
import { Sheet } from './Sheet'
import { Startup } from './Startup'
import { TimelinePage } from './Timeline'
import { Button, Icon, Menu, Picker, Segmented, useDismiss } from './ui/controls'
import { type Notice, Waiting } from './Waiting'

/** Everything a screen gets. `setDrafts` saves a choice; only Apply changes Claude Code's files. */
export interface ScreenProps {
  project: Project
  projects: Project[]
  names: Map<string, string>
  drafts: Drafts
  setDrafts: (next: Drafts) => void
  select: (projectId: string) => void
  /** Opens the setup of this project at one kind. */
  deeper: (kind: Kinds) => void
  /** Opens one item in the side panel, on any page. */
  open: (t: Target) => void
  set: SetMap
  versions: Version[]
  /** The version the person is at; 0 is before the first. */
  here: number
  /** What is open in the side panel. */
  target: Target | null
}

function Editions({ features }: { features: Feature[] }) {
  const [open, setOpen] = useState(false)
  const [close] = useState(() => () => setOpen(false))
  const root = useDismiss(open, close)
  const list = (edition: Feature['edition']) => (
    <ul>
      {features.filter((f) => f.edition === edition).map((f) => (
        <li key={f.id} className={f.built ? 'built' : ''}>
          <span className="tick">{f.built && <Icon name="check" size={14} />}</span>{f.name}{!f.built && <small>planned</small>}
        </li>
      ))}
    </ul>
  )
  return (
    <div className="editions" ref={root}>
      <Button expanded={open} onClick={() => setOpen(!open)}>Free edition</Button>
      {open && (
        <div className="editions-panel" role="dialog" aria-label="Free and Team">
          <section><h2>Free</h2><p>Everything one person needs, on their own computer.</p>{list('free')}</section>
          <section><h2>Team</h2><p>What a company shares. Paid, not on sale yet.</p>{list('team')}</section>
        </div>
      )}
    </div>
  )
}

/** What changed between two sets of choices, setup by setup. `null` forgets one. */
function difference(from: Drafts, to: Drafts) {
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((setup) => {
    const a = from[setup] ?? {}
    const b = to[setup] ?? {}
    const picks = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((id) => a[id] !== b[id]).map((id) => {
      const at = id.indexOf(':')
      return { control: id.slice(0, at) as 'skill', key: id.slice(at + 1), state: (b[id] ?? null) as State | null }
    })
    return picks.length ? [{ setup, picks }] : []
  })
}

function withPicks(d: Drafts, changes: ReturnType<typeof difference>): Drafts {
  const out = { ...d }
  for (const { setup, picks } of changes) {
    const mine = { ...out[setup] }
    for (const p of picks) { if (p.state === null) delete mine[`${p.control}:${p.key}`]; else mine[`${p.control}:${p.key}`] = p.state }
    out[setup] = mine
  }
  return out
}

type Page = 'strike' | 'setup' | 'grid' | 'time'
const PAGES = [{ value: 'strike', label: 'Overview' }, { value: 'setup', label: 'Setup' }, { value: 'grid', label: 'All projects' }, { value: 'time', label: 'Timeline' }] as const
const remembered = (name: string) => sessionStorage.getItem(`wt-${name}`) ?? ''
const remember = (name: string, value: string) => sessionStorage.setItem(`wt-${name}`, value)

function Frame({ report, again, scanning, failed }: { report: Report; again: () => void; scanning: boolean; failed: string }) {
  const projects = useMemo(() => visible(report), [report])
  const names = useMemo(() => labels(projects), [projects])
  const [id, setId] = useState(() => remembered('project'))
  const [page, setPage] = useState<Page>(() => PAGES.find((p) => p.value === (pageFromUrl || remembered('page')))?.value ?? 'strike')
  const [kind, setKind] = useState<Kinds | null>(null)
  const [history, setHistory] = useState<Drafts[]>(() => [draftsOf(report.drafts)])
  /** First the work itself, then reading how things are now. A second press must wait for both. */
  const [step, setStep] = useState<'work' | 'read' | null>(null)
  const busy = step === 'work' || (step === 'read' && !failed)
  const [future, setFuture] = useState<Drafts[]>([])
  const [target, setTarget] = useState<Target | null>(null)
  const [closeSheet] = useState(() => () => setTarget(null))
  const [version, setVersion] = useState(0)
  /** After Apply the saved choices are read again, once the new report is there. */
  const [seen, setSeen] = useState(report)
  /** The choices as they were at that moment, so one made since then is not lost. */
  const [resync, setResync] = useState<Drafts | null>(null)
  if (report !== seen) {
    setSeen(report)
    if (step === 'read') setStep(null)
    if (resync) { setResync(null); setHistory([withPicks(draftsOf(report.drafts), difference(resync, history.at(-1)!))]); setFuture([]) }
  }
  const [notice, setNotice] = useState<Notice | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const project = projects.find((p) => p.id === id) ?? projects[0]
  const drafts = history.at(-1)!
  const select = (next: string) => { remember('project', next); setId(next) }
  const open = (next: Page) => { remember('page', next); setPage(next) }

  /** Shown at once, saved right behind it, in order. If saving fails the screen goes back to what is saved. */
  const save = (next: Drafts, steps: Drafts[]) => {
    const before = drafts
    setHistory(steps)
    setNotice(null)
    for (const { setup, picks } of difference(before, next)) {
      queue.current = queue.current.then(() => saveDraft(setup, picks)).catch((e: Error) => {
        setHistory([before])
        setNotice({ text: 'That choice was not saved', problems: [e.message] })
      })
    }
  }
  const setDrafts = (next: Drafts) => { setFuture([]); save(next, [...history, next]) }
  const settle = async (work: () => Promise<Notice>) => {
    setStep('work')
    await queue.current
    try { setNotice(await work()) } catch (e) { setNotice({ text: 'That did not work', problems: [(e as Error).message] }) }
    // From here Undo and Redo speak about versions, so older steps through choices are over.
    setFuture([])
    setHistory((h) => h.slice(-1))
    setVersion((v) => v + 1)
    // Free again once the new report is there, or a second press would act on the old list.
    setStep('read')
    again()
  }
  const report1 = (r: { done: unknown[]; files: unknown[]; problems: string[] }, what: string): Notice => {
    const n = r.done.length + r.files.length
    return { text: n ? `${plural(n, 'change')} ${what}` : 'Nothing was changed', problems: r.problems }
  }
  const said = (r: Parameters<typeof report1>[0], text: string): Notice => ({ text, problems: r.problems })
  const apply = (setups: string[]) => settle(async () => {
    const r = await applySetups(setups)
    setResync(drafts)
    return report1(r, 'applied')
  })
  const { versions, set, here } = report
  const takeBack = (v: number) => settle(async () => report1(await undoOnly(v), 'taken back, as a new version'))
  const goTo = (v: number) => settle(async () => {
    const r = await goToVersion(v)
    if (r.problems.length) return report1(r, 'made to go there')
    return { text: v === 0 ? 'Everything is as it was before Wavethunder' : `Everything is as it was at version ${versions.find((x) => x.id === v)?.number}`, problems: [] }
  })
  const saveText = async (setup: string, file: string, was: string, text: string) => {
    let ok = false
    await settle(async () => { const r = await editText(setup, file, was, text); ok = r.problems.length === 0; return { text: 'Text saved as a new version', problems: r.problems } })
    return ok
  }

  /** Undo and Redo work on choices first, then on versions, so one button undoes everything. */
  const last = versions.find((v) => v.id === here)
  const next = versions.find((v) => v.id === report.next)
  const undo = () => {
    if (history.length > 1) { setFuture([drafts, ...future]); save(history.at(-2)!, history.slice(0, -1)) } else if (last) settle(async () => said(await undoVersion(here), `Version ${last.number} undone`))
  }
  const redo = () => {
    if (future[0]) { setFuture(future.slice(1)); save(future[0], [...history, future[0]]) } else if (next) settle(async () => said(await redoVersion(here), `Version ${next.number} is back`))
  }
  const setIn = (ids: string[]) => ids.filter((x) => (set[x]?.length ?? 0) > 0)
  const count = (ids: string[]) => ids.reduce((n, x) => n + (set[x]?.length ?? 0), 0)

  if (!project) {
    return <main className="message"><h1>No projects yet</h1><p>Open a folder with Claude Code once, then scan again.</p><Button variant="primary" icon="refresh" onClick={again}>Scan again</Button></main>
  }
  const screen: ScreenProps = { project, projects, names, drafts, setDrafts, select, deeper: (next) => { setKind(next); open('setup') }, open: setTarget, set, versions, here, target }
  const every = setIn(projects.map((p) => p.id))
  const waiting = Object.values(drafts).some((d) => Object.keys(d).length > 0)
  return (
    <>
      <header className="bar">
        <span className="brand"><Icon name="bolt" size={20} />Wavethunder</span>
        <Picker label="Project" value={project.id} onChange={select} options={projects.map((p) => ({ value: p.id, label: names.get(p.id)!, note: p.path, value2: k(p.start_tokens) }))} />
        <Segmented label="Page" value={page} options={PAGES} onChange={(p) => { setKind(null); open(p) }} />
        <span className="bar-space" />
        <Button icon="undo" disabled={(history.length < 2 && (!last || waiting)) || busy} onClick={undo}>{history.length < 2 && last && !waiting ? `Undo version ${last.number}` : 'Undo'}</Button>
        <Button icon="redo" disabled={(!future[0] && (!next || waiting)) || busy} onClick={redo}>{!future[0] && next && !waiting ? `Redo version ${next.number}` : 'Redo'}</Button>
        <Menu label="Reset" title="Back to defaults" items={[
          { label: `Reset ${names.get(project.id)} to global`, note: count([project.id]) ? `Clears ${plural(count([project.id]), 'setting')} made for this project. Waits for Apply.` : 'It does already.', disabled: !setIn([project.id]).length, onPick: () => setDrafts(reset(drafts, set, [project.id])) },
          { label: 'Reset every project to global', note: every.length ? `Clears ${plural(count(every), 'setting')} in ${plural(every.length, 'project')}. Waits for Apply.` : 'They all do already.', disabled: !every.length, onPick: () => setDrafts(reset(drafts, set, every)) },
          { label: "Reset global to Claude Code's defaults", note: count([GLOBAL]) ? `Clears ${plural(count([GLOBAL]), 'setting')} for skills, memory and hooks. Your plugins stay. Waits for Apply.` : 'Nothing is set for skills, memory or hooks. Plugins are never reset.', disabled: !setIn([GLOBAL]).length, onPick: () => setDrafts(reset(drafts, set, [GLOBAL])) },
          { label: 'Go back to before Wavethunder', note: 'Undoes every version now, without waiting for Apply. You can go forward again.', disabled: !last || busy, onPick: () => goTo(0) },
        ]} />
        <Button icon="refresh" label={scanning ? 'Scanning' : 'Scan again'} disabled={scanning} onClick={() => { setVersion((v) => v + 1); again() }} />
        <Editions features={report.features} />
      </header>
      <div className={target ? 'stage with-sheet' : 'stage'}>
      {page === 'strike' && <Startup {...screen} />}
      {page === 'grid' && <Grid {...screen} />}
      {page === 'setup' && <SetupPage key={kind ?? ''} {...screen} start={kind} version={version} />}
      {page === 'time' && <TimelinePage {...screen} version={version} busy={busy} takeBack={takeBack} goTo={goTo} />}
      {target && <Sheet key={`${project.id}:${target.kind}:${target.ref}:${target.name}:${target.note ?? ''}`} {...screen} target={target} version={version} busy={busy} close={closeSheet} save={saveText} takeBack={takeBack} goTo={goTo} />}
      </div>
      <Waiting drafts={drafts} names={names} busy={busy} notice={failed ? { text: notice?.text ?? 'Your projects could not be read again', problems: [...(notice?.problems ?? []), `What you see may be old, because your projects could not be read again: ${failed} Press Scan again.`] } : notice} clearNotice={() => setNotice(null)} apply={apply}
        forget={(setup) => { const next = setup === null ? {} : { ...drafts, [setup]: {} }; setDrafts(next) }} />
    </>
  )
}

export function App() {
  const [load, again] = useReport()
  useEffect(() => {
    const pause = () => document.documentElement.classList.toggle('hidden-tab', document.hidden)
    document.addEventListener('visibilitychange', pause)
    return () => document.removeEventListener('visibilitychange', pause)
  }, [])
  if (load.data) return <Frame report={load.data} again={again} scanning={load.busy} failed={load.busy ? '' : load.error} />
  if (load.error && !load.busy) return <main className="message"><h1>Nothing to show</h1><p>{load.error}</p><Button variant="primary" icon="refresh" onClick={again}>Try again</Button></main>
  return <main className="message" aria-busy="true"><span className="scan-mark"><Icon name="bolt" size={56} /></span><h1>Reading your sessions</h1><p>Measuring what each project loads. This takes a few seconds.</p></main>
}
