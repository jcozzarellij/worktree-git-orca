# Manual QA checklist for the panel

Run in Orca on a throwaway repo (commits and pushes are real). Items marked ⏳ were never verified.

## Tree (#3)
- [ ] Folders with a single child are compacted (`deep/a/b/c`); counters and status colours per file; `old → new` renames.
- [ ] Unversioned Files starts collapsed; ignored files hidden.
- [ ] Expand all, Collapse all, tree/flat toggle; long names truncate with counters visible at narrow width.

## Checkboxes and commit (#4)
- [ ] Tri-state on changelist/folder/file; counter "N de M".
- [ ] Commit with the button and Ctrl+Enter commits exactly the checked files; a file staged from the terminal and unchecked stays out and staged.
- [ ] Fast toggling during the 3 s refresh never reverts.

## Changelists and menu (#5)
- [ ] New, Edit (F2), Set Active, Delete; Move via submenu and Alt+Shift+M, including "Nueva changelist…".
- [ ] Submenus fully visible at the narrowest sidebar width.

## Selection, drag, keyboard (#6)
- [ ] Ctrl/Shift+click; drag files to another changelist with highlight; arrows, Shift+arrows, Space, ←/→.

## File actions (#7)
- [ ] Rollback (Ctrl+Alt+Z) for M, D, R and A; Delete (Supr); Add to VCS (Alt+Shift+A); Copy Path relative/absolute; F4 with spaces and ñ; Commit Files….

## Diff (#8)
- [ ] Opens with menu, Ctrl+D, Enter and double-click; double-click on a folder toggles it; Esc and × close; Jump to Source.
- [ ] ⏳ Difftool button with a configured `diff.tool`.

## Remote (#9)
- [ ] Fetch, Pull (ff), Pull on a diverged branch fails clearly; Amend prefills the last message; Commit and Push creates the upstream; a rejected push clears the box and offers Push.

## AI message and settings (#10, #11)
- [ ] ✨ and Ctrl+Alt+G generate with the hint, show "Generando…", cancel on a second press; Ctrl+Z restores the hint.
- [ ] Each workspace keeps its own draft; a result lands only in the workspace that asked.
- [ ] ⚙: language, model, effort and template apply; Restaurar por defecto; `.orca/commit-instructions.md` wins.
- [ ] ⏳ ⚙ settings survive an Orca restart.

## Source Control shortcut (#12)
- [ ] With the native Source Control or Explorer tab visible, the shortcut shows our panel; with ours visible it hides the sidebar; first press right after creating a worktree works; the native icon still opens Orca's view.

## Theme
- [ ] ⏳ Light theme: colours, dialogs, diff, checkboxes.
