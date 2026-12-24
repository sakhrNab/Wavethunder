/** Pieces every Startup look shares: the preview logic, the scope bar and the source list. */
import { useState } from 'react'
import type { ScreenProps } from '../App'
import { type Choice, type Off, type Project, SCOPE_LABEL, type Scope, type Source, choiceOf, choose, flip, hookLevels, idle, isOff, k, locked, othersWith, plural, sum, totals, useText } from '../model'
import { Button, Icon, Locked, Segmented, Switch } from './controls'
import './parts.css'

export function useLever({ project, projects, off, setOff }: ScreenProps) {
  const [ghost, setGhost] = useState<Off | null>(null)
  const unused = idle(project).filter((s) => !isOff(off, project.id, s.id))
  return {
    now: totals(project, off),
    /** The total if the switch under the pointer were flipped. */
    next: ghost && totals(project, ghost),
    unused,
    unusedTokens: sum(unused),
    ghost,
    preview: setGhost,
    apply: (n: Off) => { setGhost(null); setOff(n) },
    on: (id: string) => !isOff(off, project.id, id),
    flipped: (ids: readonly string[], on: boolean) => flip(off, project.id, ids, on),
    others: (id: string) => othersWith(projects, project.id, id).length,
    choice: (id: string) => choiceOf(off, projects, project.id, id),
    chosen: (ids: readonly string[], c: Choice) => choose(off, projects, project.id, ids, c),
  }
}
export type Lever = ReturnType<typeof useLever>

/** Rough tokens that repeating hooks added over the sampled session. */
export function hookCost(p: Project) {
  const of = (when: string) => Math.round(p.timeline.filter((x) => x.when === when).reduce((n, x) => n + x.chars, 0) / 4)
  return { total: of('message') + of('tool'), peak: Math.max(0, ...hookLevels(p)), messages: p.timeline_messages }
}
export const hookText = (p: Project) => {
  const c = hookCost(p)
  if (c.total === 0) return 'Nothing, in the session measured'
  const n = p.compactions.length
  return `About ${k(c.total)} more over ${plural(c.messages, 'message and reply', 'messages and replies')}${n ? `, compacted ${plural(n, 'time')}` : ''}`
}

export const unusedText = (l: Lever, p: Project) =>
  l.unused.length
    ? `About ${k(l.unusedTokens)} of it comes from ${plural(l.unused.length, 'connector or MCP server', 'connectors and MCP servers')} with no use found in ${plural(p.use_sessions, 'session')} here.`
    : 'Every connector and MCP server still switched on was used here.'

/** Always one line high, so previewing never moves the page. */
export const PreviewLine = ({ lever }: { lever: Lever }) => {
  const { now, next } = lever
  const d = next ? next.after - now.after : 0
  return (
    <p className="wt-preview" aria-live="polite">
      {next && d !== 0
        ? <>Would start with <b>{k(next.after)}</b>, {k(Math.abs(d))} {d < 0 ? 'less' : 'more'}</>
        : now.saved > 0 ? <>Now <b>{k(now.saved)}</b> less than the measured {k(now.now)}</> : 'Point at a switch to see the new total.'}
    </p>
  )
}

const SCOPES: Scope[] = ['global', 'project', 'fixed', 'rest']

/** Fewer sessions than this is too little evidence to push a switch. */
const ENOUGH = 10
export function UnusedAction({ lever, project, verb = 'Switch' }: { lever: Lever; project: Project; verb?: string }) {
  const ids = lever.unused.map((s) => s.id)
  if (ids.length === 0) return null
  const sure = project.use_sessions >= ENOUGH
  return (
    <span className="wt-act" onPointerEnter={() => lever.preview(lever.flipped(ids, false))} onPointerLeave={() => lever.preview(null)}>
      <Button variant={sure ? 'primary' : 'quiet'} onClick={() => lever.apply(lever.flipped(ids, false))}>{verb} {ids.length === 1 ? 'it' : `these ${ids.length}`} off here, save {k(lever.unusedTokens)}</Button>
      {!sure && <small>Only {plural(project.use_sessions, 'session')} to go on. Check the list first.</small>}
    </span>
  )
}
export function ScopeBar({ lever }: { lever: Lever }) {
  const t = lever.next ?? lever.now
  return (
    <div className="wt-scope">
      <div className="wt-scope-bar" aria-hidden="true">
        {SCOPES.map((s) => <i key={s} className={s} style={{ width: `${(t.byScope[s] / t.now) * 100}%` }} />)}
      </div>
      <dl>
        {SCOPES.map((s) => <div key={s}><dt><i className={s} />{SCOPE_LABEL[s]}</dt><dd>{k(t.byScope[s])}</dd></div>)}
      </dl>
    </div>
  )
}

