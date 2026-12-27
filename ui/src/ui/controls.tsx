/** The only place controls are designed. A screen passes logic (label, action, state), never a look. */
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import './controls.css'

const PATHS = {
  chevron: 'M6 9l6 6 6-6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  undo: 'M9 5L4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3',
  redo: 'M15 5l5 5-5 5M20 10H10a5 5 0 0 0 0 10h3',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
  close: 'M6 6l12 12M18 6L6 18',
  bolt: 'M13 2L5 13.5h6L10 22l9-12.5h-6.5z',
  less: 'M6 15l6-6 6 6',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16.2 16.2L21 21',
  right: 'M9 6l6 6-6 6',
  skill: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z',
  agent: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20c.8-3.6 3.6-5.5 7.5-5.5s6.7 1.9 7.5 5.5',
  plugin: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  connector: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  tool: 'M20.500 7.300a4.700 4.700 0 0 1-6.300 5.600l-6.500 6.500a2.050 2.050 0 0 1-2.900-2.900l6.500-6.500a4.700 4.700 0 0 1 5.600-6.300L14 6.600l.6 2.800 2.800.6z',
  instructions: 'M6 3h8l4 4v14H6zM9.5 12h5M9.5 16h5',
  memory: 'M7 4h10v16l-5-3.8L7 20z',
  hook: 'M15 3v11.5a4.5 4.5 0 0 1-9 0V12l3 2.5M12.5 3h5',
  session: 'M5 20v-7M10 20V6M15 20v-9M20 20V9',
  limit: 'M19 4v16M4 7h11M4 12h8M4 17h11',
  guard: 'M12 3l7.5 2.8v5.400c0 4.600-3 8.300-7.500 9.800-4.500-1.500-7.500-5.200-7.500-9.800V5.800z',
  spend: 'M12 3.500c3.600 4 6 7 6 10.200a6 6 0 0 1-12 0c0-3.200 2.400-6.200 6-10.200zM9.200 14a2.900 2.900 0 0 0 2.800 2.900',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  board: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  news: 'M18 9a6 6 0 1 0-12 0c0 6-2.500 7-2.500 7h17S18 15 18 9M10 20a2.300 2.300 0 0 0 4 0',
  advice: 'M9 18h6M10 21h4M12 3a6.500 6.500 0 0 0-3.800 11.800c.6.5.8 1 .8 1.700h6c0-.7.2-1.200.8-1.700A6.500 6.500 0 0 0 12 3z',
  left: 'M15 6l-6 6 6 6',
  timeline: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2',
} as const
export type IconName = keyof typeof PATHS

