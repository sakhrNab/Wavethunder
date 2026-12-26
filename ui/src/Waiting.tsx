/** The bar that holds choices until a person applies them. Nothing is written before that. */
import { useState } from 'react'
import type { Running } from './api'
import { draftRows, useGround } from './Changes'
import { type Drafts, GLOBAL, type Project, k, plural, totals } from './model'
import { ReachOpen, touched } from './Open'
import { Button, Icon, useDismiss } from './ui/controls'
import { Diff } from './ui/diff'
import './waiting.css'

/** `setups`: the places that were changed, where that is known. */
export interface Notice { text: string; problems: string[]; setups?: string[] }
interface Props {
  drafts: Drafts
  projects: Project[]
  names: Map<string, string>
  /** The project on the page, or null where the page shows all of them. */
  about: string | null
  /** Folders of the same repository as this project. They share its setup. */
  shared: { id: string; with: string[] }
  running: readonly Running[]
  /** What the guard would stop right after Apply. */
  stops: string
  busy: boolean
  notice: Notice | null
  clearNotice: () => void
  /** All choices, those of one place, or a single one. */
  forget: (setup: string | null, ref?: string) => void
  apply: (setups: string[]) => void
}

export function Waiting({ drafts, projects, names, about, running, stops, shared, busy, notice, clearNotice, forget, apply }: Props) {
  const [open, setOpen] = useState(false)
  const [close] = useState(() => () => setOpen(false))
  const root = useDismiss(open, close)
  const ground = useGround()
  const setups = Object.entries(drafts).filter(([, d]) => Object.keys(d).length > 0)
  const count = setups.reduce((n, [, d]) => n + Object.keys(d).length, 0)
  const nameOf = (id: string) => (id === GLOBAL ? 'Global setup' : names.get(id) ?? 'A project that is gone')

  const there = notice?.setups ? touched(running, notice.setups).length : null
  const stays = there === 0 ? '' : ` What ${there === null ? 'an open session' : there === 1 ? 'the open session there' : `the ${there} open sessions there`} already loaded stays until /clear or /compact. The page Sessions shows what changed for it.`

  if (count === 0) {
    if (open) setOpen(false)
    return notice && (
      <div className={`waiting${notice.problems.length ? ' bad' : ' good'}`} role="status">
        <p><b>{notice.text}</b><span>{notice.problems.length ? notice.problems.join(' ') : `New sessions start this way.${stays}`}</span></p>
        <Button icon="close" label="Close this message" onClick={clearNotice} />
      </div>
    )
  }
  /** What the choices do to the next start, over every project they reach. */
  const moved = projects.map((p) => totals(p, drafts).after - totals(p, {}).after).filter((n) => n !== 0)
  const sum = moved.reduce((n, x) => n + x, 0)
  const effect = sum === 0 ? '' : `${k(Math.abs(sum))} tokens ${sum < 0 ? 'less' : 'more'}${moved.length > 1 ? ` over the starts of ${moved.length} projects` : ' at each start'}. `
  const along = (id: string) => (id === shared.id && shared.with.length > 0 ? `Also changes ${plural(shared.with.length, 'other folder')} of the same repository: ${shared.with.slice(0, 3).join(', ')}${shared.with.length > 3 ? ` and ${shared.with.length - 3} more` : ''}.` : 'Changes this project only.')
  const where = setups.length === 1 ? nameOf(setups[0]![0]) : plural(setups.length, 'place')
  // Choices for another project must not shout on this one's pages.
  const aside = about !== null && !notice?.problems.length && setups.every(([id]) => id !== GLOBAL && id !== about)
  return (
    <div className={`waiting${aside ? ' aside' : ''}`} ref={root}>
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
              <ReachOpen running={running} setup={id} refs={Object.keys(d)} />
              <Diff rows={draftRows(id, d, ground, (ref) => forget(id, ref))} most={24} label={`Choices waiting in ${nameOf(id)}`} />
            </section>
          ))}
          {setups.some(([, d]) => d['hooks:all'] === 'off') && <p className="warn"><Icon name="bolt" size={14} />Switching hooks off also stops hooks that protect you, and your status line.</p>}
        </div>
      )}
      <p>
        <b>{plural(count, 'choice')} waiting in {where}</b>
        {!aside && <span className={notice?.problems.length ? 'trouble' : ''}>{notice?.problems.length ? notice.problems.join(' ') : `${stops}${effect}Claude Code runs as before until you apply.${touched(running, setups.map(([id]) => id)).length ? ` ${plural(touched(running, setups.map(([id]) => id)).length, 'open session')} there, see Review.` : ''}`}</span>}
      </p>
      {!aside && <Button disabled={busy} onClick={() => forget(null)}>Forget</Button>}
      <Button variant={aside ? 'bare' : 'quiet'} expanded={open} onClick={() => setOpen(!open)}>Review</Button>
      {aside ? null : setups.length === 1
        ? <Button variant="primary" disabled={busy} onClick={() => apply([setups[0]![0]])}>{busy ? 'Applying' : 'Apply'}</Button>
        : <Button variant="primary" disabled={busy} onClick={() => apply(setups.map(([id]) => id))}>{busy ? 'Applying' : `Apply ${plural(count, 'choice')}`}</Button>}
    </div>
  )
}
