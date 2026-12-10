# Orca plugin API (Orca 1.4.299, host API 1.10)

Reference for `plugin/`. Authority: the typings `npm run types` writes to `plugin/.orca/types/` (read the `.d.ts` first), then Orca's docs in `stablyai/orca` `docs/reference/plugin-*.md`, then Orca's source (paths cited below). Facts marked **verified live** were checked in the running app during spec #1.
---

## 1. Manifest (orca-plugin.json, format 2)

Strict: any unknown key at any level is refused. `engines.orca` must be >= the newest "Since" of every field used.

Working manifest for this project (validated with `orca plugin validate` / `inspect`, exit 0):

```json
{
  "$schema": "https://raw.githubusercontent.com/stablyai/orca/main/docs/schemas/plugins/orca-plugin.v2.schema.json",
  "manifestVersion": 2,
  "id": "changes-panel",
  "name": "Changes",
  "version": "0.1.0",
  "description": "PyCharm-style commit window.",
  "engines": { "orca": ">=1.4.291" },
  "execution": "trusted-worker",
  "pluginApi": 1,
  "main": "src/worker.ts",
  "contributes": {
    "panels": [
      { "id": "changes", "title": "Changes", "icon": "branch", "entry": "panel/index.html", "ui": "html" }
    ],
    "commands": [
      { "id": "changes.toggle", "title": "Changes: show panel", "replaces": "sidebar.sourceControl.toggle" }
    ],
    "settings": [
      { "key": "language", "title": "Language", "type": "string", "default": "es",
        "enum": ["es", "en", "repo"], "enumLabels": ["Español", "English", "Same as repo"] },
      { "key": "template", "title": "Commit instructions", "type": "string", "default": "...", "multiline": true }
    ]
  },
  "capabilities": [
    { "kind": "workspace:read" },
    { "kind": "workspace:write" },
    { "kind": "settings:own" },
    { "kind": "storage:own" }
  ]
}
```

Field notes:
- No `publisher` (deprecated; dev folder loads as `local.<id>`, e.g. `local.changes-panel`).
- `execution: "trusted-worker"` is required by `main`, `contributes.events`, `contributes.hooks` and any command without `action`.
- `main`: `.js/.mjs` or `.ts/.mts` (transpiled, needs engines >=1.4.246). **No `.tsx` worker.**
- Panel fields: `id`, `title`, `icon` (built-in name list: `branch`, `file`, `refresh`, `settings`, ... or `{ path, viewBox?, mode? }` inline SVG path, needs >=1.4.274), `entry`, `ui` (`"html"` default | `"components"`), `whenHidden` (`"close"` default | `"keep"`, needs >=1.4.291).
  - `entry` for html may be an `.html` page **or** a `.ts/.tsx/.mts/.jsx` module; for a module Orca serves a generated page with an empty `<div id="root">`.
- Command fields: `id`, `title`, `when` (`global`|`workspace`), `action` (declarative built-in) **or** `replaces` (built-in action this worker command runs in place of; needs >=1.4.248). Valid action ids: `worktree.history.back|forward`, `sidebar.left.toggle`, `sidebar.sleepingWorkspaces.toggle`, `floatingWorkspace.maximize`, `tab.rename`, `workspace.rename`, `workspace.openBoard`, `view.tasks`, `sidebar.right.toggle`, `sidebar.explorer.toggle`, `sidebar.search.toggle`, `sidebar.sourceControl.toggle`, `sidebar.checks.toggle`, `sidebar.ports.toggle`.
- `contributes.keybindings`: `{ command, key: "Mod+Shift+K", when? }` (global Orca shortcut for a plugin command; not needed for in-panel shortcuts).
- Setting fields: `key`, `title`, `description?`, `type` (`string|number|integer|boolean`), `default?`, `enum?`, `enumLabels?`, `minimum?`, `maximum?`, `maxLength?`, `multiline?`, `placeholder?`. At most 64. Needs `settings:own`. Shown by Orca in Settings under the plugin.
- `contributes.events` (worker only, max 5): `{ "on": "workspace.changed" }` etc. Panels do NOT need this to subscribe with `orca.on`.
- Capabilities used here:
  - `workspace:read`: `workspace.readContext`, `workspace.list`, `project.list`, `terminal.list`, workspace events.
  - `workspace:write`: `editor.open`, `commands.run`, `workspace.open`, `workspace.rename`, `terminal.focus`, `project.setHidden`.
  - `settings:own`, `storage:own` (`secrets:own` not needed).
