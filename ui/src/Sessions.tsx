/** What each session started with, and what it loaded that the one before did not. A resumed session brings its
 *  whole conversation along, so it can be ten times larger: it is drawn cut off, with its number, and the others
 *  keep a scale on which they can be compared. */
import { useState } from 'react'
import { Against } from './Against'
import type { ScreenProps } from './App'
import { type Session, k, plural } from './model'
import { OwnSetups, hasOwn } from './One'
import { OpenNow } from './Open'
import { OUT, middle, scaleFor } from './story'
import { Button } from './ui/controls'
import { Reading } from './ui/reading'
import './setup.css'

const PLOT = 230
const day = (t: number) => new Date(t * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })
const when = (t: number) => new Date(t * 1000).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function Sessions(props: ScreenProps) {
  const { data } = props.setup
  const [at, setAt] = useState('')
  if (!data) return <main className="sessions"><header><h1>Sessions</h1><Reading what="Reading what each session started with." load={props.setup} /></header></main>
  const known = data.sessions.filter((s): s is Session & { start_tokens: number } => s.start_tokens !== null)
  if (known.length === 0) return <main className="sessions"><header><h1>No session to measure yet</h1><p className="lead">Once Claude has answered in a session here, its start size appears.</p></header></main>
  const usual = middle(known.map((s) => s.start_tokens))
  const far = (s: { start_tokens: number }) => s.start_tokens > usual * OUT
  const steps = scaleFor(Math.max(...known.filter((s) => !far(s)).map((s) => s.start_tokens)))
  const top = steps[0]!
  const chosen = known.find((s) => s.id === at) ?? known[0]!
  const missing = data.sessions.length - known.length
  const old = [...known].reverse()
  const every = Math.ceil(old.length / 6)
  const above = known[0]!.start_tokens - usual
  const pick = (id: string) => { setAt(id); document.getElementById(`session-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }
  return (
    <main className="sessions scroll">
      <header>
        <h1>{far(known[0]!) ? `A session here usually starts at ${k(usual)}` : Math.abs(above) < 1000 ? `The last start was ${k(known[0]!.start_tokens)}${k(known[0]!.start_tokens) === k(usual) ? ', the usual size' : `, close to the usual ${k(usual)}`}` : `The last start was ${k(known[0]!.start_tokens)}, ${k(Math.abs(above))} ${above > 0 ? 'above' : 'below'} the usual`}</h1>
        <p className="lead">Measured from Claude's first answer in each of the last {plural(known.length, 'session')}.{known.some(far) && ' A cut bar is a resumed session: it brings its old conversation along.'}{missing > 0 && ` ${plural(missing, 'session')} never got an answer and ${missing === 1 ? 'is' : 'are'} left out.`}</p>
      </header>
      <OwnSetups one={props.own.state} running={props.running} go={props.own.go} />
      <OpenNow {...props} />
      <figure className="starts" style={{ height: PLOT + 60 }}>
        <div className="starts-scale" aria-hidden="true">{steps.map((v) => <span key={v} style={{ top: PLOT - (v / top) * PLOT }}>{k(v)}</span>)}</div>
        <div className="starts-plot" style={{ height: PLOT }}>
          {steps.map((v) => <i key={v} className="grid-line" style={{ top: PLOT - (v / top) * PLOT }} />)}
          <div className="bars" role="group" aria-label="Start size of each session, oldest to newest">
            {old.map((s, i) => (
              <button key={s.id} type="button" style={{ '--tall': `${far(s) ? PLOT + 14 : Math.max(3, (s.start_tokens / top) * PLOT)}px` } as React.CSSProperties} aria-pressed={s === chosen} aria-label={`${when(s.file_modified)}: ${k(s.start_tokens)}`} onClick={() => pick(s.id)}>
                <i className={far(s) ? 'cut-bar' : ''} />
                <b className={far(s) ? 'always' : ''}>{k(s.start_tokens)}</b>
                {i % every === 0 && (i === 0 || day(s.file_modified) !== day(old[i - every]!.file_modified)) && <span>{day(s.file_modified)}</span>}
              </button>
            ))}
          </div>
          <i className="usual" style={{ top: PLOT - (usual / top) * PLOT }}><span>usual</span></i>
        </div>
      </figure>
      <div className="session-table">
        <div className="session-row heads"><span>Last answer</span><span>Start</span><span>Against the usual</span><span>Claude Code</span><span>Log</span></div>
        <ul>
          {known.map((s) => {
            const d = s.start_tokens - usual
            const open = s === chosen
            return (
              <li key={s.id} id={`session-${s.id}`} className={open ? 'picked' : ''}>
                <button type="button" className="session-row" aria-expanded={open} onClick={() => setAt(s.id)}>
                  <b>{when(s.file_modified)}{hasOwn(props.own.state, s.id) && <i className="own-tag">Own setup</i>}</b>
                  <b>{k(s.start_tokens)}</b>
                  <span>{far(s) ? 'Resumed, most likely' : Math.abs(d) < 500 ? 'Same' : `${k(Math.abs(d))} ${d < 0 ? 'less' : 'more'}`}</span>
                  <span>{s.claude_version ?? 'Unknown'}</span>
                  <span>{(s.file_bytes / 1e6).toFixed(1)} MB</span>
                </button>
                {open && <div className="session-more"><Button icon="limit" onClick={() => props.own.go(s.id)}>{hasOwn(props.own.state, s.id) ? 'Open its own setup' : 'Give this session its own setup'}</Button><Against s={s} props={props} /></div>}
              </li>
            )
          })}
        </ul>
      </div>
    </main>
  )
}
