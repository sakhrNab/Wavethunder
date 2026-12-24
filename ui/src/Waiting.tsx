/** The bar that holds choices until a person applies them. Nothing is written before that. */
import { useState } from 'react'
import { draftRows } from './Changes'
import { type Drafts, GLOBAL, type Project, type SetMap, k, parseRef, plural, totals } from './model'
import { Button, Icon, useDismiss } from './ui/controls'
import { Diff } from './ui/diff'
import './waiting.css'

export interface Notice { text: string; problems: string[] }
interface Props {
  drafts: Drafts
  projects: Project[]
  names: Map<string, string>
  set: SetMap
  /** Folders of the same repository as this project. They share its setup. */
  shared: { id: string; with: string[] }
  busy: boolean
  notice: Notice | null
  clearNotice: () => void
  /** All choices, those of one place, or a single one. */
  forget: (setup: string | null, ref?: string) => void
  apply: (setups: string[]) => void
}

export function Waiting({ drafts, projects, names, set, shared, busy, notice, clearNotice, forget, apply }: Props) {
  const [open, setOpen] = useState(false)
  const [close] = useState(() => () => setOpen(false))
  const root = useDismiss(open, close)
  const setups = Object.entries(drafts).filter(([, d]) => Object.keys(d).length > 0)
  const count = setups.reduce((n, [, d]) => n + Object.keys(d).length, 0)
  const nameOf = (id: string) => (id === GLOBAL ? 'Global setup' : names.get(id) ?? 'A project that is gone')

  if (count === 0) {
    if (open) setOpen(false)
    return notice && (
      <div className={`waiting${notice.problems.length ? ' bad' : ' good'}`} role="status">
        <p><b>{notice.text}</b><span>{notice.problems.length ? notice.problems.join(' ') : 'New sessions start this way. A session that is already open keeps what it has loaded.'}</span></p>
        <Button icon="close" label="Close this message" onClick={clearNotice} />
      </div>
    )
  }
  /** What the choices do to the next start, over every project they reach. */
  const moved = projects.map((p) => totals(p, drafts).after - totals(p, {}).after).filter((n) => n !== 0)
  const sum = moved.reduce((n, x) => n + x, 0)
  const effect = sum === 0 ? '' : `${k(Math.abs(sum))} tokens ${sum < 0 ? 'less' : 'more'}${moved.length > 1 ? ` over the starts of ${moved.length} projects` : ' at each start'}. `
  const along = (id: string) => (id === shared.id && shared.with.length > 0 ? `Also changes ${plural(shared.with.length, 'other folder')} of the same repository: ${shared.with.slice(0, 3).join(', ')}${shared.with.length > 3 ? ` and ${shared.with.length - 3} more` : ''}.` : 'Changes this project only.')
  return (
    <div className="waiting" ref={root}>
      {open && (
        <div className="review" role="dialog" aria-label="Choices waiting">
          {setups.map(([id, d]) => (
            <section key={id}>
              <header>
                <h2>{nameOf(id)}</h2>
                <Button disabled={busy} onClick={() => forget(id)}>Forget</Button>
                <Button variant="primary" disabled={busy} onClick={() => apply([id])}>Apply {plural(Object.keys(d).length, 'choice')}</Button>
              </header>
              <p>{id === GLOBAL ? 'Reaches every project that has no setting of its own.' : along(id)}</p>
              <Diff rows={draftRows(id, d, set, parseRef, (ref) => forget(id, ref))} most={24} label={`Choices waiting in ${nameOf(id)}`} />
            </section>
          ))}
          {setups.some(([, d]) => d['hooks:all'] === 'off') && <p className="warn"><Icon name="bolt" size={14} />Switching hooks off also stops hooks that protect you, and your status line.</p>}
        </div>
      )}
      <p>
        <b>{plural(count, 'choice')} waiting in {setups.length === 1 ? nameOf(setups[0]![0]) : plural(setups.length, 'setup')}</b>
        <span className={notice?.problems.length ? 'trouble' : ''}>{notice?.problems.length ? notice.problems.join(' ') : `${effect}Claude Code runs as before until you apply.`}</span>
      </p>
      <Button disabled={busy} onClick={() => forget(null)}>Forget</Button>
      <Button expanded={open} onClick={() => setOpen(!open)}>Review</Button>
      {setups.length === 1
        ? <Button variant="primary" disabled={busy} onClick={() => apply([setups[0]![0]])}>{busy ? 'Applying' : 'Apply'}</Button>
        : <Button variant="primary" disabled={busy} onClick={() => apply(setups.map(([id]) => id))}>{busy ? 'Applying' : `Apply all ${setups.length}`}</Button>}
    </div>
  )
}
