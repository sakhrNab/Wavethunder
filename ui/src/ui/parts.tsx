/** What the pages share about switching: the preview while pointing at a switch, and what things cost. */
import { useState } from 'react'
import type { ScreenProps } from '../App'
import { plainFile, type Drafts, type Project, type Source, flip, hookLevels, idle, isOn, k, live, noSwitch, plural, startupSources, sum, totals } from '../model'

export function useLever({ project, drafts, setDrafts }: ScreenProps) {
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
    /** Before the choices that wait. */
    was: (s: Source) => isOn(s, project, {}),
    live: (s: Source) => live(s, project, ghost ?? drafts),
    flipped: (sources: readonly Source[], on: boolean) => flip(drafts, project, sources, on),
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
  if (c.total === 0) return 'No hook added text after the start in the session measured.'
  const n = p.compactions.length
  return `About ${k(c.total)} over ${plural(c.messages, 'message and reply', 'messages and replies')} in the session measured.${n ? ` Claude Code made room ${plural(n, 'time')} by shortening the conversation, and it grew again.` : ''}`
}

/** A file is known by its name and the folder it is in, not by the way there. */
export const short = (s: Source) => (s.family === 'rules' ? s.name.split('/').slice(-2).join('/').replace(/^\.claude\//, '') : s.name).replace(/^.*$/, plainFile)
/** Fewer sessions than this is too little evidence to push a switch. */
export const ENOUGH = 10
export const unusedTool = (s: Source) => s.family === 'tools' && s.used === 0 && !noSwitch(s)
