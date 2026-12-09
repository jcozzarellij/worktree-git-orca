// Tells the worker this panel is shown, so the Source Control shortcut can
// hide it instead of showing it again (see src/toggle.ts). While the page is
// visible it keeps a `panel.presence` request open; the worker lets each one
// go after a few seconds and the page asks again. When the page is hidden
// (another sidebar tab, sidebar closed, page closing) it drops its request
// and says so with `panel.presence { visible: false }`, so the shortcut shows
// this panel instead of hiding Orca's own Source Control view.
const RETRY_MS = 1000

const isVisible = () => document.visibilityState === 'visible'

export function reportPresence(): void {
  let current: AbortController | null = null
  let running = false

  async function hold(): Promise<void> {
    if (running) return
    running = true
    try {
      while (isVisible()) {
        current = new AbortController()
        try {
          await orca.plugin.request('panel.presence', {}, { timeoutMs: 60_000, signal: current.signal })
        } catch {
          if (!isVisible()) break
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
        }
      }
    } finally {
      current = null
      running = false
    }
  }

  function hidden(): void {
    current?.abort()
    orca.plugin.request('panel.presence', { visible: false }).catch(() => undefined)
  }

  document.addEventListener('visibilitychange', () => (isVisible() ? void hold() : hidden()))
  window.addEventListener('pagehide', hidden)
  void hold()
}
