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
- [ ] Rollback (Ctrl+Alt+Z) for M, D, R and A; Delete (Supr); Add to VCS (Alt+Shift+A); Copy Path and Copy Relative Path; F4 with spaces and ñ; Commit Files….

## Diff (#8, #14)
- [ ] Show Diff (menu, Ctrl+D, Enter, double-click) opens Orca's own diff tab and focuses it, for a modified file, an unversioned file and a file whose changes are all staged (staged view, not empty); double-click on a folder toggles it.
- [ ] ⏳ Open in Difftool appears in the menu only with a configured `diff.tool`, and opens it.

## Native look (#14)
- [ ] Icons match Orca's explorer; a folder shows the open icon while expanded and the closed one while collapsed.
- [ ] Expanding and collapsing animate (chevron turns, rows fade); hover fades on rows and toolbar buttons.
- [ ] Right-click on a row at the far right edge: the menu and its Move submenu stay fully inside the panel; Rollback and Delete in red; every item has an icon.
- [ ] Tooltips on toolbar, ✨, ⚙ and the Commit arrow look like Orca's pill, and none shows over an open menu.
- [ ] Toasts: icon per kind, × on hover, at most 3 stacked; the pointer over them pauses the countdown; "Generando…" turns into its result in place.
- [ ] Fetch and Pull flash ↑/↓ instead of a toast (a branch without upstream gets an info toast); changelist create, edit, move, set active and delete show no success toast.
- [ ] Dialogs (Rollback, Delete, changelists): Orca's card, warning icon on destructive ones, × and Cancel close, spinner on OK while it works.
- [ ] Commit arrow: Commit and Push… and Amend; Amend prefills the message and relabels the button "Amend Commit", and turning it off restores the box.

## Remote (#9)
- [ ] Fetch, Pull (ff), Pull on a diverged branch fails clearly and offers Pull con rebase; Amend prefills the last message; Commit and Push creates the upstream; a push rejected for another reason clears the box and offers Push.

## Pending commits section
- [ ] COMMITS lists Por subir (newest first) after a local commit, and Por bajar after a Fetch that brings remote commits; ↑/↓ in its header match the panel header's.
- [ ] A branch without upstream lists the commits on no remote branch under Por subir.
- [ ] Clicking a commit lists its files (A/M/D/R colours, rename tooltip); clicking a file opens its diff in an Orca editor tab ("Commit diff") with both line numbers, like Orca's own diff; a binary file says so. The file lives in `.git/orca-diffs/` (or an excluded `.orca-diffs/` in a linked worktree) and git status stays clean.
- [ ] Push from the section, and Commit and Push, when the remote has unfetched commits: nothing is pushed, the section opens on Por bajar and the toast offers Pull con rebase. The section shows Pull when there is nothing to push and Rebase when there are commits on both sides.
- [ ] Pull con rebase (section's Rebase, or the toast after a diverged Pull or a blocked push) puts the local commits on top with no merge commit, keeps uncommitted and staged changes as they were, and on a conflict leaves the branch and files untouched with a clear toast; then Push goes through.
- [ ] The section folds, remembers it across panel reloads, and fits the narrowest sidebar.

## AI message and settings (#10, #11)
- [ ] ✨ and Ctrl+Alt+G generate with the hint, show "Generando…", cancel on a second press; Ctrl+Z restores the hint.
- [ ] History button: menu of up to 10 recent messages (first line each, long ones cut with …) fully inside a narrow panel; picking one fills the whole message and Ctrl+Z restores the box; disabled while generating.
- [ ] Each workspace keeps its own draft; a result lands only in the workspace that asked.
- [ ] ⚙: language, model, effort and template apply; Restaurar por defecto; `.orca/commit-instructions.md` wins.
- [ ] ⏳ ⚙ settings survive an Orca restart.

## Source Control shortcut (#12)
- [ ] With the native Source Control or Explorer tab visible, the shortcut shows our panel; with ours visible it hides the sidebar; first press right after creating a worktree works; the native icon still opens Orca's view.

## Theme
- [ ] ⏳ Light theme: colours, dialogs, menus, tooltips, commit zone, checkboxes.
