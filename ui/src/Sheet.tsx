/** The open item. Where it is on stays in sight at the top; below it, the text itself, the other projects or
 *  the versions. The page beside it stays usable, so a person can go from item to item. */
import { type ReactNode, useEffect, useState } from 'react'
import type { ScreenProps } from './App'
import { SeenHere, VersionDiff, draftRows, useGround, waitsFor } from './Changes'
import { readText } from './api'
import { ago, iconOf, switchesOf } from './kinds'
import { type Drafts, ENOUGH, type Entry, GLOBAL, type Project, type Ref, type State, type Switch as Sw, type Target, type Version, counts, flipOne, forgetOne, fromBox, inProject, k, lineEnd, loads, ownState, pick, plural, refId, rootOf, sayState, stateOf, titleOf, toBox, tokensOf } from './model'
import { Button, Icon, Name, Search, Segmented, Switch } from './ui/controls'
import { Diff, TextDiff, countLines } from './ui/diff'
import './sheet.css'

const KIND: Record<Entry['kind'], string> = { skill: 'Skill', agent: 'Subagent', plugin: 'Plugin', connector: 'Connector', mcp: 'MCP server', tool: 'Built-in tool', instructions: 'Instructions', memory: 'Memory', hook: 'Hook' }
type Loads = 'on' | 'name' | 'manual' | 'off'
const HOW: Record<Loads, [string, string]> = {
  on: ['On', 'Claude sees the name and the description.'],
  name: ['Name only', 'Claude sees the name only, so it costs less and is found less easily.'],
  manual: ['Typed only', 'Claude does not see it. You can still start it by typing its name after a slash.'],
  off: ['Off', 'Hidden from Claude and from the slash menu.'],
}
/** Text typed and not saved yet, by file, kept while the person looks at other items. `was` is the file
 *  as it was when they started. */
const unsaved = new Map<string, { was: string; text: string }>()
addEventListener('beforeunload', (e) => { if (unsaved.size) e.preventDefault() })

const find = (list: Entry[], t: Target) =>
  list.find((e) => t.ref && e.switch && refId(e.switch) === t.ref)
  ?? list.find((e) => e.kind === t.kind && e.name === t.name && (!t.note || e.note === t.note))
  // A session knows only one memory, its index. The list names that file.
  ?? list.find((e) => t.kind === 'memory' && e.kind === 'memory' && t.name === 'Project memory' && e.name === 'MEMORY.md')
  ?? (t.ref ? undefined : list.find((e) => e.kind === t.kind && t.name.endsWith(e.name)))

function Line({ name, note, mine, children }: { name: string; note?: string; mine?: boolean; children: ReactNode }) {
  return <li><span><b>{name}</b>{note && <small className={mine ? 'yours' : ''}>{note}</small>}</span>{children}</li>
}

