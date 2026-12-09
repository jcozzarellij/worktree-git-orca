# Testing the plugin

The only seam is the worker handlers, exercised over real temp git repos; the only fakes are `claude` (`setClaudeExecutor`) and the `orca` CLI (`setOrcaCliRunner` in `plugin/src/orca-cli.ts`), each with one test that runs the real executor against a stand-in script. Reuse `plugin/test/helpers.ts` (`makeRepo`, `makeWorktree`, `makeBareRemote`, `cloneRemote`, `tempDir` with spaces and ñ, `mountOn`). Pure panel logic lives in `plugin/src/shared/*.ts` with sibling `*.test.ts`; the html panel itself has no automated tests (see `manual-qa.md`).

Run everything with `npm run check` from the repo root.

## Discovery and runner

- `orca plugin test [dir] [--json]` (dir defaults to cwd). Runs every `*.test.ts`, `*.test.tsx`, `*.test.mts`, `*.test.js`, `*.test.jsx`, `*.test.mjs` under the folder, at any depth, **skipping `node_modules`, `.orca`, `dist` and dot-folders**. 
- Runner: Node's built-in `node:test` (or the plugin's own vitest if installed in node_modules; not our case). Uses the `node` on PATH when it is >= 20.6 (here v24.22.3, `"node": "system"` in JSON), else the Node built into Orca. No config.
- `orca` and `orca/testing` resolve to the files this Orca ships. Plugin sources are transpiled and imported exactly as Orca loads them (`.ts` with relative imports, `./x` -> `x.ts`, `./x.ts` also allowed).
- NOT sandboxed: tests run with your full user access and your shell's environment. The worker's filtered env is NOT applied: `GIT_TERMINAL_PROMPT` was `null` inside the test (122 env vars). Set `GIT_TERMINAL_PROMPT=0` (and any other env) explicitly in the git spawn code so tests match prod.
- Exit code = runner's (0 when all pass). `--json`: runner output to stderr, one object to stdout:
  ```json
  { "ok": true, "result": { "runner": "node", "code": 0, "node": "system",
    "files": ["panel/tree.test.ts", "src/caps.test.ts", "src/worker.test.ts"] } }
  ```
  On failure the plain output ends with `Plugin tests failed (node exited with 1).` (error code `plugin_tests_failed`).
- Doesn't need the Orca app running.

## Test API

Either plain Node:
```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
```
or `orca/testing`, which re-exports `test`, `describe`, `beforeEach`, `afterEach` (from `node:test`) and a strict `assert` (`ok`, `equal`, `notEqual`, `deepEqual`, `notDeepEqual`, `match`, `throws`, `rejects`, `fail`), so tests type-check without `@types/node`. Both styles verified. You can also import `node:child_process`, `node:fs`, `node:os`, `node:path` in tests (verified).

Worker-related exports of `orca/testing` (full typings: `.orca/types/orca-testing/index.d.ts`):

```ts
mockHost(options?: {
  capabilities?: readonly string[]          // default: manifest's capabilities
  results?: Record<string, unknown | ((params) => unknown)>  // per host method; fn may throw hostError(code)
  requests?: MockRequests                   // stands in for the worker (panel tests)
  storage?: Record<string, JsonValue>
  settings?: Record<string, JsonValue>
  secrets?: Record<string, string>
}): MockHost  // .calls, .refusals, .callsOf(method), .respond(method, result), .data()

hostError(code: string, message?: string, retryAfterMs?: number): HostError

mountWorker(module, { host?, events?, commands?, hooks? }): Promise<TestWorker>
// TestWorker: .host .logs .refusals .posts
//   .request(name, input?, { panel? })   -> what orca.panels.handle returns
//   .command(commandId, args?)           -> what the registered command returns
//   .emit(event, payload)                -> worker events (must be in contributes.events)
//   .deactivate()
```

`mountWorker` calls the module's default-exported `activate(orca)` with a worker `orca` backed by the mock host. A command id not listed in `contributes.commands` fails activation.

Mock host behaviour (verified):
- A method with no configured result rejects with `unavailable` and message `the test configured no result for editor.open`. Configure with `results: { 'editor.open': { opened: true } }` or `host.respond('editor.open', { opened: true })`.
- Capability enforcement is real: with `capabilities: ['workspace:read']`, `editor.open` rejects `capability_denied` (`editor.open needs the workspace:write capability`) and is recorded in `worker.refusals`. Assert `worker.refusals` is `[]` in normal tests.
- Settings start EMPTY: `orca.settings.get()` returned `{}` even though the manifest declares defaults. Seed with `mockHost({ settings: {...} })`. (In real Orca, declared settings read as their defaults.)
- Errors thrown by a handler with `e.code = 'conflict'` reach `request()` rejections with `code === 'conflict'`; an unknown handler name rejects with `code === 'unknown_method'`.
- `host.calls` records every call in order, e.g. `['workspace.readContext', 'workspace.list', 'settings.get']`.
- `worker.logs` holds `orca.log` lines.

Panel side: `mount()` / `defineCheck` / `orca plugin check` rendering only apply to `ui: "components"` panels. For an html panel `orca plugin check` prints `No components panels or custom editors to check.` So html-panel logic must be tested as pure modules (tree building, selection state, keyboard reducer) imported from a `*.test.ts`, without DOM. There is no DOM in the test runner (no jsdom). `mockEditorHost` installs a `globalThis.orca` but only for custom editors.
