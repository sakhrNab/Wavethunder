import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Change, Ref, Report, Setup, State, TimelineData } from './model'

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

/** Keeps the last answer on screen while a new one is on its way. `null` path means nothing to load. */
function useLoad<T>(path: string, version: number | string): Load<T> {
  const [tries, setTries] = useState(0)
  const turn = `${version}.${tries}`
  const [got, setGot] = useState<{ path: string; turn: string; data: T | null; error: string }>({ path: '', turn: '', data: null, error: '' })
  useEffect(() => {
    const stop = new AbortController()
    call<T>(path, undefined, stop.signal)
      .then((data) => setGot({ path, turn, data, error: '' }))
      .catch((e: unknown) => { if (!stop.signal.aborted) setGot((g) => ({ path, turn, data: g.path === path ? g.data : null, error: (e as Error).message })) })
    return () => stop.abort()
  }, [path, turn])
  const retry = useCallback(() => setTries((t) => t + 1), [])
  return { data: got.path === path ? got.data : null, error: got.error, busy: got.path !== path || got.turn !== turn, retry }
}

export function useReport(): [Load<Report>, () => void] {
  const [turn, setTurn] = useState(0)
  return [useLoad<Report>('/api/report', turn), useCallback(() => setTurn((t) => t + 1), [])]
}
/** `version` changes when files may have changed, so the setup is read again. */
export const useSetup = (id: string, version: number) => useLoad<Setup>(`/api/setup?${id}`, version)
export const useTimeline = (version: number) => useLoad<TimelineData>('/api/timeline', version)

/** One session that is open right now. */
export interface Running { id: string; project: string | null; name: string; busy: boolean; started_at: number }
const BEAT = 15_000
/** Asked again every quarter minute while the window is looked at. The list only changes when something in it did. */
export function useRunning(version: number): readonly Running[] {
  const [beat, setBeat] = useState(0)
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) setBeat((n) => n + 1) }, BEAT)
    return () => clearInterval(t)
  }, [])
  const text = JSON.stringify(useLoad<Running[]>('/api/running', `${version}b${beat}`).data ?? [])
  return useMemo(() => JSON.parse(text) as Running[], [text])
}
