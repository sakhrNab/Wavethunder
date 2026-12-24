import { useEffect, useMemo, useRef, useState } from 'react'
import { applySetup, pageFromUrl, saveDraft, undoChange, useReport } from './api'
import { Grid } from './Grid'
import { type Drafts, type Feature, type Kinds, type Project, type Report, type State, draftsOf, k, labels, plural, visible } from './model'
import { SetupPage } from './Setup'
import { Startup } from './Startup'
import { Button, Icon, Picker, Segmented, useDismiss } from './ui/controls'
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

type Page = 'strike' | 'setup' | 'grid'
const PAGES = [{ value: 'strike', label: 'Overview' }, { value: 'setup', label: 'Setup' }, { value: 'grid', label: 'All projects' }] as const
const remembered = (name: string) => sessionStorage.getItem(`wt-${name}`) ?? ''
const remember = (name: string, value: string) => sessionStorage.setItem(`wt-${name}`, value)

function Frame({ report, again, scanning }: { report: Report; again: () => void; scanning: boolean }) {
  const projects = useMemo(() => visible(report), [report])
  const names = useMemo(() => labels(projects), [projects])
  const [id, setId] = useState(() => remembered('project'))
  const [page, setPage] = useState<Page>(() => PAGES.find((p) => p.value === (pageFromUrl || remembered('page')))?.value ?? 'strike')
  const [kind, setKind] = useState<Kinds | null>(null)
  const [history, setHistory] = useState<Drafts[]>(() => [draftsOf(report.drafts)])
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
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
  const setDrafts = (next: Drafts) => save(next, [...history, next])
  const settle = async (work: () => Promise<Notice>) => {
    setBusy(true)
    await queue.current
    try { setNotice(await work()) } catch (e) { setNotice({ text: 'That did not work', problems: [(e as Error).message] }) }
    setBusy(false)
    setVersion((v) => v + 1)
    again()
  }
  const apply = (setups: string[]) => settle(async () => {
    let done = 0
    const problems: string[] = []
    let left = drafts
    for (const s of setups) {
      const r = await applySetup(s)
      done += r.done.length
      problems.push(...r.problems)
      const applied = new Set(r.done.map((d) => `${d.control}:${d.key}`))
      left = { ...left, [s]: Object.fromEntries(Object.entries(left[s] ?? {}).filter(([ref]) => !applied.has(ref))) }
    }
    // Undo in the bar is for choices. An applied change is undone from its history.
    setHistory([left])
    return { text: done ? `${plural(done, 'choice')} applied` : 'Nothing was changed', problems }
  })
  const undoApplied = (change: number) => settle(async () => {
    const r = await undoChange(change)
    return { text: r.done.length ? `${plural(r.done.length, 'setting')} put back` : 'Nothing was changed', problems: r.problems }
  })

  if (!project) {
    return <main className="message"><h1>No projects yet</h1><p>Open a folder with Claude Code once, then scan again.</p><Button variant="primary" icon="refresh" onClick={again}>Scan again</Button></main>
  }
  const screen: ScreenProps = { project, projects, names, drafts, setDrafts, select, deeper: (next) => { setKind(next); open('setup') } }
  return (
    <>
      <header className="bar">
        <span className="brand"><Icon name="bolt" size={20} />Wavethunder</span>
        <Picker label="Project" value={project.id} onChange={select} options={projects.map((p) => ({ value: p.id, label: names.get(p.id)!, note: p.path, value2: k(p.start_tokens) }))} />
        <Segmented label="Page" value={page} options={PAGES} onChange={(p) => { setKind(null); open(p) }} />
        <span className="bar-space" />
        <Button icon="undo" disabled={history.length < 2 || busy} onClick={() => save(history.at(-2)!, history.slice(0, -1))}>Undo</Button>
        <Button icon="refresh" label={scanning ? 'Scanning' : 'Scan again'} disabled={scanning} onClick={() => { setVersion((v) => v + 1); again() }} />
        <Editions features={report.features} />
      </header>
      {page === 'strike' && <Startup {...screen} />}
      {page === 'grid' && <Grid {...screen} />}
      {page === 'setup' && <SetupPage key={kind ?? ''} {...screen} start={kind} version={version} busy={busy} undoApplied={undoApplied} />}
      <Waiting drafts={drafts} names={names} busy={busy} notice={notice} clearNotice={() => setNotice(null)} apply={apply}
        forget={(setup) => { const next = setup === null ? {} : { ...drafts, [setup]: {} }; save(next, [...history, next]) }} />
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
  if (load.data) return <Frame report={load.data} again={again} scanning={load.busy} />
  if (load.error && !load.busy) return <main className="message"><h1>Nothing to show</h1><p>{load.error}</p><Button variant="primary" icon="refresh" onClick={again}>Try again</Button></main>
  return <main className="message" aria-busy="true"><span className="scan-mark"><Icon name="bolt" size={56} /></span><h1>Reading your sessions</h1><p>Measuring what each project loads. This takes a few seconds.</p></main>
}
