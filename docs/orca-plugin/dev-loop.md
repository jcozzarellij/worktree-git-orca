# Live verification in Orca

The plugin folder `plugin/` loads into the running Orca as the dev plugin `local.changes-panel` (panel `changes`).

## Load and reload

- First load, or a manifest change that adds capabilities or changes commands: `orca plugin dev reload plugin --json` prints the grants and an `approveFlag` (`--approve ap1-…`). Approving grants access to the user's Orca: show the user the grants and get a yes before running it with `--approve`.
- Code edits need no approval: `orca plugin dev reload plugin --json` answers `"approval": "already-approved"`.
- `orca plugin dev unload plugin` removes it.

## What an agent checks alone

| Goal | Command |
| --- | --- |
| Show the panel | `orca plugin open local.changes-panel --panel changes` |
| Look at it | `orca plugin shot local.changes-panel --width 320 --json`, then Read the PNG at `path` (`errors` lists what the panel logged) |
| Call a worker handler against the real host and git | `orca plugin dev request plugin status --data '{}' --json` |
| Read logs | `orca plugin logs local.changes-panel --json` |

Only `console.warn`/`console.error` from the panel reach the logs (`console.log` does not). To trace something live, add `console.warn('[tag] …')`, reload, have the user act, read the logs, then remove the trace.

## What needs the user

Mouse and keyboard input into the panel (clicks, right-click, drag, shortcuts), the Source Control shortcut (`changes-panel.toggle` cannot be triggered from the CLI), theme switching, and restarting Orca. Hand the user the matching items of `manual-qa.md` as a checklist and close tickets from their results.