function Others({ s, follows, projects, names, drafts, setDrafts, set }: { s: Sw; /** There is a global setting a project can go back to. */ follows: boolean; projects: Project[]; names: Map<string, string>; drafts: Drafts; setDrafts: (d: Drafts) => void; set: Record<string, (Ref & { state: State })[]> }) {
  const [query, setQuery] = useState('')
  const [rest, setRest] = useState(false)
  /** What it cost there at the last start. Hooks and memory have no size of their own per project. */
  const together = s.control === 'hooks' || s.control === 'memory'
  const sizeIn = (p: Project) => p.items.filter((i) => i.switch && refId(i.switch) === refId(s)).reduce((n, i) => n + i.tokens, 0)
  const all = projects.map((p) => ({ p, s: inProject(p, s, set), size: together ? 0 : sizeIn(p) })).sort((a, b) => b.size - a.size)
  const loaded = all.filter((x) => x.size > 0)
  const on = all.filter((x) => loads(stateOf(x.s, x.p.id, drafts))).length
  const each = (f: (d: Drafts, id: string, x: Sw) => Drafts) => setDrafts(all.reduce((d, x) => f(d, x.p.id, x.s), drafts))
  const q = query.trim().toLowerCase()
  return (
    <>
      <div className="others">
        <b>{together ? '' : `Loads in ${plural(loaded.length, 'project')}. `}Switched on in {on} of {projects.length}.</b>
        <Button onClick={() => each((d, id, x) => flipOne(d, id, x, true))}>On in all</Button>
        <Button onClick={() => each((d, id, x) => flipOne(d, id, x, false))}>Off in all</Button>
        <Button onClick={() => each((d, id, x) => pick(d, id, x, 'inherit'))}>{follows ? 'All follow global' : 'Reset all'}</Button>
      </div>
      {projects.length > 8 && <Search value={query} onChange={setQuery} label="Find a project" />}
      <ul className="where">
        {all.filter((x) => (q ? names.get(x.p.id)!.toLowerCase().includes(q) : together || rest || x.size > 0 || loaded.length === 0)).map((x) => {
          const own = ownState(x.s, x.p.id, drafts)
          const waits = drafts[x.p.id]?.[refId(s)] !== undefined
          return (
            <Line key={x.p.id} name={names.get(x.p.id)!} mine={waits} note={waits ? 'Waiting for Apply' : `${x.size > 0 ? `${k(x.size)} tokens, ` : ''}${own !== 'inherit' ? 'set here' : follows ? 'follows global' : 'not changed'}`.replace(/^./, (c) => c.toUpperCase())}>
              <Switch on={loads(stateOf(x.s, x.p.id, drafts))} label={`In ${names.get(x.p.id)}`} onChange={(v) => setDrafts(flipOne(drafts, x.p.id, x.s, v))} />
            </Line>
          )
        })}
      </ul>
      {!q && !together && !rest && loaded.length > 0 && loaded.length < all.length && <Button variant="bare" icon="chevron" onClick={() => setRest(true)}>{all.length - loaded.length} more, where it did not load</Button>}
    </>
  )
}

/** The text itself. Saving writes the file at once and makes a version. */
function Text({ setup, e, reach, busy, version, save }: { setup: string; e: Entry; reach: string; busy: boolean; version: number; save: (file: string, was: string, text: string) => Promise<boolean> }) {
  const file = e.file!
  const [disk, setDisk] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [view, setView] = useState<'text' | 'changes'>('text')
  const [, redraw] = useState(0)
  useEffect(() => {
    let live = true
    readText(setup, file).then((r) => { if (live) { setDisk(r.text); setError('') } }).catch((x: Error) => { if (live) setError(x.message) })
    return () => { live = false }
  }, [setup, file, version])
  const mine = unsaved.get(file)
  const keep = (next: { was: string; text: string } | null) => { if (next) unsaved.set(file, next); else unsaved.delete(file); redraw((n) => n + 1) }
  const start = mine?.was ?? disk
  if (start === null) return <p className="soft" aria-busy={!error}>{error || 'Opening the text.'}</p>
  const end = lineEnd(start)
  const text = mine?.text ?? toBox(start)
  const mixed = end === 'mixed'
  const elsewhere = mine !== undefined && disk !== null && disk !== mine.was && disk !== fromBox(mine.text, end)
  const size = (t: string) => Math.ceil(tokensOf(t.length))
  const [now, before] = [size(fromBox(text, end)), size(start)]
  const send = async () => {
    if (!mine) return
    const whole = fromBox(mine.text, end)
    if (!(await save(file, mine.was, whole))) return
    setDisk(whole)
    // The person may have typed on while it was saved. That stays, on top of what is saved now.
    const later = unsaved.get(file)
    keep(later && later.text !== mine.text ? { was: whole, text: later.text } : null)
  }
  return (
    <>
      {error && <p className="soft" role="alert">{error}</p>}
      <p className="path">{file}</p>
      {mine && <Segmented label="Show" value={view} options={[{ value: 'text', label: 'Text' }, { value: 'changes', label: 'What you changed' }]} onChange={setView} />}
      {mine && view === 'changes' ? <div className="text-diff scroll"><TextDiff before={toBox(start)} after={mine.text} label={`What you changed in ${file}`} /></div> : <textarea className="wt-text" spellCheck={false} readOnly={!e.editable || mixed} aria-label={`Text of ${e.name}`} value={text} onChange={(x) => keep(x.target.value === toBox(start) ? null : { was: start, text: x.target.value })} />}
      <p className="text-size">
        <span>{k(now)} tokens of text{mine && now !== before && `, ${k(Math.abs(now - before))} ${now < before ? 'less' : 'more'}`}{mine && `. ${countLines(toBox(start), mine.text)}`}</span>
        {!e.editable && <span>Belongs to a plugin. Its updates replace this file, so it is only shown.</span>}
        {e.editable && mixed && <span>This file mixes two kinds of line ends. Saving here would change them, so it is only shown.</span>}
      </p>
      {mine && elsewhere && (
        <div className="text-save">
          <p>This file was changed somewhere else since you started.</p>
          <Button variant="primary" onClick={() => keep({ was: disk, text: mine.text })}>Keep my text</Button>
          <Button onClick={() => keep(null)}>Take the file's text</Button>
        </div>
      )}
      {e.editable && !mixed && !elsewhere && (
        <div className={mine ? 'text-save' : 'text-save calm'}>
          {mine && <Button variant="primary" disabled={busy} onClick={() => { void send() }}>Save as a new version</Button>}
          {mine && <Button disabled={busy} onClick={() => keep(null)}>Discard</Button>}
          {!mine && <Icon name="instructions" size={15} />}
          <small>Writes the file at once{reach}. You can undo it.</small>
        </div>
      )}
    </>
  )
}

