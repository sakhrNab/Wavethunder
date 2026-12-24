import { useEffect, useMemo, useState } from 'react'
import { useReport } from './api'
import { type Feature, type Off, type Project, type Report, k, labels, visible } from './model'
import { Startup } from './Startup'
import { Button, Icon, Picker, useDismiss } from './ui/controls'

/** Everything a screen gets. `setOff` is a preview: this version never writes a setting. */
export interface ScreenProps {
  project: Project
  projects: Project[]
  names: Map<string, string>
  off: Off
  setOff: (next: Off) => void
  select: (projectId: string) => void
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

function Frame({ report, again }: { report: Report; again: () => void }) {
  const projects = useMemo(() => visible(report), [report])
  const names = useMemo(() => labels(projects), [projects])
  const [id, setId] = useState(() => sessionStorage.getItem('wt-project') ?? '')
  const [history, setHistory] = useState<Off[]>([{}])
  const project = projects.find((p) => p.id === id) ?? projects[0]
  const off = history.at(-1)!
  const select = (next: string) => { sessionStorage.setItem('wt-project', next); setId(next) }

  if (!project) {
    return <main className="message"><h1>No projects yet</h1><p>Open a folder with Claude Code once, then scan again.</p><Button variant="primary" icon="refresh" onClick={again}>Scan again</Button></main>
  }
  return (
    <>
      <header className="bar">
        <span className="brand"><Icon name="bolt" size={20} />Wavethunder</span>
        <Picker label="Project" value={project.id} onChange={select} options={projects.map((p) => ({ value: p.id, label: names.get(p.id)!, note: p.path, value2: k(p.start_tokens) }))} />
        <span className="preview-note">Preview: switches show the saving and change nothing on your computer.</span>
        <Button icon="undo" disabled={history.length < 2} onClick={() => setHistory((h) => h.slice(0, -1))}>Undo</Button>
        <Button icon="refresh" label="Scan again" onClick={again} />
        <Editions features={report.features} />
      </header>
      <Startup project={project} projects={projects} names={names} off={off} setOff={(next) => setHistory((h) => [...h, next])} select={select} />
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
  if (load.state === 'ready') return <Frame report={load.report} again={again} />
  if (load.state === 'error') return <main className="message"><h1>Nothing to show</h1><p>{load.message}</p><Button variant="primary" icon="refresh" onClick={again}>Try again</Button></main>
  return <main className="message" aria-busy="true"><span className="scan-mark"><Icon name="bolt" size={56} /></span><h1>Reading your sessions</h1><p>Measuring what each project loads. This takes a few seconds.</p></main>
}
