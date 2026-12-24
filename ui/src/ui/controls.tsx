/** The only place controls are designed. A screen passes logic (label, action, state), never a look. */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import './controls.css'

const PATHS = {
  chevron: 'M6 9l6 6 6-6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  undo: 'M9 5L4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3',
  redo: 'M15 5l5 5-5 5M20 10H10a5 5 0 0 0 0 10h3',
  edit: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
  close: 'M6 6l12 12M18 6L6 18',
  bolt: 'M13 2L5 13.5h6L10 22l9-12.5h-6.5z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16.2 16.2L21 21',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
} as const
export type IconName = keyof typeof PATHS

export const Icon = ({ name, size = 16 }: { name: IconName; size?: number }) => (
  <svg className="wt-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

interface ButtonProps {
  children?: ReactNode
  icon?: IconName
  /** Needed when there is no visible text. */
  label?: string
  variant?: 'primary' | 'quiet'
  disabled?: boolean
  expanded?: boolean
  onClick: () => void
}
export const Button = ({ children, icon, label, variant = 'quiet', disabled, expanded, onClick }: ButtonProps) => (
  <button type="button" className={`wt-button ${variant}${children ? '' : ' only-icon'}`} aria-label={label} aria-expanded={expanded} disabled={disabled} onClick={onClick}>
    {icon && <Icon name={icon} />}
    {children}
  </button>
)

/** `follows` draws the switch hollow: it shows what applies, but nothing is set here. */
interface SwitchProps { on: boolean; follows?: boolean; label: string; onChange: (on: boolean) => void; onPreview?: (showing: boolean) => void }
export const Switch = ({ on, follows, label, onChange, onPreview }: SwitchProps) => (
  <button
    type="button" role="switch" aria-checked={on} aria-label={label} className={`wt-switch${follows ? ' follows' : ''}`}
    onClick={() => onChange(!on)}
    onPointerEnter={() => onPreview?.(true)} onPointerLeave={() => onPreview?.(false)}
    onFocus={() => onPreview?.(true)} onBlur={() => onPreview?.(false)}
  >
    <span className="wt-switch-track"><span className="wt-switch-knob" /></span>
    <span className="wt-switch-word">{on ? 'On' : 'Off'}</span>
  </button>
)

/** The switch without its word, for a dense board. The cell around it is the button. */
export const Mini = ({ on }: { on: boolean }) => <span className={`wt-mini${on ? ' on' : ''}`} aria-hidden="true"><i /></span>

export interface MenuItem { label: string; note: string; disabled?: boolean; onPick: () => void }
/** A button that opens a short list of actions. */
export function Menu({ label, title, items }: { label: string; title: string; items: readonly MenuItem[] }) {
  const [open, setOpen] = useState(false)
  const [close] = useState(() => () => setOpen(false))
  const root = useDismiss(open, close)
  return (
    <div className="wt-picker" ref={root}>
      <Button expanded={open} onClick={() => setOpen(!open)}>{label}</Button>
      {open && (
        <div className="wt-menu to-left" role="menu" aria-label={title}>
          <p className="wt-menu-title">{title}</p>
          <div className="wt-options">
            {items.map((i) => <button key={i.label} type="button" role="menuitem" disabled={i.disabled} onClick={() => { close(); i.onPick() }}><span className="wt-option-text"><b>{i.label}</b><small>{i.note}</small></span></button>)}
          </div>
        </div>
      )}
    </div>
  )
}

/** `Fixed` is Claude Code itself; `No switch` is something only another app can turn off. */
export const Locked = ({ label = 'Fixed' }: { label?: 'Fixed' | 'No switch' }) => <span className="wt-locked"><Icon name="lock" size={14} />{label}</span>

/** `quiet` is for filters and tabs; yellow stays for the page you are on. */
interface SegmentedProps<T extends string> { quiet?: boolean; label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }
export const Segmented = <T extends string>({ quiet, label, value, options, onChange }: SegmentedProps<T>) => (
  <div className={quiet ? 'wt-segmented quiet' : 'wt-segmented'} role="group" aria-label={label}>
    {options.map((o) => (
      <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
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

interface PickerProps { label: string; value: string; options: readonly Option[]; onChange: (v: string) => void }

export function Picker({ label, value, options, onChange }: PickerProps) {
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
  return (
    <div className="wt-picker" ref={root} onKeyDown={open ? move : undefined}>
      <button ref={trigger} type="button" className="wt-picker-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${options.find((o) => o.value === value)?.label ?? ''}`} onClick={() => (open ? close() : setOpen(true))}>
        <span>{options.find((o) => o.value === value)?.label}</span>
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
