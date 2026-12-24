/** Red and green: what one session loaded that the session before it did not, and the other way round. */
import { useMemo } from 'react'
import type { ScreenProps } from './App'
import { ThingDiff, TurnAll, known, parted } from './Changes'
import { useTimeline } from './api'
import { type Session, plural } from './model'

const when = (t: number) => new Date(t * 1000).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function Against({ s, props, most = 14 }: { s: Session; props: ScreenProps; most?: number }) {
  const { project, projects, version, open } = props
  const { data, error } = useTimeline(version)
  const info = useMemo(() => known(projects), [projects])
  if (!data) return <p className="soft" aria-busy={!error}>{error || 'Reading what it loaded.'}</p>
  const list = data.projects.find((l) => l.id === project.id)?.sessions ?? []
  const i = list.findIndex((x) => x[0] === (s.started_at ?? s.file_modified))
  const [now, before] = [list[i], list[i - 1]]
  if (!now) return <p className="soft">What this session loaded is not in its log.</p>
  if (!before) return <p className="soft">The first session known here, so there is none to compare it with.</p>
  const [a, b] = [new Set(before[2]), new Set(now[2])]
  const [gone, came] = [before[2].filter((t) => !b.has(t)), now[2].filter((t) => !a.has(t))]
  const title = `Against the session before, ${when(before[0])}`
  if (gone.length + came.length === 0) return <><h3>{title}</h3><p className="soft">It loaded the same {plural(b.size, 'thing')}. A different size comes from what the log does not name, such as your first message.</p></>
  const ids = [project.id]
  const newest = new Set(list.at(-1)![2])
  const later = (t: number) => newest.has(t)
  const really = parted(gone, data.things, later, { ...props, ids, info }).gone
  return (
    <>
      <h3>{title}<span>{came.length} new, {really.length} gone, {b.size - came.length} the same</span><TurnAll came={came.map((t) => data.things[t]!)} gone={really.map((t) => data.things[t]!)} ids={ids} info={info} {...props} /></h3>
      <ThingDiff {...props} ids={ids} info={info} gone={gone} came={came} things={data.things} later={later} most={most} label={title} open={(t) => open(info.target(t))} />
    </>
  )
}
