/** The one way a change is shown: red was there, green is there now. The sign says it too, for eyes that do
 *  not tell the two colours apart. */
import { type ReactNode, useMemo, useState } from 'react'
import { type DiffLine, lines, plural } from '../model'
import { Button } from './controls'
import './diff.css'

export interface DiffRow { kind: DiffLine['kind']; text: ReactNode; n?: number | undefined; side?: ReactNode }
const SIGN = { gone: '−', new: '+', same: '', cut: '' }
const SAID = { gone: 'Before', new: 'Now', same: undefined, cut: undefined }

/** `code` keeps the spaces of a file and numbers its lines. */
export function Diff({ rows, label, code, most = 40 }: { rows: readonly DiffRow[]; label: string; code?: boolean; most?: number }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, most)
  return (
    <div className={`wt-diff${code ? ' code' : ''}`}>
      <ul aria-label={label}>
        {shown.map((r, i) => (
          <li key={i} className={r.kind}>
            {code && <span className="wt-diff-n">{r.n}</span>}
            <span className="wt-diff-sign" role={SAID[r.kind] && 'img'} aria-label={SAID[r.kind]}>{SIGN[r.kind]}</span>
            <span className="wt-diff-text">{r.text}</span>
            {r.side && <span className="wt-diff-side">{r.side}</span>}
          </li>
        ))}
      </ul>
      {shown.length < rows.length && <Button variant="bare" icon="chevron" onClick={() => setAll(true)}>{rows.length - shown.length} more</Button>}
    </div>
  )
}

const marked = ({ text, mark }: DiffLine) => (mark ? <>{text.slice(0, mark[0])}<mark>{text.slice(mark[0], mark[1])}</mark>{text.slice(mark[1])}</> : text)
export function TextDiff({ before, after, label }: { before: string; after: string; label: string }) {
  const rows = useMemo(() => lines(before, after).map((l): DiffRow => ({ kind: l.kind, n: l.n, text: marked(l) || ' ' })), [before, after])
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