export const Icon = ({ name, size = 16 }: { name: IconName; size?: number }) => (
  <svg className={`wt-icon${name === 'bolt' ? ' solid' : ''}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

/** A technical name that may break after its own signs, never in the middle of a word. */
export const Name = ({ children }: { children: string }) => <>{children.split(/(?<=[/_.:-])/).map((x, i) => <Fragment key={i}>{i > 0 && <wbr />}{x}</Fragment>)}</>

/** Follows the width of the window, for layouts that change what is shown and not only where. */
export function useWide(query: string): boolean {
  const [wide, setWide] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query)
    const change = () => setWide(m.matches)
    m.addEventListener('change', change)
    return () => m.removeEventListener('change', change)
  }, [query])
  return wide
}

interface ButtonProps {
  children?: ReactNode
  icon?: IconName
  /** Needed when there is no visible text. It is also shown while pointing at the button. */
  label?: string
  /** `primary` is the one main action. `bare` has no box until pointed at, for a button in every row. */
  variant?: 'primary' | 'quiet' | 'bare'
  disabled?: boolean
  expanded?: boolean
  onClick: () => void
}
export const Button = ({ children, icon, label, variant = 'quiet', disabled, expanded, onClick }: ButtonProps) => (
  <button type="button" className={`wt-button ${variant}${children ? '' : ' only-icon'}`} aria-label={label} data-tip={children ? undefined : label} aria-expanded={expanded} disabled={disabled} onClick={onClick}>
    {icon && <Icon name={icon} />}
    {children}
  </button>
)

/** What a button without words does. One layer above everything, kept inside the window, so no edge cuts it off. */
export function Hints() {
  const [at, setAt] = useState<{ text: string; box: DOMRect } | null>(null)
  const own = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const hide = () => setAt(null)
    const show = (e: Event) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tip]') : null
      if (!el || (e.type === 'focusin' && !el.matches(':focus-visible'))) return hide()
      setAt({ text: el.dataset.tip!, box: el.getBoundingClientRect() })
    }
    const on = [['pointerover', show], ['focusin', show], ['focusout', hide], ['pointerdown', hide], ['scroll', hide]] as const
    for (const [type, f] of on) document.addEventListener(type, f, true)
    return () => { for (const [type, f] of on) document.removeEventListener(type, f, true) }
  }, [])
  useLayoutEffect(() => {
    const el = own.current
    if (!el || !at) return
    const { box } = at
    el.style.left = `${Math.min(innerWidth - el.offsetWidth - 8, Math.max(8, box.left + box.width / 2 - el.offsetWidth / 2))}px`
    el.style.top = `${box.top - el.offsetHeight - 8 < 8 ? box.bottom + 8 : box.top - el.offsetHeight - 8}px`
  }, [at])
  return at && <div className="wt-hint" ref={own} aria-hidden="true">{at.text}</div>
}

/** `mixed`: on in some of the places it stands for. `bare` leaves the word out where a column says it. */
interface SwitchProps { on: boolean; mixed?: boolean; bare?: boolean; label: string; onChange: (on: boolean) => void; onPreview?: (showing: boolean) => void }
export const Switch = ({ on, mixed, bare, label, onChange, onPreview }: SwitchProps) => (
  <button
    type="button" role={mixed ? 'checkbox' : 'switch'} aria-checked={mixed ? 'mixed' : on} aria-label={label} className="wt-switch"
    onClick={() => onChange(!on)}
    onPointerEnter={() => onPreview?.(true)} onPointerLeave={() => onPreview?.(false)}
    onFocus={() => onPreview?.(true)} onBlur={() => onPreview?.(false)}
  >
    <span className="wt-switch-track"><span className="wt-switch-knob" /></span>
    {!bare && <span className="wt-switch-word">{mixed ? 'Some' : on ? 'On' : 'Off'}</span>}
  </button>
)

export interface MenuItem { label: string; note: string; disabled?: boolean; onPick: () => void }
/** A button that opens a short list of actions, above it. */
export function Menu({ label, icon, title, items }: { label: string; icon?: IconName; title: string; items: readonly MenuItem[] }) {
  const [open, setOpen] = useState(false)
  const [close] = useState(() => () => setOpen(false))
  const root = useDismiss(open, close)
  return (
    <div className="wt-picker" ref={root}>
      <Button {...(icon ? { icon } : {})} expanded={open} onClick={() => setOpen(!open)}>{label}</Button>
      {open && (
        <div className="wt-menu above" role="menu" aria-label={title}>
          <p className="wt-menu-title">{title}</p>
          <div className="wt-options">
            {items.map((i) => <button key={i.label} type="button" role="menuitem" disabled={i.disabled} onClick={() => { close(); i.onPick() }}><span className="wt-option-text"><b>{i.label}</b><small>{i.note}</small></span></button>)}
          </div>
        </div>
      )}
    </div>
  )
}

/** `Has to stay` is Claude Code itself; `No switch` is something only another app can turn off. */
export const Locked = ({ label = 'No switch', bare }: { label?: 'Has to stay' | 'No switch'; /** Only the sign, where a column says the rest. */ bare?: boolean }) => <span className="wt-locked" title={bare ? label : undefined}><Icon name="lock" size={14} />{bare ? <span className="unseen">{label}</span> : label}</span>

interface SegmentedProps<T extends string> { label: string; value: T; options: readonly { value: T; label: string; count?: number; dot?: string }[]; onChange: (v: T) => void }
export const Segmented = <T extends string>({ label, value, options, onChange }: SegmentedProps<T>) => (
  <div className="wt-segmented" role="group" aria-label={label}>
    {options.map((o) => (
      <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.dot && <i className={`wt-dot ${o.dot}`} />}{o.label}{o.count !== undefined && <span>{o.count}</span>}</button>
    ))}
  </div>
)

/** Closes on Escape and on a press outside. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const press = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', press)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', press)
      document.removeEventListener('keydown', key)
    }
  }, [open, close])
  return ref
}

export interface Option { value: string; label: string; note?: string; value2?: string }
interface SearchProps { value: string; label: string; onChange: (v: string) => void; autoFocus?: boolean; controls?: string }
export const Search = ({ value, label, onChange, autoFocus, controls }: SearchProps) => (
  <label className="wt-search"><Icon name="search" /><input autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} aria-controls={controls} /></label>
)

/** `under` is a second line in the closed picker, `over` a line above its value. */
interface PickerProps { label: string; value: string; options: readonly Option[]; under?: string; over?: string; onChange: (v: string) => void }
export function Picker({ label, value, options, under, over, onChange }: PickerProps) {
  const thing = label.toLowerCase()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const [close] = useState(() => () => { setOpen(false); setQuery('') })
  const root = useDismiss(open, close)
  const id = useId()
  const q = query.trim().toLowerCase()
  const shown = options.filter((o) => !q || `${o.label} ${o.note ?? ''}`.toLowerCase().includes(q))
  const pick = (v: string) => { onChange(v); close(); trigger.current?.focus() }
  const move = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && shown[0]) return pick(shown[0].value)
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = [...(root.current?.querySelectorAll<HTMLElement>('input, [role=option]') ?? [])]
    all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }
  const now = options.find((o) => o.value === value)?.label
  return (
    <div className="wt-picker" ref={root} onKeyDown={open ? move : undefined}>
      <button ref={trigger} type="button" className="wt-picker-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${now ?? ''}`} onClick={() => (open ? close() : setOpen(true))}>
        <span className="wt-option-text">{over && <small>{over}</small>}<b>{now}</b>{under && <small>{under}</small>}</span>
        <Icon name="chevron" />
      </button>
      {open && (
        <div className="wt-menu">
          <Search autoFocus value={query} onChange={setQuery} label={`Find ${/^[aeiou]/.test(thing) ? 'an' : 'a'} ${thing}`} controls={id} />
          <div role="listbox" id={id} aria-label={label} className="wt-options">
            {shown.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={o.value === value} onClick={() => pick(o.value)}>
                <span className="wt-option-text"><b>{o.label}</b>{o.note && <small>{o.note}</small>}</span>
                <span className="wt-option-value">{o.value2}</span>
                <span className="wt-option-check">{o.value === value && <Icon name="check" />}</span>
              </button>
            ))}
            {shown.length === 0 && <p>No {thing} matches "{query}".</p>}
          </div>
        </div>
      )}
    </div>
  )
}
