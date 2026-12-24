/** What only the desktop app has: no address and no key, and a window without a bar above it. */
interface Win { startDragging(): Promise<void>; toggleMaximize(): Promise<void>; isFullscreen(): Promise<boolean>; onResized(then: () => void): Promise<() => void> }
interface Tauri { core: { invoke<T>(command: string, args: Record<string, unknown>): Promise<T> }; window: { getCurrentWindow(): Win } }
const tauri = (window as { __TAURI__?: Tauri }).__TAURI__

/** Asks the engine inside the app. `null` in a browser, where it is asked over the network of this computer. */
export const ask = tauri ? <T,>(path: string, body?: unknown) => tauri.core.invoke<T>('call', { path, body: body ?? null }) : null

export const copy = (text: string): Promise<void> => (tauri ? tauri.core.invoke('copy', { text }) : navigator.clipboard.writeText(text))

const PRESSED = 'button, input, textarea, a, [role=slider], [role=dialog], [role=listbox], .wt-menu'
/** How far down the empty top of the window moves it. */
const GRIP = 48

export function settleIn(): void {
  if (!tauri) return
  const [win, page] = [tauri.window.getCurrentWindow(), document.documentElement]
  page.classList.add('desktop')
  // Only a text has something to offer there.
  addEventListener('contextmenu', (e) => { if (!(e.target as Element).closest('input, textarea, code') && !getSelection()?.toString()) e.preventDefault() })
  if (!navigator.userAgent.includes('Mac')) return
  page.classList.add('mac')
  const full = () => { void win.isFullscreen().then((is) => page.classList.toggle('full', is)) }
  full()
  void win.onResized(full)
  addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.clientY > GRIP || (e.target as Element).closest(PRESSED)) return
    e.preventDefault()
    void (e.detail === 2 ? win.toggleMaximize() : win.startDragging())
  })
}
