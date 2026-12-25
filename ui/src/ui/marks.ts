/** Where the signs of a list stand, measured again whenever the list changes its size. */
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'

export interface Marks { h: number; at: { x: number; y: number }[] }
/** `turn` changes with the lines, so that new ones are measured too. */
export function useMarks<T extends HTMLElement>(turn: unknown): [RefObject<T | null>, Marks] {
  const root = useRef<T>(null)
  const [marks, setMarks] = useState<Marks>({ h: 0, at: [] })
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const measure = () => {
      const all = el.getBoundingClientRect()
      setMarks({ h: el.clientHeight, at: [...el.querySelectorAll('.mark')].map((m) => { const r = m.getBoundingClientRect(); return { x: r.left - all.left + r.width / 2, y: r.top - all.top + r.height / 2 } }) })
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [turn])
  return [root, marks]
}
