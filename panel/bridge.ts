// What every panel module gets from the panel shell (app.ts): requests to the
// worker for the workspace the panel shows, toasts and a status refresh. Plus
// the texts they all use for failures and counts.
import type { JsonValue } from 'orca/host'

export type ToastKind = '' | 'ok' | 'err'

/** A button in a toast, e.g. "Push" to retry a push that failed. */
export type ToastAction = { label: string; run: () => void }

/** A request's input: JSON fields; optional ones may be left undefined. */
export type RequestInput = { [key: string]: JsonValue | undefined }

export type PanelBridge = {
  /** Typed plugin.request: the worker's handlers answer with the shapes in protocol.ts. */
  request: <T>(name: string, input?: RequestInput, options?: { timeoutMs?: number }) => Promise<T>
  /** Workspace the panel shows, added to every request. */
  wsInput: () => { workspaceId?: string }
  /** A toast; one with the `key` of a shown toast replaces it ("Generando…" → "Mensaje generado"). */
  toast: (text: string, kind?: ToastKind, action?: ToastAction, key?: string) => void
  /** Reads the status again and redraws the tree. */
  refresh: () => Promise<void>
}

export async function request<T>(name: string, input: RequestInput = {}, options?: { timeoutMs?: number }): Promise<T> {
  // Orca refuses an undefined field (invalid_params: "Invalid input"), so drop them here, as JSON would.
  const fields = Object.entries(input).filter(([, v]) => v !== undefined)
  return (await orca.plugin.request(name, Object.fromEntries(fields) as JsonValue, options)) as T
}

/** A request that failed in the bridge (timeout, worker crashed), as a toast or notice says it. */
export function failureText(err: unknown): string {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; message?: unknown }
  const code = typeof e.code === 'string' ? e.code : 'error'
  const message = typeof e.message === 'string' ? e.message : String(err)
  return `El worker no respondió (${code}): ${message}`
}

/** A failed result's error, followed by the git command that failed when there is one. */
export function failureMessage(res: { error: string; command?: string }): string {
  return res.command ? `${res.error}\n${res.command}` : res.error
}

/** "1 archivo", "2 archivos". */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
