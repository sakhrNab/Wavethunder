/** A button that shows what it will do, in red and green, while the pointer or the keyboard rests on it. */
import { type ReactNode, useState } from 'react'
import { Button, type IconName } from './controls'

export function Peek({ icon, label, disabled, onClick, what }: { icon: IconName; label: string; disabled: boolean; onClick: () => void; what: () => ReactNode }) {
  const [open, setOpen] = useState(false)
  const show = open && !disabled
  return (
    <span className="wt-peek" onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)} onFocus={(e) => setOpen(e.target.matches(':focus-visible'))} onBlur={() => setOpen(false)}>
      <Button icon={icon} disabled={disabled} onClick={() => { setOpen(false); onClick() }}>{label}</Button>
      {show && <div className="wt-menu above" role="status">{what()}</div>}
    </span>
  )
}