- Approval: `orca plugin dev load` prints the grants, including the line `Runs "<cmd title>" instead of Orca's own sidebar.sourceControl.toggle (switch it back on the plugin's page)`. Changing commands/shortcuts or adding capabilities needs a new approval; code edits in a dev folder do not.
- Limits: plugin folder <= 2000 files / 50 MiB; each transpiled `.ts` <= 1 MiB and <= 2 s transpile; panel entry <= 10 MiB.

## 2. Worker (`main`)

```ts
import type { OrcaWorkerApi } from 'orca/worker'   // MUST be `import type`; a value import fails at start

export default function activate(orca: OrcaWorkerApi): void | Promise<void> {   // DEFAULT export only
  orca.panels.handle('status', async (input, { panel, signal }) => { /* JSON in, JSON out */ })
  orca.commands.register('changes.toggle', async (args, { signal }) => { /* ... */ })
}
export async function deactivate() {}   // optional, awaited <= 2 s
```

`OrcaWorkerApi` (from `orca-worker/index.d.ts`):
- `api: { major, minor }`
- `host.call(method, params?, { signal }?)`, `host.has(method)` (sync)
- `commands.register(id, (args, { signal }) => unknown): Disposable` (string result shown as-is). Registering an id not in `contributes.commands` fails activation.
- `events.on(event, handler)` (only events in `contributes.events`)
- `hooks.on(...)` (not needed)
- `panels.handle(name, (input, { panel: { id, surface, contributionId }, signal }) => output)`; `panels.post(event, payload, { panel? })` (fire-and-forget, <= 256 KiB, 200 / 10 s)
- `storage` (`get/set/delete/keys/onDidChange`), `settings` (`get()` all, `get(key)`, `set`, `onDidChange`), `secrets`
- `grantedCapabilities: readonly string[]`
- `log(message)` -> `orca plugin logs <key>` / `dev watch`

Handler errors: throw an Error with `.code` set to a host error code (`invalid_params`, `conflict`, `not_permitted`, ...) and the panel gets that code + message; any other throw reaches the panel as `action_failed`. Verified in tests: `e.code = 'conflict'` arrives as `conflict`. Per the spec, prefer returning `{ ok: false, error, command }` result objects for git failures rather than throwing.

Request limits: input <= 64 KiB, answer <= 1 MiB (diffs for huge files must be trimmed). Default timeout 30 s, max 120 s (`timeoutMs` option on the panel side; handler `signal` aborts on timeout or panel close).

Lifecycle: worker starts on the first `plugin.request` / command / event, may be stopped when idle, restarts on save in a dev folder (in-memory state lost; keep state on disk). An unhandled rejection ends the worker: catch everything.

Environment (docs, plugin-authoring.md): filtered env. Kept: `PATH`, `HOME`, `USER/LOGNAME/USERNAME`, locale, temp vars, `XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS`, `SSH_AUTH_SOCK`, `ORCA_USER_DATA_PATH`, and on Windows `APPDATA`, `LOCALAPPDATA`. `GIT_TERMINAL_PROMPT=0` is set. TLS vars pass through. It runs as the user (not a sandbox). Note `orca plugin test` does NOT apply this filter (tests run in your shell env), so set `GIT_TERMINAL_PROMPT=0` explicitly in git spawns to make tests and prod behave the same.

Node: the worker runs on Orca's Node (v24.23.0, verified live); `orca plugin test` uses the `node` on PATH.

