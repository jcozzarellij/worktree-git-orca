// Tells the worker this panel is shown, so the Source Control shortcut can
// hide it instead of showing it again (see src/toggle.ts). The worker holds
// each `panel.presence` request while the page lives; Orca closes the page
// when the panel is hidden, which ends the request. Ask again right away when
// the worker lets one go, and after a pause when it fails (worker restarting).
const RETRY_MS = 1000

export function reportPresence(): void {
  void (async () => {
    for (;;) {
      try {
        await orca.plugin.request('panel.presence', {}, { timeoutMs: 60_000 })
      } catch {
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      }
    }
  })()
}