const when = (t: number) => new Date(t * 1000).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** One version, as far as it is about this item, with the button that turns it around. */
function Past({ v, all, on, first, item, file, busy, way }: { v: Version; all: readonly Version[]; on: boolean; first: boolean; item: string | undefined; file: string | undefined; busy: boolean; way: { label: string; go: () => void } }) {
  const [open, setOpen] = useState(first)
  const { root, turns } = rootOf(v, all)
  const did = turns === 0 ? '' : turns % 2 ? `, undid version ${root.number}` : `, put version ${root.number} back`
  return (
    <section className={`past${on ? '' : ' not'}`}>
      <header>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" size={15} /><span><b>Version {v.number}</b><small>{when(v.at)}{did}{on ? '' : ', not in use'}</small></span></button>
        <Button icon={way.label.startsWith('Redo') ? 'redo' : 'undo'} disabled={busy} onClick={way.go}>{way.label}</Button>
      </header>
      {open && <VersionDiff v={v} item={item} file={file} />}
    </section>
  )
}

type Part = 'text' | 'projects' | 'versions'
interface Props extends ScreenProps {
  target: Target
  busy: boolean
  /** Laid over the page, where there is no room beside it. */
  over: boolean
  /** Left out where the item always stands beside its list. */
  close?: () => void
  save: (setup: string, file: string, was: string, text: string) => Promise<boolean>
  way: (v: Version) => { label: string; go: () => void }
}
export function Sheet({ one, target, version, busy, over, close, save, way, project, projects, names, drafts, setDrafts, set, versions, setup, everywhere }: Props) {
  const { data, error } = setup
  const ground = useGround()
  const [part, setPart] = useState<Part | null>(target.tab ?? null)
  const here = names.get(project.id)!
  useEffect(() => {
    if (!close) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement)) close() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [close])

  const e = data && find(data.entries, target)
  const frame = (body: ReactNode, note?: string) => (
    <aside className={close && over ? 'sheet over' : 'sheet'} role={close && over ? 'dialog' : 'region'} aria-label={`${KIND[target.kind]} ${target.name}`}>
      <header>
        <p><Icon name={iconOf(target.kind)} />{KIND[target.kind]}{note && <span>{note}</span>}</p>
        <h2><Name>{titleOf(e ?? target)}</Name></h2>
        {close && <Button variant="bare" icon="close" label="Close" onClick={close} />}
      </header>
      {body}
    </aside>
  )
  if (!data) return frame(<p className="soft">{error || 'Opening.'}</p>)
  if (!e) return frame(<p className="soft">{here} does not load this.</p>)

  const together = e.kind === 'hook' ? data.hooks : e.kind === 'memory' ? data.memory : null
  const s = together ?? e.switch
  const g = everywhere && s ? switchesOf(everywhere).find((x) => refId(x) === refId(s)) : undefined
  const belongs = e.scope === 'project'
  const follows = !belongs && !(everywhere && s && !g?.choices.length)
  const shared = e.note.includes('a parent folder')
  const state = s ? stateOf(s, project.id, drafts) : 'on'
  const own = s ? ownState(s, project.id, drafts) : 'inherit'
  const wait = (id: string) => !!s && drafts[id]?.[refId(s)] !== undefined
  const past = one ? [] : versions.filter((v) => v.changes.some((c) => (e.file && c.files.some((f) => f.path === e.file)) || (s && c.items.some((i) => refId(i) === refId(s)))))
  const four = s?.control === 'skill'
  const global = !belongs || !!together
  /** Its own server can stand in other projects too. Then those are shown, and only those. */
  const others = one ? [] : global ? projects : (e.kind === 'mcp' || e.kind === 'connector') && s ? projects.filter((p) => p.items.some((i) => i.switch && refId(i.switch) === refId(s))) : []
  const ref = s ? refId(s) : ''
  const waits = waitsFor(drafts, [project.id, GLOBAL], ref)
  const parts: { value: Part; label: string; count?: number }[] = [
    ...(e.file ? [{ value: 'text' as const, label: 'Text' }] : []),
    ...(s && others.length > 1 ? [{ value: 'projects' as const, label: global ? 'In every project' : 'In other projects too' }] : []),
    { value: 'versions', label: one ? 'What differs' : 'Changes', count: past.length + waits.length },
  ]
  // Not the page with "Off in all" for hooks: that would also stop the ones that protect.
  const at = parts.find((x) => x.value === part)?.value ?? (e.kind === 'hook' ? 'versions' : parts[0]!.value)
  const seenIn = ground.loaded(project.id, e)
  const each = e.when === 'startup' ? 'At every start' : e.when === 'message' ? 'On each message' : 'At each tool call'
  return frame(
    <>
      <dl className="facts">
        <div><dt>{each}</dt><dd>{e.tokens || e.kind !== 'hook' ? `${k(e.tokens)} tokens` : 'Not in the log'}</dd></div>
        {e.used !== null && <div><dt>{e.used > 0 || seenIn >= ENOUGH ? `In ${plural(e.used > 0 ? project.use_sessions : seenIn, 'session')} here` : seenIn ? `Only in ${plural(seenIn, 'session')} here so far` : 'Use here'}</dt><dd className={e.used === 0 && !e.last_used && seenIn >= ENOUGH ? 'idle' : ''}>{e.used > 0 ? `Used ${plural(e.used, 'time')}` : seenIn >= ENOUGH ? 'No use found' : 'No use yet'}</dd></div>}
        {e.last_used && <div><dt>Last used</dt><dd>{ago(e.last_used).replace(/^./, (c) => c.toUpperCase())}</dd></div>}
      </dl>
      {s ? (
        <div className={global || one ? 'reach' : 'reach one'}>
          {one && <div><b>{here}</b><span className="soft">{sayState(s, s.inherited)}</span><small>Every other session</small></div>}
          {global && !one && (
            <div>
              <b>Global</b>
              {g && g.choices.length > 0
                ? <Switch on={loads(stateOf(g, GLOBAL, drafts))} label="Global" onChange={(v) => setDrafts(flipOne(drafts, GLOBAL, g, v))} />
                : <span className="soft">{loads(s.inherited) ? 'On' : 'Off'}</span>}
              <small className={wait(GLOBAL) ? 'yours' : ''}>{wait(GLOBAL) ? 'Waiting for Apply' : g && g.choices.length > 0 ? 'Every project that follows it' : 'No single switch for every project. Use “Off in all” below.'}</small>
            </div>
          )}
          <div>
            <b>{one ? 'This session' : here}</b>
            {s.choices.length === 0 && !loads(state) ? <span className="soft"><Icon name="lock" size={14} /> Off</span> : four ? <span className="soft">{HOW[state as Loads][0]}</span> : <Switch on={loads(state)} label={`In ${here}`} onChange={(v) => setDrafts(flipOne(drafts, project.id, s, v))} />}
            <small className={wait(project.id) ? 'yours' : ''}>{one ? (s.choices.length === 0 && !loads(state) ? 'One session cannot bring back what the project blocks' : own === 'inherit' ? 'Like the project' : 'Only in this session') : wait(project.id) ? 'Waiting for Apply' : own === 'inherit' ? (shared ? 'Loaded from a parent folder' : belongs ? 'Only in this project' : follows ? 'Follows global' : 'Not changed') : 'Set here'}</small>
            {own !== 'inherit' && <Button variant="bare" icon="undo" label={one ? 'Like the project again' : 'Reset to default here'} onClick={() => setDrafts(pick(drafts, project.id, s, 'inherit'))} />}
          </div>
        </div>
      ) : <p className="soft no-switch"><Icon name="lock" size={14} />{e.why}</p>}
      {together && <p className="soft">{e.kind === 'hook' ? 'Claude Code switches all hooks together, also those that protect you.' : "Claude Code switches all of a project's memory together."}</p>}
      {s && four && (
        <div className="how">
          <Segmented label={`How it loads in ${here}`} value={state as Loads} options={(Object.keys(HOW) as Loads[]).map((v) => ({ value: v, label: HOW[v][0] }))} onChange={(v) => setDrafts(pick(drafts, project.id, s, v))} />
          <p className="soft">{HOW[state as Loads][1]}</p>
        </div>
      )}
      <nav className="parts" aria-label="Parts">{parts.map((x) => <button key={x.value} type="button" aria-pressed={at === x.value} onClick={() => setPart(x.value)}>{x.label}{x.count ? <span>{x.count}</span> : null}</button>)}</nav>
      <section className={`part-body ${at === 'text' ? 'fill' : 'scroll'}`}>
        {at === 'text' && e.file && <Text key={e.file} setup={project.id} e={e} busy={busy} version={version} reach={one ? ', for every session and not only this one' : shared ? ', for every project below that folder' : belongs ? '' : ', for every project that uses it'} save={(file, was, text) => save(project.id, file, was, text)} />}
        {at === 'projects' && s && <Others s={s} follows={follows} projects={others} names={names} drafts={drafts} setDrafts={setDrafts} set={set} />}
        {at === 'versions' && (
          <>
            {waits.map((p) => (
              <section key={p} className="past waits">
                <header><span><b>{one ? 'Only in this session' : 'Waiting for Apply'}</b><small>{one ? one.name : p === GLOBAL ? 'Global setup' : here}</small></span></header>
                <Diff label={one ? 'What differs in this session' : 'Waiting for Apply'} rows={draftRows(p, { [ref]: drafts[p]![ref]! }, ground, () => setDrafts(forgetOne(drafts, p, ref)), true)} />
              </section>
            ))}
            {past.map((v, i) => <Past key={v.id} v={v} all={versions} on={counts(v, versions)} first={i === 0} item={ref || undefined} file={e.file ?? undefined} busy={busy} way={way(v)} />)}
            {past.length + waits.length === 0 && <p className="soft">{one ? 'This session loads it like the project.' : 'You have not changed this yet. Every change will stand here in red and green, with its own Undo and Redo.'}</p>}
            {!one && <SeenHere e={e} project={project} projects={projects} here={here} version={version} />}
          </>
        )}
      </section>
    </>, e.note)
}
