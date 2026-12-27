import { useEffect, useMemo, useRef, useState } from 'react'
import { type Load, type Running, applySetups, useFresh, usePulse, editText, goToVersion, pageFromUrl, redoVersion, saveDraft, undoOnly, undoVersion, useGuard, useReport, useRunning, useSetup, useTimeline } from './api'
import { AdvicePage } from './Advice'
import { Grid } from './Grid'
import { type Aim, GuardPage, stopsNow } from './Guard'
import { isGuards } from './rules'
import { KINDS, type Tab, countOf, kindOf, switchesOf } from './kinds'
import { LimitsPage } from './Limits'
import { type Drafts, type Feature, type Kinds, type Part, type Project, type Report, type SetMap, type Setup, type State, type Target, type Version, GLOBAL, countLoaded, draftsOf, forgetOne, k, labels, plural, reset, totals, visible, wayBack, withLoaded, groundOf } from './model'
import { NewsBar, NewsPage, arrivals, told } from './News'
import { type One, type OneState, OneBar, Scope, useOne } from './One'
import { draftsForOne, groundForOne, projectForOne, setupForOne } from './alone'
import { SetupPage } from './Setup'
import { SpendingPage } from './Spending'
import { Sheet } from './Sheet'
import { Startup } from './Startup'
import { TimelinePage } from './Timeline'
import { Button, Icon, type IconName, Menu, Picker, useDismiss, useWide } from './ui/controls'
import { BigBolt } from './ui/flow'
import { Back } from './Back'
import { GroundProvider, VersionDiff, stepRows } from './Changes'
import { Diff } from './ui/diff'
import { Peek } from './ui/peek'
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
  deeper: (kind: Kinds, part?: Part) => void
  /** Opens one item in the side panel, on any page. */
  open: (t: Target | null) => void
  set: SetMap
  versions: Version[]
  /** The version the person is at; 0 is before the first. */
  here: number
  /** What is open in the side panel. */
  target: Target | null
  /** The files behind the chosen project, and behind the global setup. */
  setup: Load<Setup>
  everywhere: Setup | null
  /** Goes up whenever files or logs may have changed. */
  version: number
  /** The sessions open right now, in any project. */
  running: readonly Running[]
  /** The page is about this one session and no other: every choice counts for it alone. */
  one: One | null
  /** Sessions with a setup of their own, and the way to one of them. */
  own: { state: OneState; go: (session: string) => void }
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
      <Button variant="bare" expanded={open} onClick={() => setOpen(!open)}>Free edition</Button>
      {open && (
        <div className="editions-panel" role="dialog" aria-label="Free and Team">
          <section><h2>Free</h2><p>Everything one person needs, on their own computer. You have it.</p>{list('free')}</section>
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

type Page = 'strike' | 'setup' | 'limits' | 'advice' | 'news' | 'grid' | 'time' | 'guard' | 'spending'
const PAGES: readonly Page[] = ['strike', 'setup', 'limits', 'advice', 'news', 'grid', 'time', 'guard', 'spending']
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
const remembered = (name: string) => sessionStorage.getItem(`wt-${name}`) ?? ''
const remember = (name: string, value: string) => sessionStorage.setItem(`wt-${name}`, value)

function Frame({ report, again, scanning, failed }: { report: Report; again: () => void; scanning: boolean; failed: string }) {
  const [version, setVersion] = useState(0)
  const past = useTimeline(version).data
  const count = useMemo(() => countLoaded(report.projects, past), [report, past])
  const projects = useMemo(() => withLoaded(visible(report), count), [report, count])
  const names = useMemo(() => labels(projects), [projects])
  const [id, setId] = useState(() => remembered('project'))
  const [page, setPage] = useState<Page>(() => PAGES.find((p) => p === (pageFromUrl || remembered('page'))) ?? 'strike')
  const [kind, setKind] = useState<Tab>(() => kindOf(remembered('kind')).id)
  /** One part of that kind alone, such as the built-in ones. Empty for all of them. */
  const [part, setPart] = useState(() => remembered('part') as Part | '')
  const choosePart = (next: Part | '') => { remember('part', next); setPart(next) }
  const [history, setHistory] = useState<Drafts[]>(() => [draftsOf(report.drafts)])
  /** First the work itself, then reading how things are now. A second press must wait for both. */
  const [step, setStep] = useState<'work' | 'read' | null>(null)
  const busy = step === 'work' || (step === 'read' && !failed)
  const [future, setFuture] = useState<Drafts[]>([])
  const [target, setTarget] = useState<Target | null>(null)
  const [closeSheet] = useState(() => () => setTarget(null))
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
  const wide = useWide('(min-width: 1240px)')
  const setup = useSetup(project?.id ?? GLOBAL, version)
  const everywhere = useSetup(GLOBAL, version).data
  const running = useRunning(version)
  const guard = useGuard(version)
  const [aim, setAim] = useState<Aim | null>(null)
  const [aimed] = useState(() => () => setAim(null))
  /** Something started loading: then everything is read again by itself, but never while a person's change is on its way. */
  const refresh = () => { if (step !== null || scanning) return false; setVersion((v) => v + 1); again(); return true }
  usePulse(refresh)
  const fresh = useFresh(version)
  const arrived = useMemo(() => arrivals(fresh.data?.items ?? [], projects), [fresh.data, projects])
  /** The bar was put off. It comes back when there is more than then. */
  const [later, setLater] = useState(() => Number(remembered('later')))
  const select = (next: string) => { remember('project', next); setId(next) }
  const one = useOne({ project, running, sessions: setup.data?.sessions ?? [], version, queue })
  /** The pages about what a session loads can speak of one session. The others tell of every one there was. */
  const canOne = page === 'strike' || page === 'limits' || page === 'guard' || (page === 'setup' && kind !== 'session')
  const inOne = one.id !== null && canOne
  const open = (next: Page) => { remember('page', next); setPage(next); setTarget(null) }
  const openKind = (next: string, only: Part | '' = '') => { choosePart(only); const to = kindOf(next).id; remember('kind', to); setKind(to); open('setup') }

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
    return { ...report1(r, 'applied'), setups }
  })
  const { versions, set, here } = report
  const ground = useMemo(() => groundOf(projects, set, count), [projects, set, count])
  const alone = useMemo(() => (inOne && project ? projectForOne(project) : null), [inOne, project])
  const aloneSetup = useMemo(() => (inOne && setup.data ? setupForOne(setup.data) : null), [inOne, setup.data])
  const aloneGround = useMemo(() => (inOne && project ? groundForOne(ground, project.id, [...project.items.flatMap((i) => (i.switch ? [i.switch] : [])), ...(setup.data ? switchesOf(setup.data) : [])]) : ground), [inOne, project, ground, setup.data])
  const takeBack = (v: number, again = false) => settle(async () => report1(await undoOnly(v), again ? 'put back, as a new version' : 'taken back, as a new version'))
  /** A step over several versions writes at once, so it is shown first. */
  const [ask, setAsk] = useState<number | null>(null)
  const goTo = (v: number) => { setAsk(null); return settle(async () => {
    const r = await goToVersion(v)
    if (r.problems.length) return report1(r, 'made to go there')
    return { text: v === 0 ? 'Everything is as it was before Wavethunder' : `Everything is as it was at version ${versions.find((x) => x.id === v)?.number}`, problems: [] }
  }) }
  /** The one button of a version: undo it, or redo it where it is not in force. */
  const way = (v: Version) => {
    const w = wayBack(v, versions, report.next)
    const go = () => (w.how === 'only' ? takeBack(w.id, w.label.startsWith('Redo')) : w.how === 'redo' ? settle(async () => said(await redoVersion(here), `Version ${v.number} is back`)) : setAsk(w.id))
    return { label: w.label, go }
  }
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
  const settings = (ids: string[]) => ids.reduce((n, x) => n + (set[x]?.length ?? 0), 0)

  if (!project) {
    return <main className="message"><BigBolt calm /><h1>No projects yet</h1><p>Open a folder with Claude Code once, then scan again.</p><Button variant="primary" icon="refresh" onClick={again}>Scan again</Button></main>
  }
  const all: ScreenProps = {
    project, projects, names, drafts, setDrafts, select, deeper: openKind, open: setTarget, set, versions, here, target, setup, everywhere, version, running, one: null,
    own: { state: one, go: (session) => { one.choose(session); open('strike') } },
  }
  const picks = draftsForOne(project.id, one.picks)
  const screen: ScreenProps = alone && one.id ? {
    ...all, project: alone, drafts: picks, setDrafts: (next) => one.set(next[project.id] ?? {}, aloneGround), setup: { ...setup, data: aloneSetup }, everywhere: null, one: { id: one.id, name: one.name(one.id) },
  } : all
  const every = setIn(projects.map((p) => p.id))
  /** Every page says the same of a project: what its next start will load, as it is set now. */
  const nextStart = (p: Project) => k(totals(p, {}).after)
  const after = k(totals(project, drafts).after)
  const waiting = Object.values(drafts).some((d) => Object.keys(d).length > 0)
  /** The open item. Setup keeps it beside its list, other pages lay it over their right edge. */
  const beside = wide && page === 'grid'
  const sheet = (t: Target, close?: () => void) => (
    <Sheet key={`${project.id}:${t.kind}:${t.ref}:${t.name}:${t.note ?? ''}:${t.tab ?? ''}`} {...screen} target={t} busy={busy} over={!beside} {...(close ? { close } : {})} save={saveText} way={way} />
  )
  const place = (at: Page, icon: IconName, label: string, extra?: { size?: number | string | undefined; tab?: Tab; family?: string; live?: number }) => (
    <li key={label}>
      <button type="button" className={`place ${extra?.family ?? ''}`} aria-current={page === at && (!extra?.tab || extra.tab === kind) ? 'page' : undefined} onClick={() => (extra?.tab ? openKind(extra.tab) : open(at))}>
        <Icon name={icon} size={18} />{label}<span>{extra?.live ? <span className="live"><i className="beat busy" />{extra.live}<em> open</em></span> : null}{extra?.size}</span>
      </button>
    </li>
  )
  const steps = history.length > 1 || future[0]
  return (
    <GroundProvider value={aloneGround}>
      <nav className="side" aria-label="Places">
        <p className="brand"><Icon name="bolt" size={20} /><span>Wavethunder</span>
          <button type="button" className={`bell${arrived.length ? ' rings' : ''}`} aria-current={page === 'news' ? 'page' : undefined} aria-label={arrived.length ? `${told(arrived)} since you last looked` : 'Nothing new'} data-tip={arrived.length ? 'What is new' : 'Nothing new'} onClick={() => open('news')}><Icon name="news" size={18} />{arrived.length > 0 && <b>{arrived.length > 99 ? '99+' : arrived.length}</b>}</button>
        </p>
        <div className="side-who">
          <Picker label="Project" value={project.id} under={after === nextStart(project) ? `${after} at the next start` : `${nextStart(project)}, ${after} after Apply`} onChange={select} options={projects.map((p) => ({ value: p.id, label: names.get(p.id)!, note: p.path, value2: nextStart(p) }))} />
          <Scope one={one} running={running} project={project.id} here={canOne} turnTo={(v) => { if (v === 'every') return one.choose(null); if (v === 'new') one.begin(); else one.choose(v); if (!canOne) open('strike') }} />
        </div>
        <div className="side-places scroll">
          <ul aria-label="This project">
            {place('strike', 'bolt', 'Overview')}
            {KINDS.map((x) => place('setup', x.icon, x.label, { tab: x.id, family: x.family, size: screen.setup.data ? countOf(x, screen.setup.data, screen.drafts) : undefined, live: x.id === 'session' ? running.filter((r) => r.project === project.id).length : 0 }))}
            {place('limits', 'limit', 'Limits', { size: (inOne ? Object.keys(one.picks).filter((r) => r.startsWith('limit:') && !isGuards(r)) : (set[project.id] ?? []).filter((r) => r.control === 'limit' && !isGuards(`limit:${r.key}`))).length || undefined })}
            {place('advice', 'advice', 'Advice')}
          </ul>
          <h2>Every project</h2>
          <ul>{place('grid', 'board', 'All projects', { size: projects.length })}{place('time', 'timeline', 'Timeline')}{place('guard', 'guard', 'Guard', { size: guard.data?.week ? `${Math.round(guard.data.week.percent)}%` : undefined })}{place('spending', 'spend', 'Spending')}</ul>
        </div>
        <div className="side-foot">
          <p className="side-say">
            {inOne ? (one.back ? 'Undo takes back your last choice' : 'Saved as you choose') : steps ? 'Undo takes back your last choice' : last ? `You are at version ${last.number}${next ? ` of ${versions[0]!.number}` : ''}` : versions.length ? 'Before Wavethunder' : `Read at ${clock(report.generated)}`}
            <Button variant="bare" icon="refresh" label={scanning ? 'Scanning' : 'Scan again'} disabled={scanning} onClick={() => { setVersion((v) => v + 1); again() }} />
          </p>
          {inOne ? (
            <div className="side-acts">
              <Peek icon="undo" label="Undo" disabled={!one.back} onClick={one.undo} what={() => one.back && <><p className="wt-menu-title">Undo your last choice</p><Diff label="What Undo changes" rows={stepRows(picks, draftsForOne(project.id, one.back), aloneGround, names)} most={10} /></>} />
              <Peek icon="redo" label="Redo" disabled={!one.ahead} onClick={one.redo} what={() => one.ahead && <><p className="wt-menu-title">Redo your choice</p><Diff label="What Redo changes" rows={stepRows(picks, draftsForOne(project.id, one.ahead), aloneGround, names)} most={10} /></>} />
              <Menu label="Reset" title="Back to the project" items={[{ label: 'Make this session like the project', note: Object.keys(one.picks).length ? `Forgets ${plural(Object.keys(one.picks).length, 'thing')} that ${Object.keys(one.picks).length === 1 ? 'differs' : 'differ'}. Its start command stops working.` : 'It is already.', disabled: !Object.keys(one.picks).length, onPick: one.forget }]} />
              <Editions features={report.features} />
            </div>
          ) : <div className="side-acts">
            <Peek icon="undo" label="Undo" disabled={(history.length < 2 && (!last || waiting)) || busy} onClick={undo}
              what={() => (history.length > 1 ? <><p className="wt-menu-title">Undo your last choice</p><Diff label="What Undo changes" rows={stepRows(drafts, history.at(-2)!, ground, names)} most={10} /></> : last && <><p className="wt-menu-title">Undo version {last.number}</p><VersionDiff turned v={last} /></>)} />
            <Peek icon="redo" label="Redo" disabled={(!future[0] && (!next || waiting)) || busy} onClick={redo}
              what={() => (future[0] ? <><p className="wt-menu-title">Redo your choice</p><Diff label="What Redo changes" rows={stepRows(drafts, future[0], ground, names)} most={10} /></> : next && <><p className="wt-menu-title">Redo version {next.number}</p><VersionDiff v={next} /></>)} />
            <Menu label="Reset" title="Back to defaults" items={[
              { label: `Reset ${names.get(project.id)} to global`, note: settings([project.id]) ? `Clears ${plural(settings([project.id]), 'setting')} made for this project. Waits for Apply.` : 'It does already.', disabled: !setIn([project.id]).length, onPick: () => setDrafts(reset(drafts, set, [project.id])) },
              { label: 'Reset every project to global', note: every.length ? `Clears ${plural(settings(every), 'setting')} in ${plural(every.length, 'project')}. Waits for Apply.` : 'They all do already.', disabled: !every.length, onPick: () => setDrafts(reset(drafts, set, every)) },
              { label: "Reset global to Claude Code's defaults", note: settings([GLOBAL]) ? `Clears ${plural(settings([GLOBAL]), 'setting')} for skills, memory, hooks and limits. Your plugins stay. Waits for Apply.` : 'Nothing is set for skills, memory, hooks or limits. Plugins are never reset.', disabled: !setIn([GLOBAL]).length, onPick: () => setDrafts(reset(drafts, set, [GLOBAL])) },
              { label: 'Go back to before Wavethunder', note: 'Undoes every version. You see first what that changes, and you can go forward again.', disabled: !last || busy, onPick: () => setAsk(0) },
            ]} />
            <Editions features={report.features} />
          </div>}
        </div>
      </nav>
      <div className="view">
        <div className="stage">
          {page === 'strike' && <Startup {...screen} />}
          {page === 'grid' && <Grid {...screen} visit={(p) => { select(p); open('strike') }} />}
          {page === 'setup' && <SetupPage key={kind} {...screen} kind={kindOf(kind)} part={part} setPart={choosePart} sheet={sheet} />}
          {page === 'limits' && <LimitsPage key={`${project.id}.${one.id ?? ''}`} {...screen} />}
          {page === 'advice' && <AdvicePage {...all} busy={busy} />}
          {page === 'guard' && <GuardPage key={`${project.id}.${one.id ?? ''}`} {...screen} guard={guard} aim={aim} aimed={aimed} />}
          {page === 'spending' && <SpendingPage {...all} toGuard={(x) => { open('guard'); setAim(x) }} />}
          {page === 'news' && <NewsPage {...all} fresh={fresh} list={arrived} busy={busy} again={fresh.retry} toTimeline={() => open('time')} />}
          {page === 'time' && <TimelinePage {...screen} busy={busy} way={way} goTo={setAsk} />}
          {target && page !== 'setup' && sheet(target, closeSheet)}
        </div>
        {ask !== null ? <Back to={versions.find((v) => v.id === ask) ?? null} versions={versions} busy={busy} cancel={() => setAsk(null)} go={() => goTo(ask)} /> : inOne ? <OneBar one={one} project={screen.project} running={running} sessions={setup.data?.sessions ?? []} waiting={Object.keys(drafts[project.id] ?? {}).length} /> : arrived.length > 0 && arrived.length !== later && page !== 'news' && !waiting && !notice && !failed ? <NewsBar list={arrived} show={() => open('news')} later={() => { remember('later', String(arrived.length)); setLater(arrived.length) }} /> : <Waiting drafts={drafts} projects={projects} names={names} running={running} stops={stopsNow(guard.data, running.length, drafts)} about={['grid', 'guard', 'spending'].includes(page) ? null : project.id} shared={{ id: project.id, with: setup.data?.shared_with ?? [] }} busy={busy} notice={failed ? { text: notice?.text ?? 'Your projects could not be read again', problems: [...(notice?.problems ?? []), `What you see may be old, because your projects could not be read again: ${failed} Press Scan again.`] } : notice} clearNotice={() => setNotice(null)} apply={apply}
          forget={(at, ref) => setDrafts(at === null ? {} : ref ? forgetOne(drafts, at, ref) : { ...drafts, [at]: {} })} />}
      </div>
    </GroundProvider>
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
  if (load.error && !load.busy) return <main className="message"><BigBolt calm /><h1>Your setup could not be read</h1><p>{load.error}</p><Button variant="primary" icon="refresh" onClick={again}>Try again</Button></main>
  return <main className="message" aria-busy="true"><BigBolt /><h1>Reading your sessions</h1><p>Measuring what each project loads. This takes a few seconds.</p></main>
}
