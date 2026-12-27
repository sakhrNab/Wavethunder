import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GuardData, Spent, Watched } from './rules'
import type { Limits } from './limit'
import { type Change, type Ref, type Report, type Setup, type State, type TimelineData, learnNames } from './model'
import type { Own } from './alone'
import type { Past } from './past'
import type { AdviceState, Tool } from './tips'
import { ask } from './desktop'

/** The key arrives after '#', with an optional page behind it: `#key/setup`. */
const [fromUrl = '', page = ''] = location.hash.slice(1).split('/')
export const pageFromUrl = page
/** It is kept for this tab only, and removed from the address bar. */
function key(): string {
  if (location.hash && /^[0-9a-f]{48}$/.test(fromUrl)) {
    sessionStorage.setItem('wt-key', fromUrl)
    history.replaceState(null, '', location.pathname)
  }
  return sessionStorage.getItem('wt-key') ?? ''
}

async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (ask) {
    const answer = await ask<T>(path, body).catch((e: unknown) => { throw new Error(typeof e === 'string' && e ? e : 'That did not work.') })
    signal?.throwIfAborted()
    return answer
  }
  let r: Response
  try {
    r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'X-Wavethunder-Key': key() }, body: body ? JSON.stringify(body) : null, signal: signal ?? null })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Error('Wavethunder is not running any more. Start it again in the terminal.')
  }
  if (r.status === 403) throw new Error('Open the full address shown in the terminal.')
  if (!r.ok) throw new Error((await r.text()) || 'That did not work.')
  return (await r.json()) as T
}

export interface Outcome { done: Change['items']; files: string[]; problems: string[] }
export const saveDraft = (setup: string, picks: (Ref & { state: State | null })[]) => call<null>('/api/draft', { setup, picks })
export const applySetups = (setups: string[]) => call<Outcome>('/api/apply', { setups })
export const undoVersion = (here: number) => call<Outcome>('/api/undo', { here })
export const redoVersion = (here: number) => call<Outcome>('/api/redo', { here })
export const undoOnly = (version: number) => call<Outcome>('/api/undo-only', { version })
export const goToVersion = (version: number) => call<Outcome>('/api/goto', { version })
export const readText = (setup: string, file: string) => call<{ text: string }>('/api/text', { setup, file })
export const editText = (setup: string, file: string, was: string, text: string) => call<Outcome>('/api/edit', { setup, file, was, text })
export const compare = (change: number) => call<{ path: string; before: string; after: string }[]>('/api/compare', { change })

export type Load<T> = { data: T | null; error: string; busy: boolean; retry: () => void }

const same = <T,>(x: T) => x
/** Keeps the last answer on screen while a new one is on its way. `null` path means nothing to load. */
function useLoad<T>(path: string, version: number | string, shape: (x: T) => T = same): Load<T> {
  const [tries, setTries] = useState(0)
  const turn = `${version}.${tries}`
  const [got, setGot] = useState<{ path: string; turn: string; data: T | null; error: string }>({ path: '', turn: '', data: null, error: '' })
  useEffect(() => {
    const stop = new AbortController()
    call<T>(path, undefined, stop.signal)
      .then((data) => setGot({ path, turn, data: shape(data), error: '' }))
      .catch((e: unknown) => { if (!stop.signal.aborted) setGot((g) => ({ path, turn, data: g.path === path ? g.data : null, error: (e as Error).message })) })
    return () => stop.abort()
  }, [path, turn, shape])
  const retry = useCallback(() => setTries((t) => t + 1), [])
  return { data: got.path === path ? got.data : null, error: got.error, busy: got.path !== path || got.turn !== turn, retry }
}

export function useReport(): [Load<Report>, () => void] {
  const [turn, setTurn] = useState(0)
  return [useLoad<Report>('/api/report', turn, learnNames), useCallback(() => setTurn((t) => t + 1), [])]
}
/** `version` changes when files may have changed, so the setup is read again. */
export const useSetup = (id: string, version: number) => useLoad<Setup>(`/api/setup?${id}`, version)
export const useTimeline = (version: number) => useLoad<TimelineData>('/api/timeline', version)

/** The limits of one setup ('' is global), and how far its past sessions went. */
export const useLimits = (id: string, version: number) => useLoad<Limits>(`/api/limits?${id}`, version, addChoices)
/** A limit takes a value, so it has no list of states. */
const addChoices = (x: Limits): Limits => ({ ...x, limits: x.limits.map((l) => ({ ...l, choices: ['inherit'] })) })
/** Sessions with a setup of their own. */
export const useOwn = (version: string) => useLoad<Own[]>('/api/own', version)
export const chooseOwn = (setup: string, session: string, picks: { control: string; key: string; state: State | null }[]) => call<Own[]>('/api/own', { setup, session, picks })
export const forgetOwn = (session: string) => call<Own[]>('/api/own-forget', { session })

