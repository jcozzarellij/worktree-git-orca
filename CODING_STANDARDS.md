# Coding standards (read by the reviewer)

Mechanical rules live in `npm run check` (types, `check:spawn`, manifest, tests). These are the judgement calls a check cannot make. Each one comes from a bug found only by hand in Orca during spec #1.

## Panel (`plugin/panel/`)

- **Workspace-scoped state.** Anything that belongs to one workspace (commit message draft, Amend, an AI generation in flight, selection) is keyed by workspace id and survives switching workspaces; a late async result is written to the workspace that asked for it, not the one on screen. Reference: `plugin/src/shared/drafts.ts`.
- **Stable rows across events.** A click must not rebuild the DOM rows a following `dblclick`, drag or focus depends on; update the existing rows in place, or listen on the list container and resolve the row by `data-key`.
- **Fits the narrowest sidebar.** Menus, submenus, dialogs and overlays stay fully inside the frame at the minimum sidebar width and clear Orca's floating button at the bottom right. Place them by their layout size (`offsetWidth`/`offsetHeight`): `getBoundingClientRect` reports the size mid entry animation, scaled down, and the overlay then spills out of the frame. A tooltip waits while a menu or dialog is open. Reference: `plugin/src/shared/menu-placement.ts`, `sizeOf` in `plugin/panel/menu.ts`.
- **Shortcuts Orca does not own.** A new shortcut is checked against Orca's default bindings (see "Keyboard" in `docs/orca-plugin/api.md`) and declared once in the key→action map of `plugin/src/shared/context-menu.ts`.

## Worker (`plugin/src/`)

- **Real process paths get a real test.** A handler that starts an external CLI has at least one test that runs the real executor against a stand-in script (a `.cmd` on Windows), not only an injected fake. Reference: the `orca.cmd` test in `plugin/test/toggle.test.ts`.
- **ADR-0001 on failure paths.** When a multi-step git write fails midway, the index and the commit selection end as they started (e.g. a failed commit unstages the unversioned files it added).
- **Domain words.** Identifiers use `GLOSSARY.md` terms: `unversioned`, never `untracked`; the initial active changelist, never a "default" changelist.
