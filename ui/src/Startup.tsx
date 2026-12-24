import type { ScreenProps } from './App'
import { FAMILY_LABEL, SCOPE_LABEL, flip, isOff, k, layersOf, totals, useText } from './model'
import { Locked, Switch } from './ui/controls'

/** The plain version. The three mockup branches replace this file. */
export function Startup({ project, names, off, setOff }: ScreenProps) {
  const t = totals(project, off)
  return (
    <main className="plain">
      <h1>Every session in {names.get(project.id)} starts with {k(t.after)} tokens</h1>
      {layersOf(project).map((l) => (
        <section key={l.id}>
          <h2>{SCOPE_LABEL[l.scope]}: {FAMILY_LABEL[l.family]}, {k(l.tokens)}</h2>
          {l.sources.map((s) => (
            <p key={s.id}>
              <span>{s.name}</span><span>{useText(s, project)}</span><b>{k(s.tokens)}</b>
              {s.scope === 'fixed' ? <Locked /> : <Switch on={!isOff(off, project.id, s.id)} label={s.name} onChange={(on) => setOff(flip(off, project.id, [s.id], on))} />}
            </p>
          ))}
        </section>
      ))}
    </main>
  )
}
