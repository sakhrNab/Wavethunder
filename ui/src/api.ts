import { useCallback, useEffect, useState } from 'react'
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

export type Load<T> = { data: T | null; error: string; busy: boolean }

/** Keeps the last answer on screen while a new one is on its way. `null` path means nothing to load. */
function useLoad<T>(path: string, turn: number): Load<T> {
  const [got, setGot] = useState<{ path: string; turn: number; data: T | null; error: string }>({ path: '', turn: -1, data: null, error: '' })
  useEffect(() => {
    const stop = new AbortController()
    call<T>(path, undefined, stop.signal)
      .then((data) => setGot({ path, turn, data, error: '' }))
      .catch((e: unknown) => { if (!stop.signal.aborted) setGot((g) => ({ path, turn, data: g.path === path ? g.data : null, error: (e as Error).message })) })
    return () => stop.abort()
  }, [path, turn])
  return { data: got.path === path ? got.data : null, error: got.error, busy: got.path !== path || got.turn !== turn }
}

export function useReport(): [Load<Report>, () => void] {
  const [turn, setTurn] = useState(0)
  return [useLoad<Report>('/api/report', turn), useCallback(() => setTurn((t) => t + 1), [])]
}
/** `version` changes when files may have changed, so the setup is read again. */
export const useSetup = (id: string, version: number) => useLoad<Setup>(`/api/setup?${id}`, version)
export const useTimeline = (version: number) => useLoad<TimelineData>('/api/timeline', version)
