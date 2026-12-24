/** Asked before a step that writes at once: everything it will change, in red and green. */
import { VersionDiff, netRows, useGround } from './Changes'
import { type Version, net, plural } from './model'
import { Button } from './ui/controls'
import { Diff } from './ui/diff'
import './waiting.css'

/** `to` is null for the time before Wavethunder. */
export function Back({ to, versions, busy, cancel, go }: { to: Version | null; versions: readonly Version[]; busy: boolean; cancel: () => void; go: () => void }) {
  const over = versions.filter((v) => !v.undone && v.number > (to?.number ?? 0))
  const all = net(over)
  const rows = netRows(all, useGround())
  return (
    <div className="waiting" role="alertdialog" aria-label="Before you go back">
      <div className="review">
        <section>
          <header><h2>What this changes</h2></header>
          <p>{plural(all.length, 'thing')} from {plural(over.length, 'version')}. Red is what you have now and lose, green is what comes back.</p>
          {rows.length > 0 && <Diff rows={rows} most={24} label="What this changes" />}
        </section>
        {to?.undone && <section><header><h2>Back from version {to.number}</h2></header><p>And everything else that was in use then.</p><VersionDiff v={to} /></section>}
      </div>
      <p><b>{to ? `Make everything as it was at version ${to.number}?` : 'Go back to before Wavethunder?'}</b><span>This writes at once. Nothing is lost, you can go forward again.</span></p>
      <Button disabled={busy} onClick={cancel}>Cancel</Button>
      <Button variant="primary" icon="undo" disabled={busy} onClick={go}>Go back</Button>
    </div>
  )
}