`child_process` works (verified in `orca plugin test`, which loads the worker "as Orca's worker host loads it"): `execFile('git', [...])` ran `git --version` and `git status --porcelain=v2 -z` in a temp repo whose path contains spaces and `ñ`; output had `año con espacio.txt` intact with `core.quotepath=false`. **Windows gotcha (verified live, cost a bug in #12):** inside the worker, `execFile('orca', ...)` fails with `spawn orca ENOENT` because the CLI is `resources\\bin\\orca.cmd`, and Node cannot start `.cmd` files directly (ENOENT/EINVAL). Start every CLI other than git through `processExecutor()` in `plugin/src/claude.ts`, which falls back to `cmd.exe`; `npm run check:spawn` enforces it. `plugin/src/toggle.ts` (`orcaCliCandidates`) shows how to find `orca.cmd`.

### Transpile / import rules (worker)
- ES module. `.ts`/`.mts` transpiled at load (types stripped, lines kept). Enums and parameter properties work. No JSX. `const enum` across files and `export =` unsupported (isolatedModules).
- Relative imports: `./util`, `./util.js`, `./util.ts` all find `util.ts`; `./store` finds `store/index.ts`.
- `node:` builtins and packages resolve as Node does (no node_modules here, so builtins only).
- `orca/worker` is types only.

## 3. Panel (html, isolated frame)

Global `orca` (`window.orca`, type `OrcaFrameApi` from `orca/frame`), defined before any plugin script:
- `orca.api`, `orca.locale` (Orca UI language, BCP-47; `navigator.language` follows the OS)
- `orca.host.call(method, params?, { signal }?)`, `orca.host.has(method)`; panels can call only methods whose surfaces list `panel`: `workspace.readContext`, `notifications.show`, storage/settings/secrets methods, `shell.openExternal`, `files.saveAs`, `plugin.request`, `agents.list`, `events.subscribe`, `editor.readTypography`. **`workspace.list`, `editor.open`, `commands.run` are worker-only** (`not_permitted` from a panel).
- `orca.plugin.request(name, input?, { timeoutMs?, signal? })` -> Promise; rejects with `{ code, message, retryable }` (`unknown_method`, `timeout`, `unavailable`, or the handler's code, else `action_failed`).
- `orca.plugin.on(event, handler)` hears `orca.panels.post`.
- `orca.on(event, handler)`: `theme` (`{ colorScheme }`), `workspace.changed`, `workspace.created`, `workspace.removed` (need `workspace:read`), `agent.status.changed` (`agent:read`), `editor.typography.changed`. Returns `{ dispose() }`.
- `orca.storage`, `orca.settings`, `orca.secrets` (same store as the worker).
- `orca.shell.openExternal(url)`, `orca.files.saveAs(...)`: desktop isolated frames only, need a click/key press.

### Focused workspace -> path (IMPORTANT)
- `workspace.readContext` -> `{ workspaceId?, branch, displayName, terminals[] } | null`. No path. `branch` is shortened (`shortPluginBranchName`).
- `workspaceId` is the same id `workspace.list` returns (`identity:...` or `folder:...`, or a raw id). Source: `src/shared/plugins/workers/plugin-host-api-workspace-context.ts`.
- **In panels the `workspaceId` is stripped when it is a raw id** (raw ids embed the path): `pluginFrameWorkspaceContext` in `src/main/plugins/workers/host-api/plugin-workspace-projection.ts` keeps it only if it starts with `identity:` or is a `folder:` key. The worker gets it always (if <= length bound). The same stripping applies to `workspace.changed` payloads delivered to frames.
- Recommended: the panel sends its `workspaceId` when present, but the worker should resolve the focused workspace itself: `orca.host.call('workspace.readContext')` in the worker -> `workspaceId` -> `orca.host.call('workspace.list')` -> row with `id === workspaceId` -> `row.path`. Also check `row.hostId` is `'local'` or `null` and the path does not start with `\\wsl.localhost\`, `\\wsl$\`, `//wsl.localhost/` before running git on it (the worker always runs on the desktop machine).
- `workspace.list` row: `{ id, kind: 'worktree'|'folder', name, project?, projectId?, path, branch: string|null, hostId: string|null, status? }`, plus `truncated`.
- Workspace changes: panel subscribes `orca.on('workspace.changed', ({ context }) => ...)`; each new subscriber first gets the current context, so no polling is needed for focus changes. Worker alternative: `contributes.events: [{ "on": "workspace.changed" }]` + `orca.events.on`.

### Settings API
- Worker: `await orca.settings.get()` -> `Record<string, JsonValue>` (declared settings read as their `default` until changed); `orca.settings.get('key')`; `orca.settings.set('key', value)` (wrong type for a declared setting -> `action_failed`); `orca.settings.onDidChange(({ key }) => ...)` also fires when the person edits them in Orca Settings.
- Panel: same on `orca.settings`.
- Raw host methods: `settings.get` -> `{ settings }`, `settings.set({ key, value })`.
- GOTCHA (verified): `mockHost()` in tests does NOT apply manifest defaults; `settings.get()` returns `{}` unless seeded with `mockHost({ settings: {...} })`. Code must apply its own defaults (or tests must seed).
- No host method opens Orca's Settings page for the plugin; an in-panel config view (as in the prototype) is the way.
- Docs mark `settings:own` as experimental ("stores untyped values until plugins can declare settings").

### Open a file in Orca's editor (worker only)
```ts
await orca.host.call('editor.open', { workspaceId, path: 'src/a b/ñ.ts' })  // -> { opened: true }
```
- Needs `workspace:write`, desktop app only.
- `path` is **relative to the workspace root** (renderer joins `workspace.root` + relativePath, splitting on `/` or `\`, dropping `.` and empty parts). Source: `src/renderer/src/components/plugins/view/plugin-view-host-actions.ts` (`openWorkspaceFile`). Absolute path: UNVERIFIED (would be joined onto the root, so likely wrong); always send repo-relative. Note: the workspace root may differ from the git toplevel if a folder workspace sits inside a repo; compute paths relative to the workspace path.
- `workspaceId` may be an `identity:` key, a `folder:` key, or a raw worktree id. Unknown id -> error `workspace_not_found` mapped to a host error.
- `editor.open` does not switch workspace; `workspace.open({ workspaceId })` does.
- Fails with `unavailable` when Orca has no window.

### Replacing `sidebar.sourceControl.toggle`
- Manifest command with `"replaces": "sidebar.sourceControl.toggle"` (no `action`), registered in the worker with `orca.commands.register('<id>', handler)`.
- Orca runs it instead of the built-in from its shortcut, palette or menu. If the worker fails or takes > 2 s, Orca runs its own. The user can switch the replacement off on the plugin page. If two plugins replace the same action, the first installed wins.
- To run Orca's native one from the command: `orca.host.call('commands.run', { action: 'sidebar.sourceControl.toggle' })` (always the built-in, never the replacement).
- **There is no host method to show a plugin panel.** Options for the handler:
  1. Spawn the CLI: `execFile('orca', ['plugin', 'open', 'local.<id>', '--panel', '<panelId>'])` (shows the panel in the right sidebar, opening the sidebar if closed; never focuses the window). Verified live through `cmd.exe` (see the Windows gotcha above); list + open take about 1 s. Note: the plugin key differs between dev folder (`local.<id>`) and installed (`<owner>.<id>`); derive it or make it a setting. Must finish well under 2 s or Orca also runs its own action.
  2. Toggle semantics (closing when already shown) are not available from the API; the panel could tell the worker it is visible (request on load / `pagehide`) and the worker then calls `commands.run('sidebar.right.toggle')`. Implemented in `plugin/src/toggle.ts` with a `panel.presence` long-poll; verified live.
- Test: `worker.command('<id>')` in `mountWorker` runs the handler (verified).

### Only through the orca CLI
Some of Orca's own UI has no host method; the `orca` CLI reaches it. Run it from the worker through `orcaCli()` in `plugin/src/orca-cli.ts` (finds `orca.cmd`, goes through cmd.exe; tests swap it with `setOrcaCliRunner`). List the rest with `orca --help`; `orca agent-context` prints every command's schema.
- **Orca's diff tab** (the one its Source Control opens): `orca file diff <path> [--staged] --worktree path:<workspace root> --focus --json`. `<path>` is relative to the workspace root. Without `--staged` it shows unstaged changes (also for untracked files); with it, the index. `--focus` switches the window to it. Verified live; used by `openDiff` in `plugin/src/diff.ts`. It has no commit or revision option: a file's diff in a past commit cannot open there, so the pending commits section writes it to a `.commitdiff` file and opens it with `editor.open` in the plugin's own custom editor (`openCommitDiff` in `plugin/src/pending.ts`, `plugin/editor/commit-diff.ts`).
- **Custom editors** (`contributes.customEditors`) open files of a suffix in a normal editor tab; the frame gets the file's content, never its path. `editor.open`/`orca file open` accept any path inside the workspace folder, `.git/...` included, and refuse one outside it (`invalid_relative_path`). Verified live.
- **Show a plugin panel**: `orca plugin open <key> --panel <id>` (see above).
- **Open a file as a tab without a workspace id**: `orca file open <path> --worktree …` (`editor.open` is the host method when the id is at hand).

### Looking native
- Orca's icons are lucide glyphs; html panels do not get them, so `plugin/panel/icons.ts` copies the ones the panel needs (ISC licence).
- Orca's tooltip is a pill in the foreground colour (light on dark themes) below the control; `plugin/panel/tooltip.ts` draws it for every `title`.
- No host method shows Orca's in-app toasts or dialogs: `plugin/panel/toaster.ts` and `plugin/panel/dialog.ts` imitate them. `notifications.show({ title, body })` (panel or worker) is an OS notification, not an Orca toast.

## 4. Theme tokens and light/dark

Frames get ONLY these CSS variables (docs/reference/plugin-theme-tokens.md "Frame CSS variables"), updated in place on theme change:

`--orca-background`, `--orca-foreground`, `--orca-card`, `--orca-card-foreground`, `--orca-popover`, `--orca-popover-foreground`, `--orca-primary`, `--orca-primary-foreground`, `--orca-secondary`, `--orca-secondary-foreground`, `--orca-muted`, `--orca-muted-foreground`, `--orca-accent`, `--orca-accent-foreground`, `--orca-destructive`, `--orca-destructive-foreground`, `--orca-border`, `--orca-input`, `--orca-ring`, `--orca-radius`, `--orca-font-sans`, `--orca-font-mono`.

- No sidebar tokens, no `--git-decoration-*`, no `--diff-*` reach frames: status colors (A/M/D/untracked, +/- lines, AI yellow) must be the plugin's own, with `html.light` / `html.dark` variants (the spec already says so).
- `<html>` has class `light` or `dark`; Orca bakes tokens and class into the served document for first paint, then updates them in place and emits `orca.on('theme', ({ colorScheme }) => ...)`. No reload.
- No font-size token; the spec fixes font size in the plugin.
- Prototype (`prototype/panel.html`) declares fallback values for every `--orca-*` in `:root` and `html.light`. In the real frame that would compete with Orca's injected values (how Orca injects them, inline style vs stylesheet, is UNVERIFIED). Safer: never declare `--orca-*` in plugin CSS; use `var(--orca-border, #2d2d2d)` fallbacks or put mock values behind a class only the standalone prototype sets. The prototype's own vars (`--st-a`, `--st-m`, `--st-d`, `--st-u`, `--st-add`, `--st-del`, `--sel`, `--sel-blur`, `--row-h`, `--ai`) are fine.
- Prototype reads 20 of the 22 tokens (all but `--orca-card-foreground` and `--orca-muted`, which it only declares); every one it reads exists in frames. Most used: `--orca-muted-foreground`, `--orca-foreground`, `--orca-primary`, `--orca-border`, `--orca-font-mono`.

## 5. Isolated frame restrictions (desktop)

From docs/reference/plugin-isolated-frames.md and plugin-authoring.md:
- Electron `<webview>` per plugin, origin `orca-plugin-frame://<key>/`, own process/storage. `localStorage`/IndexedDB persist per plugin.
- CSP: `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; frame-src 'none'; ...`. No network at all. Inline `<script>`/`<style>` allowed. String `eval`/`new Function` refused.
- `alert` / `confirm` / `prompt` do nothing (`disableDialogs`). Use HTML dialogs (`<dialog>` with `showModal()` works, verified live; see `plugin/panel/dialog.ts`).
- Clipboard: permission handlers deny everything, so `navigator.clipboard.readText/writeText` are refused. `document.execCommand('copy')` works only inside a user gesture (click/key handler). Copy Path uses `execCommand('copy')` with a hidden textarea inside the click/key handler (verified live).
- Context menu: "Editable fields get Orca's Cut/Copy/Paste context menu." For non-editable elements nothing says Orca intercepts `contextmenu`, so a `document.addEventListener('contextmenu', e => { e.preventDefault(); ... })` custom menu should work. Verified live: right-click reaches the frame and a custom menu works. Keep the custom menu off textareas, or expect Orca's menu there.
- Keyboard: "Orca's window shortcuts are forwarded from a focused guest" (minus browser chords). So Orca shortcuts may fire while the panel has focus; PyCharm keys (Ctrl+D, F2, F4, Ctrl+Alt+Z, Ctrl+Alt+A, Alt+Shift+M, Delete, Ctrl+Enter, Ctrl+Alt+G) could collide with Orca bindings. Verified live: Orca takes **Ctrl+Alt+A** (its floating New terminal/note/browser window) before the panel sees it, and `preventDefault()` does not help; Add to VCS moved to Alt+Shift+A. Ctrl+D, F2, F4, Ctrl+Alt+Z, Alt+Shift+M, Supr, Ctrl+Enter and Ctrl+Alt+G do reach the panel. Before assigning a new shortcut, check Orca's default bindings in `stablyai/orca` (`definitions-core-*.ts`).
- Navigation away, popups (`window.open`), downloads: cancelled. Use `orca.shell.openExternal` for URLs.
- Browser clients (`orca serve` in a browser) get a `srcdoc` iframe with opaque origin: multi-file assets would not load there. Not relevant for a personal desktop plugin.
- Hidden panels: default `whenHidden: "close"` closes the page when another sidebar tab is shown or the sidebar is closed, and reloads it when shown. This gives "poll every 3 s only while visible" for free; persist anything that must survive (commit message draft, expanded state) in `orca.storage` or `localStorage`. With `"keep"` the page keeps running and there is no reliable hidden signal (`visibilitychange` may not fire).

## 6. TypeScript in the panel

- `<script type="module" src="./app.ts">` from an html entry loads `app.ts` transpiled with sucrase (types stripped, lines kept, inline source map), served as `text/javascript`.
- Relative imports are rewritten to exact files: `./x` finds `x.tsx`, `x.ts`, `x.jsx`, `x.js`, then `x/index.*`; `./x.js` finds `x.ts`. Paths resolve inside the plugin root, so a panel CAN import shared modules from another folder (e.g. `../src/shared.ts`). Verified live: the panel imports `../src/shared/*.ts`.
- Only `orca`, `orca/*` and relative files can be imported; a bare import (`react`) becomes a throwing module. `orca` as a runtime import is for components panels; html panels use the global `orca`.
- Shared modules imported by both panel and worker must not import `node:*` (the frame cannot load them) and the worker must not import DOM code. Keep pure logic (tree building, porcelain parsing, changelist model) in shared files.
- Syntax-only transpile; Orca never type-checks. Run `npm run typecheck` (root `package.json`; TypeScript and `@types/node` are root devDependencies, never inside `plugin/`). Generated tsconfig: `strict`, `noEmit`, `ES2022`, `module ESNext`, `moduleResolution Bundler`, `allowImportingTsExtensions`, `isolatedModules`, `lib [ES2022, DOM]`, types `orca, orca-host, orca-frame, orca-worker, orca-services, orca-testing`.
- `.orca/` ignores itself in Git and Orca skips it when loading.

## 7. Logging

- Worker: `orca.log(msg)`.
- Panel: `console.error` / `console.warn`, uncaught exceptions and unhandled rejections land in `orca plugin logs <key>` as `[frame] <file>:<line> <message>` (max 20 lines per plugin per 10 s). `console.log` is NOT forwarded (only error/warn).
- `orca plugin dev watch <dir>` streams all of it; `orca plugin logs <key> --json` prints recent lines.

## 8. Host error codes

`invalid_request`, `invalid_params` (strict params: unknown field refused), `unknown_method`, `capability_denied`, `consent_required`, `not_permitted`, `rate_limited` (`retryAfterMs`), `unavailable`, `action_failed`, `cancelled`, `timeout`, `conflict`, `too_large`. Treat unknown codes as `action_failed`.
