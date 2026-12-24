import { useCallback, useEffect, useState } from 'react'
import type { Report } from './model'

/** The key arrives after '#', is kept for this tab only, and is removed from the address bar. */
function key(): string {
  const fromUrl = location.hash.slice(1)
  if (/^[0-9a-f]{48}$/.test(fromUrl)) {
    sessionStorage.setItem('wt-key', fromUrl)
    history.replaceState(null, '', location.pathname)
  }
  return sessionStorage.getItem('wt-key') ?? ''
}

export type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; report: Report }

export function useReport(): [Load, () => void] {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    fetch('/api/report', { headers: { 'X-Wavethunder-Key': key() }, signal: stop.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 403 ? 'Open the full address shown in the terminal.' : 'The scan did not finish.')
        setLoad({ state: 'ready', report: (await r.json()) as Report })
      })
      .catch((e: unknown) => {
        if (!stop.signal.aborted) setLoad({ state: 'error', message: e instanceof TypeError ? 'Wavethunder is not running any more. Start it again in the terminal.' : (e as Error).message })
      })
    return () => stop.abort()
  }, [turn])
  const again = useCallback(() => { setLoad({ state: 'loading' }); setTurn((t) => t + 1) }, [])
  return [load, again]
}
