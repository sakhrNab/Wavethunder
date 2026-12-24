/** The one way a change is shown: red was there, green is there now. The sign says it too, for eyes that do
 *  not tell the two colours apart. */
import { type ReactNode, useMemo, useState } from 'react'
import { type DiffLine, lines, plural } from '../model'
import { Button } from './controls'
import './diff.css'

/** `size` stands right behind the sign, so a name is never far from its number. `side` is the way back. */
export interface DiffRow { kind: DiffLine['kind']; text: ReactNode; n?: number | undefined; size?: ReactNode; side?: ReactNode }
const SIGN = { gone: '−', new: '+', same: '', cut: '' }
const SAID = { gone: 'Before', new: 'Now', same: undefined, cut: undefined }

/** Folded, both colours stay in sight: half of the lines each, and what one side does not need goes to the other. */
export function few(rows: readonly DiffRow[], most: number): readonly DiffRow[] {
  if (rows.length <= most) return rows
  const [gone, came] = [rows.filter((r) => r.kind === 'gone'), rows.filter((r) => r.kind !== 'gone')]
  const reds = Math.min(gone.length, Math.max(Math.floor(most / 2), most - came.length))
  return [...gone.slice(0, reds), ...came.slice(0, most - reds)]
}

/** `code` keeps the spaces of a file and numbers its lines. `calm` are lines that say nothing changed by hand:
 *  they stay folded and grey. */
export function Diff({ rows, label, code, most = 40, both, calm }: { rows: readonly DiffRow[]; label: string; code?: boolean; most?: number; /** Red and green are two lists here, not pairs. */ both?: boolean; calm?: { label: string; rows: readonly DiffRow[] } | undefined }) {
  const [all, setAll] = useState(false)
  const [rest, setRest] = useState(false)
  const shown = all ? rows : both ? few(rows, most) : rows.slice(0, most)
  const sizes = [...rows, ...(calm?.rows ?? [])].some((r) => r.size)
  const line = (r: DiffRow, i: number) => (
    <li key={i} className={r.kind}>
      {code && <span className="wt-diff-n">{r.n}</span>}
      <span className="wt-diff-sign" role={SAID[r.kind] && 'img'} aria-label={SAID[r.kind]}>{SIGN[r.kind]}</span>
      {sizes && <span className="wt-diff-size">{r.size}</span>}
      <span className="wt-diff-text">{r.text}</span>
      {r.side && <span className="wt-diff-side">{r.side}</span>}
    </li>
  )
  return (
    <div className={`wt-diff${code ? ' code' : ''}`}>
      {rows.length > 0 && <ul aria-label={label}>{shown.map(line)}</ul>}
      {shown.length < rows.length && <Button variant="bare" icon="chevron" onClick={() => setAll(true)}>{rows.length - shown.length} more</Button>}
      {calm && calm.rows.length > 0 && <Button variant="bare" icon="chevron" expanded={rest} onClick={() => setRest(!rest)}>{calm.label}</Button>}
      {calm && rest && <ul aria-label={calm.label}>{calm.rows.map(line)}</ul>}
    </div>
  )
}

const marked = ({ text, mark }: DiffLine) => (mark ? <>{text.slice(0, mark[0])}<mark>{text.slice(mark[0], mark[1])}</mark>{text.slice(mark[1])}</> : text)
const LONG = 240
/** A line of a text file can be a whole page. Folded, it starts shortly before the words that differ. */
function Long({ l }: { l: DiffLine }) {
  const [all, setAll] = useState(false)
  if (l.text.length <= LONG + 60) return marked(l) || ' '
  if (all) return <>{marked(l)} <Button variant="bare" onClick={() => setAll(false)}>Less</Button></>
  const from = l.mark ? Math.max(0, l.mark[0] - 60) : 0
  const { mark, ...rest } = l
  const part: DiffLine = { ...rest, text: l.text.slice(from, from + LONG), ...(mark ? { mark: [mark[0] - from, Math.min(LONG, mark[1] - from)] as [number, number] } : {}) }
  return <>{from > 0 && '… '}{marked(part)}{from + LONG < l.text.length && ' …'} <Button variant="bare" onClick={() => setAll(true)}>Whole line</Button></>
}
export function TextDiff({ before, after, label }: { before: string; after: string; label: string }) {
  const rows = useMemo(() => lines(before, after).map((l): DiffRow => ({ kind: l.kind, n: l.n, text: <Long l={l} /> })), [before, after])
  return <Diff code label={label} rows={rows} most={400} />
}

/** How many lines went and came, for a label. */
export function countLines(before: string, after: string): string {
  const all = lines(before, after)
  const n = (kind: DiffLine['kind']) => all.filter((l) => l.kind === kind).length
  return `${plural(n('new'), 'line')} new, ${n('gone')} gone`
}

/** The same in one line, for a list. */
export const Swap = ({ was, now }: { was: string; now: string }) => <span className="wt-swap"><del>{was}</del><ins>{now}</ins></span>
