/** The side panel: everything about one item, changed right here. The page behind it stays usable, so a
 *  person can go from item to item without closing anything. */
import { type ReactNode, useEffect, useState } from 'react'
import type { ScreenProps } from './App'
import { readText, useSetup } from './api'
import { type Drafts, type Entry, GLOBAL, type Project, type Ref, type State, type Switch as Sw, type Target, flipOne, fromBox, inProject, k, lineEnd, loads, ownState, pick, plural, readable, refId, stateOf, toBox } from './model'
import { Button, Icon, Search, Segmented, Switch } from './ui/controls'
import './sheet.css'

const KIND: Record<Entry['kind'], string> = { skill: 'Skill', agent: 'Subagent', plugin: 'Plugin', connector: 'Connector', mcp: 'MCP server', instructions: 'Instructions', memory: 'Memory', hook: 'Hook' }
type Loads = 'on' | 'name' | 'manual' | 'off'
const HOW: Record<Loads, [string, string]> = {
  on: ['Full', 'Claude sees the name and the description.'],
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
  ?? (t.ref ? undefined : list.find((e) => e.kind === t.kind && t.name.endsWith(e.name)))

function Line({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return <li><span><b>{name}</b>{note && <small>{note}</small>}</span>{children}</li>
}

function Others({ s, projects, names, drafts, setDrafts, set }: { s: Sw; projects: Project[]; names: Map<string, string>; drafts: Drafts; setDrafts: (d: Drafts) => void; set: Record<string, (Ref & { state: State })[]> }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const all = projects.map((p) => ({ p, s: inProject(p, s, set) }))
  const on = all.filter((x) => loads(stateOf(x.s, x.p.id, drafts))).length
  const each = (f: (d: Drafts, id: string, x: Sw) => Drafts) => setDrafts(all.reduce((d, x) => f(d, x.p.id, x.s), drafts))
  const q = query.trim().toLowerCase()
  return (
    <div className="others">
      <Button expanded={open} icon="chevron" onClick={() => setOpen(!open)}>On in {on} of {plural(projects.length, 'project')}</Button>
      {open && (
        <>
          <div className="others-all">
            <Button onClick={() => each((d, id, x) => flipOne(d, id, x, true))}>On in all</Button>
            <Button onClick={() => each((d, id, x) => flipOne(d, id, x, false))}>Off in all</Button>
            <Button onClick={() => each((d, id, x) => pick(d, id, x, 'inherit'))}>All follow global</Button>
          </div>
          {projects.length > 8 && <Search value={query} onChange={setQuery} label="Find a project" />}
          <ul className="where">
            {all.filter((x) => !q || names.get(x.p.id)!.toLowerCase().includes(q)).map((x) => {
              const own = ownState(x.s, x.p.id, drafts)
              return (
                <Line key={x.p.id} name={names.get(x.p.id)!} note={drafts[x.p.id]?.[refId(s)] ? 'Not applied yet' : own === 'inherit' ? 'Follows global' : 'Set here'}>
                  <Switch on={loads(stateOf(x.s, x.p.id, drafts))} follows={own === 'inherit'} label={`In ${names.get(x.p.id)}`} onChange={(v) => setDrafts(flipOne(drafts, x.p.id, x.s, v))} />
                </Line>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

/** The text itself. Saving writes the file at once and makes a version. */
function Text({ setup, e, reach, busy, version, save }: { setup: string; e: Entry; reach: string; busy: boolean; version: number; save: (file: string, was: string, text: string) => Promise<boolean> }) {
  const file = e.file!
  const [disk, setDisk] = useState<string | null>(null)
  const [error, setError] = useState('')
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
  const size = (t: string) => Math.ceil(t.length / 4)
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
      <textarea className="wt-text" spellCheck={false} readOnly={!e.editable || mixed} aria-label={`Text of ${e.name}`} value={text} onChange={(x) => keep(x.target.value === toBox(start) ? null : { was: start, text: x.target.value })} />
      <p className="text-size">
        <span>{k(now)} tokens{mine && now !== before && `, ${k(Math.abs(now - before))} ${now < before ? 'less' : 'more'}`}</span>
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
          <Button variant={mine ? 'primary' : 'quiet'} disabled={busy || !mine} onClick={() => { void send() }}>Save as a new version</Button>
          {mine && <Button disabled={busy} onClick={() => keep(null)}>Discard</Button>}
          <small>Changes the file now{reach}. You can undo it.</small>
        </div>
      )}
    </>
  )
}

const when = (t: number) => new Date(t * 1000).toLocaleString('en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

interface Props extends ScreenProps {
  target: Target
  version: number
  busy: boolean
  close: () => void
  save: (setup: string, file: string, was: string, text: string) => Promise<boolean>
  takeBack: (v: number) => void
  goTo: (v: number) => void
}
export function Sheet({ target, version, busy, close, save, takeBack, goTo, project, projects, names, drafts, setDrafts, set, versions }: Props) {
  const { data, error } = useSetup(project.id, version)
  const [tab, setTab] = useState<'where' | 'text' | 'versions'>(target.tab ?? 'where')
  const everywhere = useSetup(GLOBAL, version).data
  const here = names.get(project.id)!
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement)) close() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [close])

  const e = data && find(data.entries, target)
  const frame = (body: ReactNode) => (
    <aside className="sheet" role="dialog" aria-label={`${KIND[target.kind]} ${target.name}`}>
      <header>
        <div><p>{KIND[target.kind]}</p><h2>{readable(e ? e.name : target.name)}</h2></div>
        <Button icon="close" label="Close" onClick={close} />
      </header>
      <div className="sheet-body">{body}</div>
    </aside>
  )
  if (!data) return frame(<p className="soft">{error || 'Opening.'}</p>)
  if (!e) return frame(<p className="soft">{here} does not load this.</p>)

  const together = e.kind === 'hook' ? data.hooks : e.kind === 'memory' ? data.memory : null
  const s = together ?? e.switch
  const g = everywhere && s ? [everywhere.hooks, everywhere.memory, ...everywhere.entries.flatMap((x) => (x.switch ? [x.switch] : []))].find((x) => refId(x) === refId(s)) : undefined
  const belongs = e.scope === 'project'
  const shared = e.note.includes('a parent folder')
  const state = s ? stateOf(s, project.id, drafts) : 'on'
  const own = s ? ownState(s, project.id, drafts) : 'inherit'
  const wait = (id: string) => s && drafts[id]?.[refId(s)] !== undefined
  const past = versions.filter((v) => v.changes.some((c) => (e.file && c.files.some((f) => f.path === e.file)) || (s && c.items.some((i) => refId(i) === refId(s)))))
  const tabs = [{ value: 'where' as const, label: 'Where it is on' }, ...(e.file ? [{ value: 'text' as const, label: 'Text' }] : []), { value: 'versions' as const, label: past.length ? `Versions ${past.length}` : 'Versions' }]
  const at = tabs.some((x) => x.value === tab) ? tab : 'where'
  const four = s?.control === 'skill'
  return frame(
    <>
      <Segmented quiet label="Part" value={at} options={tabs} onChange={setTab} />
      {at === 'where' && <section>
        {e.note && <p className="soft">{e.note}</p>}
        {together && <p className="soft">{e.kind === 'hook' ? 'Claude Code switches all hooks together, also those that protect you.' : 'Claude Code switches all of a project\'s memory together.'}</p>}
        {!s && <p className="soft">{e.why}</p>}
        {s && (
          <ul className="where">
            {(!belongs || together) && (
              <Line name="Global" note={wait(GLOBAL) ? 'Not applied yet' : 'Every project that follows it'}>
                {g && g.choices.length > 0
                  ? <Switch on={loads(stateOf(g, GLOBAL, drafts))} label="Global" onChange={(v) => setDrafts(flipOne(drafts, GLOBAL, g, v))} />
                  : <span className="soft">{loads(s.inherited) ? 'On' : 'Off'}, set per project</span>}
              </Line>
            )}
            <Line name={here} note={wait(project.id) ? 'Not applied yet' : own === 'inherit' ? (shared ? 'Loaded from a parent folder' : belongs ? 'Only in this project' : 'Follows global') : 'Set here'}>
              {!four && <Switch on={loads(state)} follows={!belongs && own === 'inherit'} label={`In ${here}`} onChange={(v) => setDrafts(flipOne(drafts, project.id, s, v))} />}
            </Line>
          </ul>
        )}
        {s && four && (
          <div className="how">
            <Segmented label={`How it loads in ${here}`} value={state as Loads} options={(Object.keys(HOW) as Loads[]).map((v) => ({ value: v, label: HOW[v][0] }))} onChange={(v) => setDrafts(pick(drafts, project.id, s, v))} />
            <p className="soft">{HOW[state as Loads][1]}</p>
          </div>
        )}
        {s && own !== 'inherit' && <Button icon="undo" onClick={() => setDrafts(pick(drafts, project.id, s, 'inherit'))}>Reset to default here</Button>}
        {s && (!belongs || together) && projects.length > 1 && <Others s={s} projects={projects} names={names} drafts={drafts} setDrafts={setDrafts} set={set} />}
        {!e.file && <p className="soft no-text">{e.builtin ? 'Built into Claude Code, so there is no file to edit.' : e.kind === 'connector' || e.kind === 'mcp' ? 'A server has no text of its own. Its tools are described by the server.' : e.kind === 'plugin' ? 'A plugin is a bundle. Its files belong to the plugin.' : 'No file found for this one.'}</p>}
        <p className="soft hint"><Icon name="bolt" size={14} />Switches wait for Apply.</p>
      </section>}
      {at === 'text' && e.file && (
        <section className="fill">
          <p className="path">{e.file}</p>
          <Text key={e.file} setup={project.id} e={e} busy={busy} version={version} reach={shared ? ', for every project below that folder' : belongs ? '' : ', for every project that uses it'} save={(file, was, text) => save(project.id, file, was, text)} />
        </section>
      )}
      {at === 'versions' && (
        <section>
          {past.length === 0 && <p className="soft">Not changed here yet. Every Apply and every saved text will be listed.</p>}
          <ul className="where">
            {past.map((v) => (
              <Line key={v.id} name={`Version ${v.number}`} note={`${when(v.at)}${v.undone ? ', not in use' : ''}`}>
                {v.undone ? <Button disabled={busy} onClick={() => goTo(v.id)}>Go to it</Button> : <Button icon="undo" disabled={busy} onClick={() => takeBack(v.id)}>Undo only this</Button>}
              </Line>
            ))}
          </ul>
        </section>
      )}
    </>,
  )
}