const unusedTool = (s: Source) => s.family === 'tools' && s.used === 0
const CHOICES = [{ value: 'everywhere', label: 'On everywhere' }, { value: 'only', label: 'Only here' }, { value: 'off', label: 'Off here' }] as const

function Row({ s, max, project, lever }: { s: Source; max: number; project: Project; lever: Lever }) {
  const [open, setOpen] = useState(false)
  const on = locked(s) || lever.on(s.id)
  const each = s.when === 'startup' ? '' : s.when === 'message' ? ' each message' : ' each tool call'
  return (
    <li className={`wt-source ${s.family}${on ? '' : ' off'}${unusedTool(s) ? ' idle' : ''}`}>
      <button type="button" className="wt-source-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="wt-source-name">{s.name}<Icon name="chevron" size={14} /></span>
        <span className="wt-source-size">{k(s.tokens)}{each}</span>
        <span className="wt-source-bar"><i style={{ width: `${Math.max(1, (s.tokens / max) * 100)}%` }} /></span>
        <span className="wt-source-use">{useText(s, project)}</span>
      </button>
      {locked(s)
        ? <Locked />
        : <Switch on={on} label={`${s.name} in this project`} onChange={(v) => lever.apply(lever.flipped([s.id], v))} onPreview={(show) => lever.preview(show ? lever.flipped([s.id], !on) : null)} />}
      {open && (
        <div className="wt-source-more">
          {s.scope === 'global' && lever.others(s.id) === 0 && <p>No other project loads this.</p>}
          {s.scope === 'global' && lever.others(s.id) > 0 && <Segmented label={`Where ${s.name} loads`} value={lever.choice(s.id)} options={CHOICES} onChange={(c) => lever.apply(lever.chosen([s.id], c))} />}
          {s.family === 'hooks' && <p>Some hooks protect you, for example by blocking dangerous commands. Check what this one does before you switch it off.</p>}
          {s.family === 'tools' && <p>{s.items[0]?.count ? `Lists ${plural(s.items[0].count, 'tool')}. ` : ''}When it is off, those tools are not available here.</p>}
          {s.family === 'rules' && <p>{s.items[0]?.kind === 'memory' ? 'What Claude remembers about this project.' : 'Claude follows these instructions from the first message.'}</p>}
          {s.scope === 'fixed' && <p>Part of Claude Code. It cannot be switched off.</p>}
          {s.scope === 'rest' && <p>The measured start minus everything listed. It includes Claude Code's own tool definitions and your first message.</p>}
          {s.items.length > 1 && <ul>{[...s.items].sort((a, b) => b.tokens - a.tokens).map((i) => <li key={i.id}><span>{i.name}</span><span>{k(i.tokens)}</span></li>)}</ul>}
        </div>
      )}
    </li>
  )
}

/** Items with no use found come first. `scale` lets a list share its bars with the picture beside it. */
export function SourceList({ sources, project, lever, scale }: { sources: readonly Source[]; project: Project; lever: Lever; scale?: number }) {
  const max = scale ?? Math.max(1, ...sources.map((s) => s.tokens))
  const sorted = [...sources].sort((a, b) => Number(unusedTool(b)) - Number(unusedTool(a)) || b.tokens - a.tokens)
  return <ul className="wt-sources">{sorted.map((s) => <Row key={s.id} s={s} max={max} project={project} lever={lever} />)}</ul>
}
