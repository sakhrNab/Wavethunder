/** A page before its data is there: what is being read, or what went wrong and a way to try again. */
import type { Load } from '../api'
import { Button } from './controls'

export function Reading({ what, load }: { what: string; load: Load<unknown> }) {
  const failed = !load.busy && load.error
  return (
    <div className="reading" aria-busy={!failed} role={failed ? 'alert' : 'status'}>
      <p className="lead">{failed || what}</p>
      {failed && <Button icon="refresh" onClick={load.retry}>Try again</Button>}
    </div>
  )
}