/** One thing that is new since the person last looked, or grew: where, and what it weighs there. */
export interface Came { item: string; kind: string; name: string; projects: [string, number][]; was: number | null; at: number }
/** `at` is the moment this was read, up to which the person can say that it was seen. */
export interface Fresh { since: number; at: number; first: boolean; items: Came[] }
export const useFresh = (version: number) => useLoad<Fresh>('/api/news', version)
export const seenUpTo = (at: number) => call<Fresh>('/api/looked', { at })

/** Every session of one project with the weight of each thing. */
export const usePast = (id: string, version: number) => useLoad<Past>(`/api/past?${id}`, version)

export const showQuestion = (setup: string, tool: Tool) => call<{ text: string; tokens: number; things: number }>('/api/advice-show', { setup, tool })
export const askAdvice = (setup: string, tool: Tool) => call<AdviceState>('/api/advice-ask', { setup, tool })
export const stopAdvice = (setup: string) => call<AdviceState>('/api/advice-stop', { setup })
/** The last answer for one setup. Asked again and again only while an answer is on its way. */
export function useAdvice(id: string, version: number): Load<AdviceState> {
  const [turn, setTurn] = useState(0)
  const load = useLoad<AdviceState>(`/api/advice?${id}`, `${version}.${turn}`)
  const waiting = Boolean(load.data?.asking)
  useEffect(() => {
    if (!waiting || load.busy) return
    const t = setTimeout(() => setTurn((n) => n + 1), 1200)
    return () => clearTimeout(t)
  }, [waiting, load.busy, turn])
  return load
}

/** One session that is open right now. */
export interface Running { id: string; project: string | null; name: string; busy: boolean; started_at: number }
const BEAT = 15_000
/** Goes up every quarter minute while the window is looked at. */
function useBeat(): number {
  const [beat, setBeat] = useState(0)
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) setBeat((n) => n + 1) }, BEAT)
    return () => clearInterval(t)
  }, [])
  return beat
}
/** Asked again every quarter minute while the window is looked at. The list only changes when something in it did. */
export function useRunning(version: number): readonly Running[] {
  const beat = useBeat()
  const text = JSON.stringify(useLoad<Running[]>('/api/running', `${version}b${beat}`).data ?? [])
  return useMemo(() => JSON.parse(text) as Running[], [text])
}

/** The week and the guard. Asked again and again, faster while Claude Code looks the number up or the logs are read. */
export function useGuard(version: number): Load<GuardData> {
  const beat = useBeat()
  const [soon, setSoon] = useState(0)
  const load = useLoad<GuardData>('/api/guard?', `${version}.${beat}.${soon}`)
  const waiting = Boolean(load.data && (load.data.asking || load.data.read_at === 0))
  useEffect(() => {
    if (!waiting || load.busy) return
    const t = setTimeout(() => setSoon((n) => n + 1), 2000)
    return () => clearTimeout(t)
  }, [waiting, load.busy, soon])
  return load
}
/** Every open session as the guard sees it. */
export const useWatched = (turn: string) => useLoad<Watched[]>('/api/watched', `${turn}.${useBeat()}`)
/** What only a person decides: off for so many minutes (`0`: until it is switched on, `null`: on), who goes first, a few more calls. */
export const guardOwn = (body: { what: 'off'; minutes: number | null } | { what: 'first'; session: string | null } | { what: 'pass'; session: string; calls: number }) => call<unknown>('/api/guard-own', body)
export const askWeek = () => call<unknown>('/api/guard-ask', {})
export const wakeRun = (session: string) => call<unknown>('/api/guard-wake', { session })
/** What every session used in so many hours. */
export function useSpent(hours: string): Load<Spent> {
  const beat = useBeat()
  const [soon, setSoon] = useState(0)
  const load = useLoad<Spent>(`/api/spend?${hours}`, `${beat}.${soon}`)
  const reading = load.data?.read_at === 0
  useEffect(() => {
    if (!reading || load.busy) return
    const t = setTimeout(() => setSoon((n) => n + 1), 1500)
    return () => clearTimeout(t)
  }, [reading, load.busy, soon])
  return load
}

/** Not more often than this, or a busy computer would only read logs. */
const REST = 60_000
/** Calls `changed` when a session began or a file that decides what loads is another one. It says whether it could act
 *  on it; if not, it is called again. */
export function usePulse(changed: () => boolean): void {
  const then = useRef(changed)
  then.current = changed
  useEffect(() => {
    let [seen, last]: [number | null, number] = [null, Date.now()]
    const look = () => {
      if (document.hidden) return
      call<{ stamp: number }>('/api/pulse').then(({ stamp }) => {
        // The first stamp is only where this window comes in.
        if (seen === null) { seen = stamp; return }
        if (stamp === seen || Date.now() - last < REST) return
        if (!then.current()) return
        seen = stamp
        last = Date.now()
      }).catch(() => {})
    }
    look()
    const t = setInterval(look, BEAT)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [])
}
