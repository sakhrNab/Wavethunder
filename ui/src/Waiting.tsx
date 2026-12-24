/** The bar that holds choices until a person applies them. Nothing is written before that. */
import { useState } from 'react'
import { type Drafts, GLOBAL, STATE_LABEL, type State, type Switch, plural, refName } from './model'
import { Button, Icon, useDismiss } from './ui/controls'
import './waiting.css'

export interface Notice { text: string; problems: string[] }
interface Props {
  drafts: Drafts
  names: Map<string, string>
  busy: boolean
  notice: Notice | null
  clearNotice: () => void
  forget: (setup: string | null) => void
  apply: (setups: string[]) => void
}

const SHOWN = 8
const parse = (id: string): Pick<Switch, 'control' | 'key'> => {
  const at = id.indexOf(':')
  return { control: id.slice(0, at) as Switch['control'], key: id.slice(at + 1) }
}

export function Waiting({ drafts, names, busy, notice, clearNotice, forget, apply }: Props) {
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
  return (
    <div className="waiting" ref={root}>
      {open && (
        <div className="review" role="dialog" aria-label="Choices waiting">
          {setups.map(([id, d]) => {
            const list = Object.entries(d)
            return (
              <section key={id}>
                <header>
                  <h2>{nameOf(id)}</h2>
                  <Button disabled={busy} onClick={() => forget(id)}>Forget</Button>
                  <Button variant="primary" disabled={busy} onClick={() => apply([id])}>Apply {plural(list.length, 'choice')}</Button>
                </header>
                <p>{id === GLOBAL ? 'Reaches every project that has no setting of its own.' : 'Changes this project only.'}</p>
                <ul>
                  {list.slice(0, SHOWN).map(([ref, state]) => <li key={ref}><span>{refName(parse(ref))}</span><b className={state}>{STATE_LABEL[state as State]}</b></li>)}
                  {list.length > SHOWN && <li><span>and {list.length - SHOWN} more</span></li>}
                </ul>
              </section>
            )
          })}
          {setups.some(([, d]) => d['hooks:all'] === 'off') && <p className="warn"><Icon name="bolt" size={14} />Switching hooks off also stops hooks that protect you, and your status line.</p>}
        </div>
      )}
      <p>
        <b>{plural(count, 'choice')} waiting in {setups.length === 1 ? nameOf(setups[0]![0]) : plural(setups.length, 'setup')}</b>
        <span className={notice?.problems.length ? 'trouble' : ''}>{notice?.problems.length ? notice.problems.join(' ') : 'Saved here. Claude Code still runs as before until you apply.'}</span>
      </p>
      <Button expanded={open} onClick={() => setOpen(!open)}>Review</Button>
      {setups.length === 1
        ? <Button variant="primary" disabled={busy} onClick={() => apply([setups[0]![0]])}>{busy ? 'Applying' : 'Apply'}</Button>
        : <Button variant="primary" disabled={busy} onClick={() => apply(setups.map(([id]) => id))}>{busy ? 'Applying' : `Apply all ${setups.length}`}</Button>}
    </div>
  )
}
