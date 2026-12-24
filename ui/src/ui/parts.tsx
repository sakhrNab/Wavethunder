/** Pieces every Startup look shares: the preview logic, the scope bar and the source list. */
import { useState } from 'react'
import type { ScreenProps } from '../App'
import { type Drafts, type Item, type Kinds, type Project, SCOPE_LABEL, type Scope, type Source, flip, flipOne, hookLevels, idle, isOn, k, live, loads, locked, noSwitch, plural, startupSources, stateOf, sum, targetOf, totals, useText } from '../model'
import { Button, Icon, Locked, Mini, Switch } from './controls'
import './parts.css'

export function useLever({ project, drafts, setDrafts, deeper, open }: ScreenProps) {
  const [ghost, setGhost] = useState<Drafts | null>(null)
  const unused = idle(project).filter((s) => isOn(s, project, drafts))
  return {
    now: totals(project, drafts),
    /** Without the choices still waiting. */
    today: totals(project, {}),
    /** The total if the switch under the pointer were flipped. */
    next: ghost && totals(project, ghost),
    unused,
    unusedTokens: sum(unused),
    /** Connectors and servers switched on here that can be switched off. */
    tools: startupSources(project).filter((s) => s.family === 'tools' && !noSwitch(s) && isOn(s, project, drafts)).length,
    ghost,
    preview: setGhost,
    apply: (n: Drafts) => { setGhost(null); setDrafts(n) },
    on: (s: Source) => isOn(s, project, drafts),
    live: (s: Source) => live(s, project, drafts),
    flipped: (sources: readonly Source[], on: boolean) => flip(drafts, project, sources, on),
    deeper,
    open,
    flipItem: (i: Item, on: boolean) => i.switch && setDrafts(flipOne(drafts, project.id, i.switch, on)),
    itemOn: (i: Item) => !i.switch || loads(stateOf(i.switch, project.id, drafts)),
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
    : !l.tools ? 'No connector is switched on here that this app can switch off.' : 'Every connector you can still switch off was used here.'

/** Always one line high, so previewing never moves the page. */
export const PreviewLine = ({ lever }: { lever: Lever }) => {
  const { now, next, today } = lever
  const waiting = now.after - today.after
  const d = next ? next.after - now.after : 0
  return (
    <p className="wt-preview" aria-live="polite">
      {next && d !== 0
        ? <>Would start with <b>{k(next.after)}</b>, {k(Math.abs(d))} {d < 0 ? 'less' : 'more'}</>
        : waiting !== 0 ? <><b>{k(Math.abs(waiting))}</b> {waiting < 0 ? 'less' : 'more'} than now, once you apply</> : now.saved > 0 ? <>Your last session started at {k(now.now)}. Things switched off since then save <b>{k(now.saved)}</b>.</> : 'Point at a switch to see the new total.'}
      {now.unknown > 0 && <> Plus {plural(now.unknown, 'thing')} you switched on, not measured yet.</>}
    </p>
  )
}

const SCOPES: Scope[] = ['global', 'project', 'fixed', 'rest']

/** Fewer sessions than this is too little evidence to push a switch. */
const ENOUGH = 10
export function UnusedAction({ lever, project, verb = 'Switch' }: { lever: Lever; project: Project; verb?: string }) {
  const list = lever.unused
  if (list.length === 0) return null
  const sure = project.use_sessions >= ENOUGH
  return (
    <span className="wt-act" onPointerEnter={() => lever.preview(lever.flipped(list, false))} onPointerLeave={() => lever.preview(null)}>
      <Button variant={sure ? 'primary' : 'quiet'} onClick={() => lever.apply(lever.flipped(list, false))}>{verb} {list.length === 1 ? 'it' : `these ${list.length}`} off here, save {k(lever.unusedTokens)}</Button>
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

const unusedTool = (s: Source) => s.family === 'tools' && s.used === 0 && !noSwitch(s)
const KIND: Record<string, Kinds> = { system: 'skill' }
/** The page that lists a source's parts one by one. */
const kindOf = (s: Source): Kinds => (s.id.startsWith('plugin:') ? 'plugin' : KIND[s.items[0]?.kind ?? 'system'] ?? (s.items[0]!.kind as Kinds))

function Row({ s, max, project, lever }: { s: Source; max: number | undefined; project: Project; lever: Lever }) {
  const [open, setOpen] = useState(false)
  const on = lever.on(s)
  const fixed = noSwitch(s)
  /** One thing, or one plugin, opens in the side panel. A bundle opens its list. */
  const one = locked(s) ? undefined : s.items.length === 1 || s.id.startsWith('plugin:') ? s.items[0] : undefined
  const size = lever.live(s)
  const each = s.when === 'startup' ? '' : s.when === 'message' ? ' each message' : ' each tool call'
  return (
    <li className={`wt-source ${s.family}${on ? '' : ' off'}${unusedTool(s) ? ' idle' : ''}`}>
      <button type="button" className="wt-source-head" aria-expanded={one ? undefined : open} onClick={() => (one ? lever.open(targetOf(one)) : setOpen(!open))}>
        <span className="wt-source-name">{s.name}<Icon name={one ? 'edit' : 'chevron'} size={14} /></span>
        <span className="wt-source-size">{k(on ? size : s.tokens)}{each}</span>
        {max !== undefined && <span className="wt-source-bar"><i style={{ width: `${Math.max(1, ((on ? size : s.tokens) / max) * 100)}%` }} /></span>}
        <span className="wt-source-use">{useText(s, project)}</span>
      </button>
      {fixed
        ? <Locked label={locked(s) ? 'Fixed' : 'No switch'} />
        : s.family === 'hooks'
        ? <span className="wt-together">Together</span>
        : <Switch on={on} label={`${s.name} in this project`} onChange={(v) => lever.apply(lever.flipped([s], v))} onPreview={(show) => lever.preview(show ? lever.flipped([s], !on) : null)} />}
      {open && (
        <div className="wt-source-more">
          {s.scope === 'fixed' && <p>Part of Claude Code. It cannot be switched off.</p>}
          {s.scope === 'rest' && <p>The measured start minus everything listed. It includes Claude Code's own tool definitions and your first message.</p>}
          {s.items.length > 1 && <ul>{[...s.items].sort((a, b) => b.tokens - a.tokens).map((i) => (
            <li key={i.id}>
              {locked(s) ? <span>{i.name}</span> : <button type="button" className="wt-item" onClick={() => lever.open(targetOf(i))}>{i.name}</button>}
              <span>{k(i.tokens)}</span>
              {!locked(s) && i.switch && <button type="button" role="switch" className="wt-item" aria-checked={lever.itemOn(i)} aria-label={`${i.name} in this project`} onClick={() => lever.flipItem(i, !lever.itemOn(i))}><Mini on={lever.itemOn(i)} /></button>}
            </li>
          ))}</ul>}
          {!locked(s) && <Button icon="right" onClick={() => lever.deeper(kindOf(s))}>See them all in Setup</Button>}
        </div>
      )}
    </li>
  )
}

/** Items with no use found come first. Bars are drawn only with a `scale`, beside a picture that shares it. */
export function SourceList({ sources, project, lever, scale }: { sources: readonly Source[]; project: Project; lever: Lever; scale?: number }) {
  const sorted = [...sources].sort((a, b) => Number(unusedTool(b)) - Number(unusedTool(a)) || b.tokens - a.tokens)
  return <ul className="wt-sources">{sorted.map((s) => <Row key={s.id} s={s} max={scale} project={project} lever={lever} />)}</ul>
}
