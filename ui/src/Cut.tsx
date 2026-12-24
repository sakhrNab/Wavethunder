/** The cut list: everything here that nobody was seen to use, of every kind, the largest first. A switch thins
 *  the bolt above it at once, and nothing is written before Apply. */
import type { ScreenProps } from './App'
import { KINDS, entriesOf, iconOf, kindOf, stateIn } from './kinds'
import { ENOUGH, type Entry, type Kinds, type Setup, cost, flipOne, k, loads, plural, refId, titleOf } from './model'
import { Button, Icon, Name, Switch } from './ui/controls'

/** Loaded at the start as it is set now, can be switched off here, and no use was found, ever. `sure`: enough sessions loaded it. */
export const unusedIn = (setup: Setup, loaded: (e: Entry) => number, sure: boolean): Entry[] =>
  KINDS.flatMap((x) => entriesOf(x, setup)).filter((e) => e.when === 'startup' && e.tokens > 0 && e.used === 0 && !e.last_used && e.switch && e.switch.choices.length > 0 && loads(stateIn(e, setup, {})) && loaded(e) >= ENOUGH === sure)
    .sort((a, b) => b.tokens - a.tokens)

export function Cut({ list, sure, setup, project, drafts, setDrafts, open, one }: { list: Entry[]; sure: boolean; setup: Setup } & Pick<ScreenProps, 'one' | 'project' | 'drafts' | 'setDrafts' | 'open'>) {
  const on = (e: Entry) => loads(stateIn(e, setup, drafts))
  const all = list.reduce((n, e) => n + e.tokens, 0)
  const cut = list.filter((e) => !on(e))
  const flip = (which: Entry[], v: boolean) => setDrafts(which.reduce((d, e) => flipOne(d, project.id, e.switch!, v), drafts))
  const kinds = [...new Set(list.map((e) => kindOf(e.kind).id))].map((id) => ({ kind: kindOf(id), of: list.filter((e) => kindOf(e.kind).id === id) }))
  return (
    <section className="cut">
      <header>
        <div>
          <h2>{plural(list.length, 'thing')} {sure ? 'with no use found' : 'not used yet'}, {k(all)} tokens</h2>
          <p className="lead">Looked for in {plural(project.use_sessions, 'session')} here. Instructions, memory and hooks are not listed, because their use cannot be measured.</p>
        </div>
        {kinds.map(({ kind, of }) => {
          const left = of.filter(on)
          return <Button key={kind.id} icon={kind.icon} onClick={() => flip(of, left.length === 0)}>{left.length ? `Switch off ${plural(left.length, kind.one, kind.many)}` : `Switch ${kind.many} on again`}</Button>
        })}
      </header>
      <ul>
        {list.map((e) => (
          <li key={`${e.kind}:${refId(e.switch!)}`} className={`${kindOf(e.kind).family}${on(e) ? '' : ' off'}`}>
            <Icon name={iconOf(e.kind as Kinds)} size={17} />
            <button type="button" onClick={() => open({ kind: e.kind, ref: refId(e.switch!), name: e.name, note: e.note })}><Name>{titleOf(e)}</Name></button>
            <span className="load-size">{k(on(e) ? cost(e.tokens, e.name, stateIn(e, setup, drafts)) : e.tokens)}</span>
            <Switch bare on={on(e)} label={`${e.name} in this project`} onChange={(v) => flip([e], v)} />
          </li>
        ))}
      </ul>
      {cut.length > 0 && <p className="lead">{plural(cut.length, 'thing')} cut, {k(cut.reduce((n, e) => n + e.tokens, 0))} tokens less{one ? ' in this session' : ''}.{one ? '' : ' Press Apply below to keep it.'}</p>}
    </section>
  )
}
