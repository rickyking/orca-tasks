# Changelog

## 1.2.4

**The installed `orca-tasks` CLI runs again**

Updating does not ask you to approve the plugin again: the manifest changes only its version.
The task file keeps its format.

- **The fix**: 1.2.3 installed the CLI without `core/board-place.ts`, which it had started to
  import, so every `orca-tasks` command failed with `ERR_MODULE_NOT_FOUND`. The plugin now finds
  the CLI's files by following its imports from `cli-bin.ts`, in place of a list written by hand,
  so a module the CLI starts to import is always copied with it. A start of the plugin writes the
  CLI's files to `~/.orca-tasks/cli/1.2.4` again, and the `orca-tasks` command.
- **Why the tests missed it**: the test that walked the installed CLI's imports is in
  `worker.test.ts`, which needs Orca's test runner, and CI has none. `cli-install.test.ts`, plain
  Node and part of `npm test`, now installs the CLI as the plugin does and runs it from there, so
  CI fails when a module is left out.

## 1.2.3

**Agent Tasks is now Handoff Board, with a plugin page and a README that show the idea at a glance**

Updating does not ask you to approve the plugin again: the manifest changes its name and the
titles people read, its description, its cover and screenshots and its version, and none of what
it asks for. The task file keeps its format.

- **The name**: Handoff Board, on the plugin page, the panel, the board, the commands
  (**Handoff Board: Show Today** and the others) and the + menu (**Open Handoff Board**). The
  plugin's id (`agent-tasks`), the `orca-tasks` CLI, `~/.orca-tasks`, `.agenttasks` board files and
  your shortcuts stay as they are. A board file saved as `Agent Tasks.agenttasks` still opens with
  Cmd+Shift+X, before any other board file in that workspace; a new one is suggested as
  `Handoff Board.agenttasks`.

- **The description** says what it is in the words people search for: a task board, todo list and
  kanban for you and your AI agents, with scheduled bots, Claude Code or Codex in a worktree, and
  Triage with AI.
- **A new cover**, dark: the name and tagline, the four steps, and the board with a bot adding
  tasks and Claude Code at work on one.
- **Four screenshots that tell the steps**, each with a headline and numbered callouts on the real
  board: Collect, One board, Hand it off, Triage with AI. Quick triage from the status dot stays
  as the fifth.
- **The README** opens with the tagline, a short demo (a bot adds tasks, one goes to Claude Code
  in a new worktree, Triage with AI merges a duplicate) and the install command; the four
  screenshots follow the steps, and the cover follows them.
- **How they are made**: `docs/listing/listing.html` (in place of the flyer) draws the cover and
  the four screenshots around the demo screenshots, with the name read from the manifest, and
  `docs/listing/render.sh` renders them. The demo is recorded from the same made-up tasks with
  `AGENT_TASKS_DEMO_GIF=<file.gif> npm run test:browser` (needs ffmpeg); see docs/development.md.

## 1.2.2

**An In Progress button on each change row of the Triage with AI review**

Updating does not ask you to approve the plugin again: the manifest changes only its version.
The task file keeps its format.

- **In Progress**, beside Done, moves the row's task to In Progress at once, as its status menu
  would (a task on hold comes off hold), whatever the row suggests. Like Done it adds no line to
  the task's notes, marks the row **✓ In Progress**, and is one step for ⌘Z, which names it in the
  notice (`Undid: In Progress on "…"`), with Redo; **Undo last triage** puts it back too.
- **The key is I**, on the row with the ring, as the button shows and **?** lists.
- It is not on duplicate rows, and is left out when the task is in In Progress already or there
  is no In Progress status (the one a send moves a task to). **Accept all shown** never presses it.
- Tests: the store's apply (off hold, no notes line, a second press or a closed task skipped,
  undo); the I key; the button, the row's mark, ⌘Z and its notice in the browser, and none on a
  duplicate row. The review screenshots show the new button.

## 1.2.0

**Triage with AI can suggest moving a To Do task to In Progress**

Updating does not ask you to approve the plugin again: the manifest changes only its version.
The task file keeps its format.

- **A move to In Progress**, with one short line saying why, when work on a To Do task looks
  under way or should be now: its start day has come, it is with a bot or a coding agent, its
  notes or checklist show work begun, or it is due within 2 working days and plainly next. The
  prompt asks for it only with one of these, and leaves it out when in doubt.
- **The checks** drop it without the why, for a task whose start (as it is or as suggested) comes
  after the run date, and from any status other than the first open one (To Do).
- **In the review** it is a change row, `Status To Do → In Progress` with the why beside it, with
  Accept, Edit (a **Move to In Progress** checkbox), Skip, Done, Delete, ⌘Z and Redo as for a move
  to Pending. **Accept all shown** takes it, as it takes a move to Pending: it is a status change
  that keeps the task open, not a close.
- **The CLI**: `suggest-triage` prints `status To Do → In Progress (why)`, and its JSON has
  `progress_reason` on the suggestion; `apply-triage <id>` and `--all` apply it. A run kept by an
  earlier version reads as before (no `progress_reason`).
- **What Claude Code gets** adds, per task to triage, the bot it is handed to now (not taken back)
  and the coding agent it was last sent to its project with (`sent_to`: each name with the day it
  was sent; a project send has no "taken back", so the day lets Claude Code weigh it), and the
  name of In Progress: the status a send moves a task to (named In Progress, or the one that
  started as it), so another open status you added is never suggested. The
  README's Privacy section and the reference list them.
- Tests: the prompt offers it only for To Do; the checks; the row and its note; apply and undo;
  the CLI's text, JSON and `--all`; a run kept without `progress_reason`; the review in the
  browser (the row, the editor's checkbox, Accept all shown, ⌘Z).

## 1.1.2

**The CLI refuses a branch in place where an agent is at work, as the panel does**

Updating does not ask you to approve the plugin again: the manifest changes only its version.
The task file keeps its format.

- **`orca-tasks send <id> --to-project --mode branch`** asks Orca which agents are in the
  project's checkout (`orca agent list --worktree path:<folder>`) and refuses, with the panel's
  words, when one is working or waiting for you, instead of starting a second agent that would
  switch the first one's branch away. It exits 2, as for the other refusals, and JSON names it
  `conflict`, as the panel does (also for uncommitted changes). The panel and the CLI share the
  check. When Orca cannot list the agents there, the send fails with what Orca said rather than
  start one anyway.
- **The panel** says why when it cannot read Orca's workspaces, instead of telling you to open a
  project that is already open.
- **`--dry-run` previews a refusal** (no such base, uncommitted changes) beside the branch and
  the prompt, and exits 0, instead of failing with no preview; JSON has `refused` (null when
  nothing would refuse it). A dry run still asks Orca nothing.
- Tests: the check on each agent state; the CLI refusing a busy checkout before any launch; a dry
  run on a checkout with changes.
## 1.1.1

**A click on the status bar item shows Agent Tasks itself**

Updating asks you to approve the plugin again, once: it adds a command, which the status bar item
runs. The capabilities are the same, and the task file keeps its format.

- **The status bar item** runs the new **Agent Tasks: Show in the Sidebar**: the right sidebar
  opens if it is closed and switches to Agent Tasks from any other tab, such as Files. In 1.0.2 a
  click only showed or hid the sidebar on the tab it showed last. A click while Agent Tasks is
  showing leaves it open; **Show or Hide Sidebar** (Cmd+Shift+U) still hides it.
- Orca gives plugins no host call that shows their own panel, so the worker runs
  `orca plugin open <key> --panel tasks`, as you could in a terminal. When that cannot work
  (Orca's CLI is not found, or no workspace is open), the click shows or hides the sidebar as in
  1.0.2.
- Its tooltip now ends with "Click to show Agent Tasks in the sidebar".

## 1.1.0

**Send to the project: a new worktree, or a new branch in the project's checkout**

Updating does not ask you to approve the plugin again: the manifest changes only its version, and
a branch in place uses the `agent:launch` capability the plugin already has. The task file keeps
its format; a send in place adds three optional fields to its `workspaces` entry.

- **Work in**, everywhere a task goes to a project agent: **A new worktree** (an Orca workspace
  of its own, as before) or **A new branch in its checkout**: no new worktree; the agent starts
  in the project's own checkout and is told to start a new branch, named after the task, off a
  **base branch**.
- **The base branch** is main (or the repo's default branch) or dev, only those that exist; it
  starts at dev when there is one. A project on another host, whose branches the plugin cannot
  read, offers main and dev, and the agent stops if the one chosen is missing.
- **A clean checkout first.** The plugin reads the checkout with `git` before anything starts and
  refuses when it has uncommitted changes, naming the files. The agent is told to check again
  and, if it finds changes, to stop and say which files, never stash, reset or discard them. A
  branch name already taken gets `-2`.
- **Remembered per project** with the other send choices, so the next send to that project
  starts with the same Work in and base; each send can change them.
- **Where**: the form in a task's details (**Send to the project…**, also from ⋯ on a row or a
  card) has **Work in** and **Base**; the ▷ send menu in the sidebar, on the board and in the
  floating workspace has **Work in** at the end of its projects, and lists each project once per
  base branch when it is set to a branch; the CLI takes `orca-tasks send <id> --to-project --mode
  worktree|branch --base <branch>`, defaulting to what the panel last chose for the project. A
  project without a checkout open in Orca, or without main or dev, offers only a new worktree,
  and says why.
- **Afterwards** the details show `<branch> off <base> in <checkout>`, and the notice names the
  branch.
- **? lists the send menu**: ▷, then the arrows and Enter, with Work in.
- Tests: the base branches, the free branch name and what `git` says; the prompt for a branch in
  place; the worker's send in place (the checkout's workspace, `agent.launch`, refused on
  uncommitted changes, no checkout or no base); the CLI's `--mode` and `--base`; the form and the
  send menu in headless Chrome.
## 1.0.2

**A click on the status bar item shows or hides the sidebar**

Updating asks you to approve the plugin again, once: the status bar item now runs another
command, and Orca counts that as new access. The capabilities are the same, and the task file
keeps its format.

- **The status bar item** (`12 open · 3 high · 2 overdue`) runs **Agent Tasks: Show or Hide
  Sidebar** in place of **Agent Tasks: Show Today**, whose list Orca did not show from the status
  bar, so a click did nothing visible. A click shows the right sidebar on the tab it showed last
  (pick Agent Tasks there once and it comes back to it), and a second click hides it; a click while
  the sidebar is open hides it. Its tooltip now ends with "Click to show or hide the sidebar".
  **Show Today** stays in the command palette.

## 1.0.1

**Triage with AI again, and a review that reads cleanly in the sidebar**

Updating does not ask you to approve the plugin again: the manifest changes only its version and
its screenshots. The task file and `triage-suggestions.json` keep their format.

- **The name is Triage with AI again** (1.0.0 called it Tidy up with AI): the button and its
  tooltip, the review, its progress and notices, Undo last triage, the help, the README and the
  reference. The feature is the same: duplicates and changes in one run and one review.
- **CLI.** `orca-tasks suggest-triage` and `orca-tasks apply-triage` are the main names again;
  `tidy` and `apply-tidy`, the names 1.0.0 gave them, keep working as the same commands, and
  `suggest-merges` still prints the duplicates alone.
- Accepted changes add `AI triage <day>: …` to a task's notes again, in place of such a line (or
  a 1.0.0 `AI tidy-up …` one) at the end.
- **The review's head** no longer wraps word by word in a narrow panel. The review lays itself
  out by its own width: below about 840 px the title and Close share the first row, the scope
  goes on one line under the title (cut short with an ellipsis, in full in its tooltip), and
  Undo, Redo, Undo last triage and Run again get a row of their own. Buttons and the title never
  wrap inside themselves.
- **The summary line and Accept all shown** wrap as a whole: the button goes under the line when
  there is no room beside it.
- **Rows in a narrow review** (the sidebar) are a little tighter, and only the row the keys act
  on shows each button's key; every button's tooltip names its key, and ? lists them all.
- **The sidebar no longer scrolls sideways** at 300 px: the top area shrinks to the panel's width
  instead of widening the page.
- Tests: the review's head, the summary and the rows at 300, 380 and 420 px in the sidebar and in
  a floating workspace and on the board (no sideways scroll, the title on one line, Close on the
  first row, the actions on their own row); the CLI's main names and the 1.0.0 ones; the notes
  line replacing a 1.0.0 one.

## 1.0.0

**One AI feature, Tidy up with AI, and a compact top area**

Updating does not ask you to approve the plugin again: the manifest changes only its version and
its screenshots. The task file keeps its format. `triage-suggestions.json` gains the run's
duplicate groups and their rows, which 0.9.x keeps and leaves alone (see the reference's Data
format). The CLI's commands get new names; the old ones keep working.

- **Tidy up with AI** replaces both Triage with AI and Suggest merges: one button, one run, one
  review. Claude Code is asked which open tasks look like duplicates (every status, as Suggest
  merges did) and what to set on each To Do task (as Triage with AI did), at the same time. The
  review shows the **Duplicates** first, then the **Changes**.
- **Duplicate rows** have the same buttons, keys and history as the change rows: **Merge** (A)
  folds the others into the kept task as a merge by hand does; **Edit** (E) chooses the task to
  keep, its due day and priority; **Skip** (S) means "not duplicates", and the next run leaves the
  group out; **Done** (X) merges, then marks the kept task done; **Delete** (⌫) asks once, then
  deletes the other copies without merging. ⌘Z puts a merge back whole (both tasks, or neither
  when one changed since), ⇧⌘Z merges again, and **Undo last tidy-up** takes back merges with the
  rest of the run. **Accept all shown** never merges.
- **One part failing** (an answer that is not the JSON asked for, an error, no answer in time)
  leaves the other part's rows, with the failure among the warnings; Claude Code missing or
  stopped still stops the whole run.
- **One button**, in the top area: ✦ in the sidebar, **Tidy up with AI** on the board, with the
  count of rows still waiting after Close (**Review (N waiting)**). The buttons on the To Do header
  and column, and Suggest merges, are gone.
- **The top area is compact.** The sidebar takes two rows instead of four: quick add and Board ▾;
  then Show, overdue, the counts, ✦ and **⋯**. The board is one row from 1100 px wide (List |
  Board, quick add, search, Show, project, overdue, the counts, Tidy up with AI, ⋯) and two below
  (the floating workspace beside other windows), with its "Agent Tasks" title from 1440 px.
- **⋯** holds what is set less often: the order (Manual or Smart), Group by project (the sidebar),
  Statuses and start reminders, and the keyboard shortcuts. A new key, **O**, switches the order;
  ? still shows the shortcuts. Quick add shows a short example, with the whole syntax in its
  tooltip.
- **CLI.** `orca-tasks tidy` (was `suggest-triage`) prints the duplicate groups and the changes,
  `--no-duplicates` leaves the groups out; `orca-tasks apply-tidy` (was `apply-triage`) gains
  `--merge` (with `--done` or `--delete` for the other two ways). `suggest-triage` and
  `apply-triage` are the same commands under their earlier names; `suggest-merges` still prints
  the duplicates alone, as before. The worker's `tasks.suggestMerges` and `tasks.dismissMerge`
  requests are gone (only the panel used them).
- Accepted changes now add `AI tidy-up <day>: …` to a task's notes, in place of such a line (or an
  earlier `AI triage …` one) at the end.
- Help (?), the README, the reference and the screenshots show the new review and the top area.
- Tests: duplicate groups in the store (merge, done, delete, refused whole when a task changed, ⌘Z
  whole or not at all), in the worker (one run, the history, a skipped group remembered, one part
  failing) and the CLI (`tidy`, `apply-tidy --merge`, the earlier names); the 0.9.x CLI and store,
  taken from the last v0.9 tag, reading and applying a 1.0.0 run (`compat.test.ts`; CI fetches the
  tags for it); the layout's rows by width and the O key; in Chrome, the duplicate rows by mouse
  and keys, ⌘Z on a merge, Accept all never merging, and the top area in the sidebar and on boards
  of three widths.

## 0.9.6

**⌘Z on the list and the board**

Updating does not ask you to approve the plugin again: the manifest changes only its version. The
task file keeps its format; the history is a file of its own, `list-history.json`, which 0.9.5
leaves alone.

- **One change at a time.** ⌘Z on macOS, Ctrl+Z elsewhere, takes back the last change made from a
  task's status menu or quick triage: its status, priority, start or due day, Done or reopen
  (also from the row's tick, the hover icons and the keys X, P, C, 1 2 3 4 0, S and D). The task
  goes back exactly as it was. Press it again to step further back.
- **Redo.** ⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y takes it again; any new change drops what Redo had.
- **Never over another change.** ⌘Z puts the task back through the store, under its lock, only
  while it is as that change left it. A task changed since (by hand, an agent, another panel) is
  left as it is, the step is dropped, and the notice says so. Only the fields the change touched
  go back, so a drag's new place stays. A ⌘Z pressed while a change is still being saved waits
  for it.
- **A notice** after each undo or redo ("Undid: Priority high on "Pay the invoice"."), with Redo
  (or Undo). The keys are listed under ? and in the README and the reference.
- **Shared and kept.** The worker keeps the history (the last 50 each way) in
  `list-history.json`, so the sidebar, the board and the floating workspace share it and it
  outlasts the panel and Orca.
- **Where it does not act.** In a text field ⌘Z is the field's own undo; in the Triage with AI
  review it is the review's; and not over Statuses, a menu, the shortcuts or a form. Edits in the
  details pane, drags and sends are not steps.
- Tests: the history's rules and file, the store putting a task back only while unchanged, the
  worker stepping back and forth with a task changed since, the keys, and in Chrome the whole of
  it in the sidebar, after coming back and on the board.

## 0.9.5

**A new icon**

The manifest changes its version, its minimum Orca (1.4.274, which draws a plugin's own sidebar
icon) and the sidebar icon; it adds no capability. The task file keeps its format.

- **In the sidebar**, a ticked task box with an AI spark at its open corner, drawn in the theme's
  colour with the same stroke as Orca's own icons, in place of the plain check.
- **On the plugin page**, in the editor tab and in the new-file menu, the same box and spark in
  white on a blue tile. The cover shows it too.
- The sources are `assets/sidebar-icon.svg` and `assets/icon.svg`; `docs/flyer/render.sh` renders
  the PNG with the cover.

## 0.9.4

**⌘Z in the Triage with AI review**

Updating does not ask you to approve the plugin again: the manifest changes only its version. The
task file keeps its format. `triage-suggestions.json`'s review gets `history` and `redo` (the
actions to step through), which 0.9.3 reads and drops when it next writes the review.

- **One action at a time.** ⌘Z on macOS, Ctrl+Z elsewhere, takes back the last action in the
  review: Accept, Accept as edited, Mark Cancelled, Done, Delete, Skip or Restore. Its tasks go
  back exactly as they were (a deleted task with its id, fields, notes and history, at its place)
  and its rows wait again. Press it again to step further back.
- **Accept all shown is one step**: one ⌘Z takes back the whole batch. **Undo last triage** (U)
  still takes back the whole run.
- **Redo.** ⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y takes the action again; anything else done in the review
  drops what Redo had. A task changed since an action stays as it is when it is undone, and the
  notice says so.
- **The notice** says what was undone ("Undid: Done on "Pay the invoice"."), with Redo (or, after a
  redo, Undo). **Undo** and **Redo** buttons with their keys sit at the top of the review, and ?,
  the README and the reference list the keys.
- **Not while typing**: in a text field or the date picker ⌘Z stays the field's own undo; it
  does nothing while a question waits (Delete, Accept all, Undo last triage), under the shortcuts,
  a form or the merge suggestions, or while the focus is in the details beside the review. It
  reads the letter typed, so Ctrl+Y redoes on a German keyboard too.
- Redo takes again only the tasks ⌘Z put back; the notice's Redo (or Undo) shows only while it
  still names the action that would be taken.
- An apply's answer no longer overwrites a Restore made while it was going (Restore now waits for
  it, as Skip does).
- **Kept beside the run**, so the steps survive leaving the panel and coming back, and the
  sidebar, the board and the floating workspace step through the same list. The tasks go back
  through the store, under its lock, from the copies Undo last triage uses.
- **The main list has no ⌘Z.** The status menu's changes are not recorded anywhere to step back
  through; that needs a history of those changes kept by the worker (each change with the task as
  it was before, shared by every surface).
- Tests: the history's rules (an apply as one action, undo and redo moving it, a task changed
  since, Undo last triage clearing it, a 0.9.3 review); the store taking back one action at a time,
  a deleted task back exactly at its place; the worker stepping back and forward through every kind
  of action; the keys, and never in a field; in Chrome, the whole of it in the sidebar, after
  coming back, and on the board. The stand-in worker copies requests and answers as Orca does.

## 0.9.3

**Keys for the Triage with AI review, and Done on every row**

Updating does not ask you to approve the plugin again: the manifest changes only its version and
a screenshot's words. The task file keeps its format. A row marked done is `done` in
`triage-suggestions.json`'s review, which 0.9.2 shows as "Changed since".

- **Move between rows.** ↓ ↑ or J K move a ring between the rows still to decide (waiting,
  skipped, being edited), never onto one accepted, done, deleted or changed since; Home and End go
  to the first and last waiting row. After A, S, X or a delete the ring moves to the next waiting
  row. Rows still never reorder. A click in a row gives it the ring.
- **Act on the focused row.** A accept, E edit, S skip (or restore), X done, Delete or Backspace
  asks "Delete …?" in the row; Delete, Backspace or Enter again deletes it, Esc keeps it.
- **In the editor**, the quick-triage keys of the status menu: 1 2 3 4 0 for the priority, S or D
  then 1 2 3 M W for the start or due day (the row lists each date; P opens the date picker, 0
  leaves that day as it is), Enter (or A) accepts as edited, Esc unmarks the date row and then
  cancels the edit; the ring stays on the editor until then. What the editor holds survives a redraw (another panel's change, a key) until accepted
  or cancelled.
- **The whole run.** Shift+A asks "Accept all N shown?" and U asks "Undo last triage?" in the
  review; the same key again or Enter says yes, Esc says no. The buttons still act at once with
  the mouse. Esc closes the review, as Close does.
- **Done on every row** (X), beside Accept, Edit, Skip and Delete: the task moves to Done at once,
  as `orca-tasks done` does (no AI triage line in its notes), and the row shows ✓ Done, also after
  you leave and come back. Undo last triage puts it back in the status it had, with the run's
  other changes. Accept all shown never marks a task done. For a row Claude Code flagged as Done,
  this replaces the separate Mark Done button; a Cancelled flag keeps Mark Cancelled.
- **CLI.** `orca-tasks apply-triage <id...> --done` marks those tasks done (only with ids; refused
  with `--all`, `--delete`, `--confirm-close` and `--undo`); `suggest-triage` names it on a Done
  flag; `apply-triage --undo` reopens them.
- **Learn them where they are.** Each button shows its key (A, E, S, X, ⌫, ⇧A, U, Esc, Enter),
  as the status menu does; the review says "↓ or J picks a row" until one is focused; ? lists the
  review's keys under the panel's own, and the README and the reference list them. None fires
  while typing in a field, with Cmd, Ctrl or Alt, over a menu, or while the focus is in the details
  beside the review (there S is still the open task's start). The same keys work in the sidebar,
  on the board and in the floating workspace, and on a review shown again after coming back.
- **Screenshot.** The review's screenshot shows the keys beside each button, a row done, and the
  focused row's editor waiting for a due day.
- Tests: each key, moving past decided rows, the editor's grammar, the confirms, nothing while
  typing or with a modifier, no clash with the panel's keys (review-keys.test.ts); Done in the
  store, the worker and the CLI, undone back to its earlier status; in Chrome, the whole review
  driven by keys in the sidebar, after coming back, and on the board.

## 0.9.2

**Delete a task from the triage review**

Updating does not ask you to approve the plugin again: the manifest changes only its version and
its screenshots. The task file keeps its format: `last_triage` entries of deleted tasks carry
`deleted` and `index`, which 0.9.1 reads (as a task deleted since).

- **Delete** on each row of the Triage with AI review, beside Accept, Edit and Skip. It asks once
  in the row ("Delete …? Undo last triage puts it back.", **Delete task** or **Keep it**; Esc keeps
  it), then deletes the task as `orca-tasks rm` does, and the row shows Deleted. A row deleted and
  left shows as deleted when the panel comes back.
- **Undo last triage** puts deleted tasks back exactly as they were (id, fields, notes, history)
  at their place in the list, together with the run's other changes.
- **Claude Code may flag, never act.** It may mark a task **Looks safe to delete** (an empty test
  task, one whose own text says it is obsolete) with a reason; only the row's **Delete** acts on
  it. **Accept all shown** never deletes. Duplicates still go through the
  merge step.
- **CLI.** `orca-tasks apply-triage <id...> --delete` deletes those tasks (only with ids; refused
  with `--all` and with `--confirm-close`); `suggest-triage` prints the delete flags;
  `apply-triage --undo` puts deleted tasks back.
- **Screenshots** introduce quick triage, Triage with AI, the review list, coming back to a
  review, and Review last triage on the To Do header, in light and dark.
- The review rows have no keys of their own, so Delete has no key either; Esc (or the mouse's back
  button) on a row asking "Delete …?" keeps the task, before it would close the review.
- Tests: the delete flag parsed and checked; delete and undo in the store (a deleted task back
  exactly, at its place, with the run's other changes); the CLI's flags; the worker's review
  marks; in Chrome, Delete with its confirm, Keep it and Esc, Accept all shown never deleting,
  undo, and a deleted row after coming back.

## 0.9.1

**Triage with AI comes back when you return to the panel**

Updating does not ask you to approve the plugin again: the manifest only changes its version. No
change to the task file. `triage-suggestions.json` gets an optional `review` (your decisions on the
last run), which 0.9.0 reads and ignores.

- **The bug.** Leaving the Agent Tasks panel (another sidebar view or tab, closing the sidebar or
  the floating workspace) and coming back showed the list, not Triage with AI. Leaving never
  stopped Claude Code: the run went on in the worker and was kept, but the review lived only in
  the panel's page, which Orca drops when the panel is hidden.
- **A run still going** shows its progress again (with the time since it started), then its
  review. The panel follows the same run; it never starts a second one.
- **A review with rows still waiting** reopens as you left it: each row accepted, skipped, edited
  or waiting. The decisions are kept beside the run, in `triage-suggestions.json`, so the sidebar,
  the board and the floating workspace show the same review, also after Orca reloads the panel;
  an open review follows what is decided on the other surface or with the CLI.
- **After Close, or once no row waits,** it does not come back by itself. The To Do header then
  offers the run's waiting rows: **Review last triage (N waiting)** on the board, ✦ with the count in
  the sidebar. **Run again** in the review asks Claude Code afresh.
- **A task changed after the run** (by hand, an agent or another panel) shows its suggestion as
  "Changed since", with nothing to accept, and does not count as waiting.
- Rows applied or undone with `orca-tasks apply-triage` show as accepted or waiting in the panel;
  a run from `orca-tasks suggest-triage` is kept closed, offered from the header.
- Tests: the worker's run without its panel, following it, the decisions kept, apply and undo
  marking rows; in Chrome, the panel loaded again mid-run, with mixed decisions, after Close, from
  the header, on the board, and with a task changed meanwhile.

## 0.9.0

**Triage with AI: Claude Code suggests priority, start and due for the To Do tasks; you review**

Updating does not ask you to approve the plugin again: no command, capability, setting or
keybinding is added to the manifest (the action is a button in the panel, and Claude Code runs as
**Suggest merges** runs it). No change to the data format: the file gets an optional
`last_triage` (what undoing the latest accepted triage puts back), which 0.8.0 reads and keeps as
an unknown field, as it does `last_merge`; `version` and `schema` stay as they were.

- **Triage with AI.** A button on the To Do status (the sidebar's To Do header, the board's To Do
  column) asks Claude Code to triage every task there. While it runs, the panel shows how long it
  has taken (and the batch, for more than 40 tasks) and **Cancel** stops Claude Code.
- **What a suggestion can change**: the priority; a planned start day, spread over the days by
  priority and by the work already planned; a due day, only when the task's own title, notes or
  source state or imply one (the review shows the words it comes from); a move to Pending with
  what it waits on. A project, only one of yours. **Done** or **Cancelled** only as a flag you
  confirm on its own (**Mark Done**), never with the rest. Duplicates are pointed out with
  **Review merge…**, the merge step Suggest merges uses. Every day is written with its weekday
  (`Wed 2026-12-02`).
- **The review list** replaces the list or the board while it is open: per task its changes as
  before → after, the reason and a confidence, with **Accept**, **Edit** (priority, start, due;
  keep or drop the status or project) and **Skip**. **Accept all shown** takes every row still
  waiting, in one write. Rows keep their place when accepted. **Undo last triage** puts back what
  the accepted suggestions of the run changed, in one step (a task changed since stays as it is).
  Nothing changes until you accept. Claude Code missing or too slow says so, with **Try again**.
- **Checked answers.** Unknown task ids, statuses or projects, a day before the run date or not
  an exact date (`tomorrow`, a wrong weekday), a start after the due, and a due day that does not
  quote the task's own words are dropped with a warning; the review lists what was dropped. A
  reply that is not the JSON asked for is an error.
- **Same path as an edit.** Accepting applies the changes as `orca-tasks edit` does, so the orders,
  the status bar and the reminders see them at once, and adds one line to the task's notes:
  `AI triage Tue 2026-12-01: priority high, start Wed 2026-12-02` (in place of an earlier such
  line at the end).
- **CLI.** `orca-tasks suggest-triage [--state <status>] [--limit <n>] [--timeout <seconds>]
  [--json]` prints the suggestions and changes nothing; it keeps the run in
  `~/.orca-tasks/triage-suggestions.json`. `orca-tasks apply-triage <id...>` or `--all` applies
  them (`--confirm-close` also moves the tasks flagged Done or Cancelled), and `apply-triage
  --undo` undoes the last.
- **What Claude Code gets**, and nothing else: the run date with its weekday and a calendar of the
  42 days from it; for each task in the status, its id, title, notes (first 1000 characters),
  sources, tags, project, priority, start, due and created time; for the other open tasks, their
  title, priority, start and due; how many open tasks start or are due on each day; your project
  names; the names of your hold, done and cancelled statuses. It runs as `claude --print` with no
  tools, no MCP servers and no saved session, from the temp folder, as Suggest merges does.
- Tests: what the prompt holds (and does not); good and bad answers; dates across a month end and
  a year end; batches told the days the earlier ones planned; Claude Code missing, too slow,
  failing or stopped; apply, skip and undo in the store, the CLI and the worker; in Chrome, the
  action, the review list (accept one without moving the rows, edit, skip, accept all shown, undo,
  confirm a close), cancel, a timeout and Claude Code missing.

## 0.8.0

**Quick triage: status, priority, start and due from one menu**

Updating does not ask you to approve the plugin again: no command, capability, setting or
keybinding is added to the manifest; the keys below are the panel's own. No change to the data:
the menu sets the fields tasks already have (`priority`, `start`, `start_time`, `due`,
`due_time`), and the file's format is that of 0.7.1.

- **One menu where the status is set.** The coloured dot on a task (a row in the sidebar or the
  board's list, a card on the board, and the status line of a task's open details) opens its
  status menu, which also has **Priority** (Urgent, High, Medium, Low, None), **Start** and
  **Due**. The current value of each shows in its row's heading.
- **One-click days, written exactly.** Start and Due each offer 1, 2 and 3 days on, the Monday
  after, and 1 week on, each written with its weekday (`Tue 2026-12-01`); a date picker and
  **Clear** sit beside them. A start after the due day (or a due day before the start) is greyed
  out with the reason; a day keeps its time, as in the details' fields.
- **It stays open.** Each change redraws the menu from the task as saved, so priority, then start,
  then due is one click each. Esc, T or a click elsewhere closes it. On the board, a menu that
  fits neither below nor above its dot opens beside the card.
- **Keys.** T opens the menu for the task under the cursor (else the open one). 1 2 3 4 0 set the
  priority, with the menu open or not. S or D marks the start or due row (and opens the menu);
  then 1 2 3 M W set the day, P opens the date picker, 0 clears it. X, P and C work in the menu as
  on a task. Each key shows beside its entry in the menu and in the **?** list. None of them was
  taken: J K, Enter, X, Space, P, C, N, /, V, ?, Esc, Cmd+[ and Cmd+] keep their meaning.
- **Same path as an edit.** A change is the `tasks.update` request the details pane sends, so the
  CLI, the manual and smart orders, the status bar and the due and start reminders see it at once.
  The CLI already sets these on an existing task (`orca-tasks edit <id> --priority high --start
  mon --due +1w`), so it is unchanged.
- Tests: the one-click days across a month end, a year end, a leap day and daylight-saving
  changes; the menu's key grammar; the keys beside the panel's other keys; what each choice sends;
  a triage change read back through the CLI's five orders, the panel's orders and the start
  reminders (`src/board/triage.test.ts`); the worker's reminder after `tasks.update`; in Chrome,
  the menu in the sidebar, the open task and the board, by mouse and by key.

## 0.7.1

**The board in the floating workspace; no full-screen mode**

Updating asks you to approve the plugin again, once: it adds the command **Agent Tasks: Open Board
in the Floating Workspace**, and 0.7.0's **Agent Tasks: Open Full Screen** is gone. The
capabilities, the shortcuts and the settings are the same as in 0.7.0. No change to the data.

- **Where to open the board.** The panel's **Board** button opens the board where it was opened
  last, and **▾** beside it lists both places: **Floating workspace (recommended)** and **Main
  area**. The palette has both: **Agent Tasks: Open Board in the Floating Workspace** and **Agent
  Tasks: Open Board in the Main Area** (the command that was **Open Board**, still Cmd+Shift+X).
- **Floating workspace.** Orca lets a plugin show its floating workspace but not open a file in
  it, so the board button shows it full window (Orca's `floatingWorkspace.maximize`, the only way
  a plugin can; it runs while the floating workspace is switched on and closed) and says what
  happened. The worker looks for `.agenttasks` files in the floating workspace's default folder;
  with none there yet, the bar gives the one step: **+** in the floating workspace, **Open Agent
  Tasks board**. It never names a path.
- **The tab's name.** Orca names a new board `untitled.agenttasks`, and a plugin cannot name it.
  While the floating workspace holds a board of that name, the board shows a hint, until
  dismissed: double-click the name on the tab (or right-click the tab, or the path above the
  board, and choose **Rename**) and type `Agent Tasks`. Orca's **Rename tab** action renames only
  terminal and agent tabs, so there is no button for it; and the plugin does not rename the file
  itself, because Orca follows only its own renames with an open tab.
- **No full-screen mode.** The ⤢ and ⤡ buttons, the full-screen request and the command are gone.
  The board always fits the width it has: details docked from 900 px wide and stacked below,
  one compact toolbar (quick add joins its row from 1440 px wide), columns that scroll inside
  the board. The sidebar keeps its own layout.
- Tests: the folder, board files, untitled names and messages (`src/core/board-place.test.ts`);
  the worker's floating-workspace path with no board, with one, refused and in a folder of its
  own, and the main area; in Chrome, the Board button and its menu (recommended first, the choice
  remembered, the first-time step), the rename hint and its dismissal, and the layout at 700 and
  1400 px.

## 0.7.0

**A planned start day, a smart order, start reminders, and full screen**

Updating asks you to approve the plugin again, once: it adds one command, **Agent Tasks: Open Full
Screen**. The capabilities are the same as in 0.6.6, and no setting is added to the manifest. The
data keeps schema 3; `start` and `start_time` are only on tasks that have a start day.

- **Start day.** A task can have a planned start day, with a time or without (`start`,
  `start_time`). It may not come after the due day: the CLI, quick add, the details pane and the
  worker refuse that and name both days. The details pane has a **Start** field (the same day and
  time pickers as Due; each picker stops at the other's day). Rows and cards show "starts Wed"
  while the start day is ahead, "starts today" on it, and nothing once it has passed.
- **Views.** An open task with no due day and a start day after the run date is under Upcoming
  (`--view upcoming`, the panel's Upcoming), not the Inbox (`--view inbox`, No due day). The Today
  view is unchanged: due on or before the run date.
- **CLI.** `add --start <day>`, `edit --start <day|none>` (the words `--due` takes, with a time:
  `mon@9:30`); `--parse` and the inbox read `start:<day>` (an inbox line whose start is after its
  due comes in without the start); `list --start-from`, `--start-to`, `--not-started`, `--started`;
  `list --sort smart|manual|due|start|priority` (default `due`, the order `list` always had). JSON
  has `start` and `start_time` on every task, null when none; `--format line` writes `start:`.
- **Smart order.** Overdue (the oldest first), then due on the run date (by time), then what can
  be worked on by priority, due day and start day, then what starts later by start day. On-hold
  tasks by how long they have waited. The README explains it with a worked example. In the panel
  and the board, **Manual** or **Smart** in the header, kept per view (the sidebar's list, the
  board's list, the board's columns). Sorting never writes `rank`: Manual order stays as
  dragged. In smart order a drag only moves a task to another status (to the end of its manual
  order there).
- **Start reminders.** "Ready to start: <title>" when an open task's start day comes, at its start
  time or at the reminder time, once per task and start day, kept in `reminders.json` (`started`).
  None for done, cancelled or on-hold tasks, nor when due reminders are on and the due reminder
  comes at the same moment or before. Like due reminders, one more than 12 hours late (Orca closed) is recorded and not shown.
  On by default; the switch is in **Statuses** → **Reminders**. It is a plugin setting
  (`startReminders`) not declared in the manifest: a declared setting is one more thing Orca asks
  every user to approve.
- Reminders switched off (due or start) are recorded and not sent, so switching them on again
  brings nothing from the hours before; until 0.6.6 switching due reminders back on could bring
  the day's reminders at once.
- Quick add says so when the Show filter hides the task it added (a `start:` after the view's
  day leaves it without that due day).
- **Full screen.** A layout of the board for a whole surface, from a narrow floating workspace
  (about 700 px) to a maximised one on a large monitor: one compact toolbar (quick add joins it
  from 1280 px), the details docked beside the list or the board from 900 px wide (a third of the
  width, 340 to 480 px) and stacked under them below that, board columns at least 220, 250 or
  290 px that scroll sideways inside the board, never the page. ⤢ and ⤡ in the board's toolbar
  turn it on and off, and the board remembers it with its view, order and filters. Rules in
  `src/board/layout.ts`.
- **Open Full Screen** (⤢ in the panel's header, or the command **Agent Tasks: Open Full
  Screen**): Orca's floating workspace opened maximised (`commands.run` with
  `floatingWorkspace.maximize`) when Orca can (it is switched on and closed), else the board as an
  editor tab of the focused workspace; then the boards switch to full screen, open ones at once and
  one opened later when it starts, each taking a request once. Orca gives a plugin no way
  to open a file in the floating workspace or pick its tab (`editor.open` finds only the
  window's workspaces), so the board shows there once its tab is: the README says how to add it.
- The board file's name, `untitled.agenttasks`, is Orca's: a new-file contribution has no name
  of its own, and the tab shows the file's name. The README says to keep one board tab and come
  back to it.
- Merging keeps the kept task's start day, unless the merged due day comes before it.
- The status bar's tooltip counts the tasks that start on the run date; its text is unchanged.
- The details pane's **Clear** buttons for the due and start days are ✕ icons, so a day and a time
  fit on one line.
- Tests: the field, the line format, the views and filters, the chip, every order (table-driven,
  the README's example among them), the reminder rules, a 0.6.6 `tasks.json` read and written back
  unchanged, the CLI flags, the worker's start reminders over a restart and the switch, and in
  Chrome: Manual and Smart per view, a drop in smart order, the Start field and chip, the switch.
  Full screen: the layout's rules by width (`src/board/layout.test.ts`, table-driven); Open Full
  Screen's two paths and the fallback over the worker; in Chrome at 700 and 1400 px, the stacked
  and docked details, no sideways page scroll, Esc, Cmd+[ and N, and the sidebar's button.

## 0.6.6

**Navigation logging off by default; Cmd+[ for a mouse's back button**

No change to the plugin's data or the access it asks for.

- The `nav …` lines of 0.6.5 are off by default: the page sends nothing about back and forward
  events and the worker writes nothing about them, not even the start line. A plugin setting,
  **Log back and forward events** (`logNavigation`, off), turns them on, as does
  `agentTasksDebugNav(true)` in the frame's console (or `?debug-nav`). The start line comes once
  logging is on, at the start or when it is switched on.
- With 0.6.5's logging, an MX Master's back button sent no event at all to the panel: Orca does
  not pass the mouse's back and forward buttons (buttons 4 and 5) to plugin panels. Set to send the
  keystroke Cmd+[ for Orca alone (in Logi Options+, app-specific settings for Orca: Back button →
  keystroke ⌘[), the button goes back in Agent Tasks. The README's Shortcuts section has the tip,
  and the reference says the same under the panel's keys.
- Tests: the worker writes nothing with the setting off and the console switch off, and writes
  with either on; in Chrome, the back button and Cmd+[ send nothing to the log until `?debug-nav`.

## 0.6.5

**The back button's events in the plugin log**

No change to the plugin's data or the access it asks for.

- The sidebar and the board tell the worker about every event that could be a mouse's back or
  forward gesture, and the worker writes one `nav …` line each to the plugin's log, so `orca
  plugin logs rickyking.agent-tasks` shows what the mouse really sends without opening DevTools.
  On by default. The events: `pointerdown`, `pointerup`, `mousedown`, `mouseup` and `auxclick` of
  button 3 or more (or with `buttons` 8 or 16 held); a key with Cmd, Alt or Ctrl and `[`, `]`,
  Left or Right, and the Browser Back and Forward keys; a sideways wheel of 40 pixels or more;
  `popstate`, `hashchange`, `pagehide`, `beforeunload` and the Navigation API's `navigate`. Each
  line has the type, button and buttons or key and code, the modifiers, the pointer type, the
  surface and view, what it landed on (row, card, details, menu, header, field, page), whether
  the frame had the focus, and what the page did with it. Nothing about tasks, and no key
  outside that list.
- One line when the page starts: that the listeners are attached, on which surface, in which
  views (all of them are one page), and the events.
- Rate limits: the page sends at most 20 lines at once and 2 a second after that, a sideways
  wheel at most once per 500 ms; the worker writes at most 60 a minute and then says how many it
  left out.
- Orca gives plugins no back or navigation event (its own Worktree History Back, Cmd+Alt+Left,
  is handled in Orca's main process and its window has no handler for the mouse's back button),
  so the page's own listeners are the only ones; the reference says so.
- The console logging of 0.6.4 is behind `agentTasksDebugNav(true)` (or `?debug-nav`) only.
- Tests: which events are logged and what a line says (`src/core/nav-log.test.ts`), the worker's
  limit, and in Chrome: the start line, the back button's pointer events over a row with what
  the page did, Cmd+[ and Cmd+Alt+Left, one line for a sideways swipe, and none for a left click
  or typing.

## 0.6.4

**Send from ▷ on a task; the mouse back button on macOS**

No change to the plugin's data or the access it asks for.

- ▷ on a task's row or card (shown on hover or keyboard focus) opens a small menu by the button,
  without opening the task. **Bots**: the bot the send form would pick first (the one chosen last
  for this project, else the project's bot, else Orca), then the others; a paused bot is greyed
  out. **Projects**: the task's own project first when it is one of your Orca Git projects, then
  your other Orca Git projects. One click, or the arrows and Enter, sends at once with the send
  forms' usual choices: to the bot's Home Chat as a handoff, or to the project as a workspace of
  its own with the coding agent chosen there last (Claude Code at first). The task moves to In
  Progress and the bar at the top says what happened. **Only move to In Progress** moves it
  without sending. Esc or a click elsewhere closes the menu, and the keyboard goes back to the
  row. The forms in the details stay for an instruction, a question or another chat.
- A task a bot has (a handoff not taken back), or a closed one, keeps the plain ▷: it moves the
  task to In Progress, as before.
- When a card's icons do not all fit, ▷ comes right after ✓ (Cancelled moves to **…**), so cards
  show it too.
- A workspace can start in another of your Orca projects than the task's own:
  `tasks.projectOffer` and `tasks.sendToProject` take an optional `project`, and the choices are
  remembered for that project. The task keeps its own project.
- The mouse back and forward buttons work from whichever events reach the page. Until 0.6.3 the
  page went back only on the `mouseup` of button 3 or on the Browser Back key. Logi Options+ on
  macOS often sends its Back action as the key Cmd+[ instead, and a frame does not always get the
  mouse events of button 3 (only the pointer events, or only `auxclick`), so nothing happened.
  The page listens on the window, before anything else, for `pointerdown`, `mousedown`,
  `pointerup`, `mouseup` and `auxclick` of buttons 3 and 4, stops all of them, and steps once per
  press on the first release that arrives. Cmd+[ and Cmd+] (also from a field) and Cmd+Left and
  Cmd+Right (not in a field, where they move the caret) are Back and Forward too.
- To see what a mouse sends, the page logs `agent-tasks nav` lines to the console of its frame
  for buttons 3 and up and for every key it takes as Back or Forward; `agentTasksDebugNav(true)`
  in that console (or `?debug-nav`) logs every mouse button and every key with Cmd, Ctrl or Alt.
  A swipe gesture never reaches the page.
- After the list redraws (a change from the worker, an agent or the CLI), the keyboard stays on
  the task's row or card it was on.
- Tests: the send menu's choices and order (`src/board/send-menu.test.ts`), a project other than
  the task's own through the worker, and in Chrome: opening the menu, choosing a bot, choosing a
  project with the keyboard, Esc, a click elsewhere, a task with a bot, and a card on the board in
  the dark theme; the back button as pointer events only, mouse events only, `auxclick` only, and
  Cmd+[, Cmd+] and Cmd+Left. Screenshots of the menu from demo data:
  `docs/screenshots/send-menu-light.png` and `send-menu-dark.png`.

## 0.6.3

**Collect tasks from anywhere**

No change to what the plugin does, its data or the access it asks for.

- The README and the manifest's description tell what the plugin is for: Orca's own task view
  works with GitHub issues and Linear, and Agent Tasks gathers tasks from every other app into one
  board. An Orca bot collects them on a schedule, you hand each one to a bot or start it in its
  project from the board, and the bot's or agent's state comes back to the task.
- README: a section, **Collect tasks from anywhere**, on how a scheduled Orca automation uses
  `orca-tasks add --source <link> --dedupe` to pull tasks from other apps, with two example
  prompts. The apps are examples the bot reads with its own tools; the plugin has no connectors.
- A flyer, `docs/flyer/flyer.html` (one self-contained page, light and dark, made-up tasks), is
  the plugin page's cover: `docs/flyer/render.sh` renders it to `docs/screenshots/cover.png`. It
  embeds Overpass and Overpass Mono (SIL Open Font License 1.1); `THIRD_PARTY_NOTICES.md` carries
  their licence.
- Links to Orca's site point to `orca.dev`, where `onorca.dev` moved, and the directory listing
  to `https://orca.dev/plugins/rickyking/orca-tasks`.
- Tests: a DevTools command in the browser test that gets no answer fails after 20 s, and CI
  stops a job after 10 minutes, so a lost answer from Chrome no longer holds a run for hours.

## 0.6.2

**Prepared for publishing**

No change to what the plugin does, its data or the access it asks for.

- README for people new to it: what it does, screenshots, `orca plugin install
  rickyking/orca-tasks`, the requirements (Orca 1.4.259, Node 22.18), the access it asks for and
  why, privacy (Suggest merges sends open tasks' fields to Claude Code, which sends them to
  Anthropic's API), the CLI, where the data lives, and how to uninstall. The full reference moved to
  `docs/reference.md`, and loading a checkout, tests and releasing to `docs/development.md`.
- Screenshots from made-up demo data (`src/board/test/demo-data.ts`, taken with
  `AGENT_TASKS_README_SHOTS=docs/screenshots npm run test:browser`), light and dark.
- Manifest: a shorter description, `homepage`, a `cover` image and four `screenshots` for the
  plugin page.
- LICENSE names the copyright holder; `THIRD_PARTY_NOTICES.md` carries Lucide's licence (with
  Feather's) for the board's icons; the credit to ToDos for Orca stays.
- Examples, tests, help text and the quick add placeholder use generic names and sources
  (`online-store`, `chat:<id>`, `issue:<id>`, an issue URL) instead of ones from a real setup.

## 0.6.1

**Quick actions on hover**

- In the sidebar and on the board (list rows and cards), pointing at a task shows small icon
  buttons at its right edge, as Orca's own bot panel does. Moving to it with the keys shows them
  too. They are laid over the row and fade in, so nothing moves, and are hidden otherwise.
- **One icon per status** the task can move to (every one of yours but its own), in your order,
  with your status's name as the tooltip: ✓ done, a clock on hold, ✕ cancelled, ▶ In Progress,
  ○ another open status. A click moves the task (as the status menu does) and does not open it.
  Pending keeps how on hold works: the task is on hold, and **Waiting on** in its details says on
  whom.
- When they do not all fit (a sidebar row 4, a card 3, a board list row 6), your first done,
  on-hold and cancelled statuses come first, and the rest go to **…**. **…** also has **Open**,
  **Send to a bot…**, **Send to the project…**, **Merge…** and **Pick for a merge**.
- **P** moves the task under the cursor (or the open one) to your first on-hold status (Pending),
  and back to your first open one when it is on hold already. **C** does the same with your first
  cancelled status; without one it says so. X and Space stay done and reopen. In the **?** list
  and the README ("Quick actions", "In the panel and on the board").

**Tests**

- `src/board/quick.test.ts`: which icons a task gets in which order, what goes to "…", a deleted
  Cancelled, and where P and C go. `keys.test.ts`: P and C, never in a field.
- In Chrome, with a real mouse: hidden until hovered, shown on hover and on keyboard focus, only
  on the hovered row, nothing moves; the icons and their names; Done and Pending by click, and
  the task does not open; "…" and Send to a bot…; P, C and C again; the board's cards and their
  "…" (Move to In Progress).
- No new access.

## 0.6.0

**Suggest merges**

- A **Suggest merges** button (✦ in the sidebar's header, **Suggest merges** on the board) asks
  Claude Code which open tasks look like duplicates. It answers groups, the surest first, each
  with the task to keep, a one-line reason and a confidence.
- **Review merge…** opens the existing merge confirm step with the group filled in (the task to
  keep, the earliest due day, the highest priority). Nothing merges until you press **Merge into
  …** there. **Dismiss** hides a group, and its pairs of tasks are not suggested again
  (`~/.orca-tasks/merge-dismissed.json`). A group whose tasks were merged since drops out; Esc or
  the mouse back button closes the list.
- `orca-tasks suggest-merges [--json] [--timeout <seconds>]` prints the same groups, each with its
  `orca-tasks merge` command, and merges nothing.
- How it runs: the worker (or the CLI) runs `claude --print` once as a child process, as it runs
  `orca`, with the prompt on standard input. That needs no terminal, no chat and no new Orca
  access, and no temp file is left behind. A bot was the other choice, but its answer would land
  in a chat to be read back, and the tasks would go into the bot's chat history. Claude Code runs
  with no tools (`--tools ""`), no MCP servers, no saved session, from the temp folder, and is
  looked for on PATH and where it installs itself (Orca started from the Dock has a short PATH).
  It may take up to 3 minutes; one run at a time (the sidebar and the board share it).
- Errors say what to do: Claude Code missing (install it and sign in once), an error from it, no
  answer in time, or an answer that is not the JSON asked for. Ids it makes up are dropped, and a
  task is in at most one group.
- **Data**: only open tasks (at most 300), and only their id, title, notes (the first 1000
  characters), sources, tags, project, due day and status. Claude Code sends them to Anthropic's API
  under your own Claude Code sign-in. README: "Suggest merges" and "Access".

**Sending to a bot goes to its Home Chat**

- The send form's **Chat** starts at **The bot's Home Chat** (its main chat, now listed first)
  instead of a new chat; a new chat or the chat it had before are still there. `orca-tasks send`
  without `--chat` sends to the Home Chat too (`--chat new` for a chat of its own). Status
  messages already went there. Sending to the project (a new workspace) is unchanged.
- Remembered choices keep working: a chat chosen from 0.6.0 on is kept (`chatChosen` in
  `~/.orca-tasks/send-prefs.json`). A project whose remembered chat is "a new chat" from 0.5.1 or
  earlier, when that was where the form started, starts at the Home Chat once. "The chat it had
  before" for a task without one now falls back to the Home Chat, not a new chat.

**The mouse back button**

- In the sidebar and on the board, the mouse's **back** button (button 3, the thumb button of a
  Logitech MX Master) goes back: it closes what is on top as Esc does (the status menu, the
  shortcuts, a form, asking first when an instruction was typed, the merge suggestions, the
  details, Statuses, the picked tasks), then goes back to the view before (the Show filter, the
  project, list or board). **Forward** (button 4) goes forward again, and reopens a task Back
  closed. The Browser Back and Browser Forward keys do the same.
- The page keeps that history itself (up to 50 views). It stops the button's own "go back", so
  the panel or the board is never navigated away, and it adds no entries to Orca's history.
- In the **?** list and the README's Shortcuts.

**In Progress pulses**

- The coloured dot of a task in **In Progress** (the status of that name, or the one that started
  as In Progress) pulses softly in its colour, about every 1.8 s, in the sidebar and on the board.
  The other statuses stay still, and so does it when the system asks for less motion
  (`prefers-reduced-motion`).

**Tests**

- `src/core/suggest.test.ts`, with a stand-in for Claude Code (`src/core/test/stub-agent.ts`):
  good JSON, JSON in a fence, bad JSON, an error, a timeout and a missing agent; only open tasks
  and only their fields in the prompt; the arguments (no tools, no MCP); unknown ids and overlaps;
  dismissed pairs; and the CLI. Over Orca's mock host, the worker's `tasks.suggestMerges` (one run
  for two presses) and `tasks.dismissMerge`. In Chrome: the list, Review merge, Dismiss, Esc,
  "not installed", the board's button, and the pulse with and without reduced motion.
- The Home Chat default: the form (`initialChat`, `rememberedChat`, `settleBotForm`), the worker's
  remembered choices including 0.5.1 prefs, and `orca-tasks send` with and without `--chat`.
- The back button: `src/board/history.test.ts` (what Back closes, the view history, Forward, the
  button events), and in Chrome with real button 3/4 presses: the details, the filters, a send
  form with a typed instruction, the board's list or board, the Browser Back key, and that the
  page stays where it was with no history entry added. Without the page stopping it, Chrome does
  go back to the page before, so this test catches it.
- No new access: the plugin's capabilities are unchanged.

## 0.5.1

**Keys in the panel and on the board**

- **Esc closes the open task**, also when the focus is in one of its fields: what you typed there
  is saved first (fields save when they are left, as before). Esc closes what is on top first:
  the status menu, the shortcuts list, a send or merge form, then the details, Statuses, then the
  picked tasks. Before, Esc in a field only left it, so closing took a second Esc.
- Esc never drops typed text without a word: a send form with an instruction typed in it says so
  on the first Esc ("Press Esc again to discard it") and closes on the second. Quick add and search
  keep their text.
- **J/K or ↑/↓ move a cursor** through the tasks without opening them (the sidebar's details
  would cover the list); **Enter** opens the task under it. With the details open they follow, as
  before, unless a send or merge form is open there.
- **X or Space** ticks the task under the cursor (or the open one), **N** goes to quick add (in the
  sidebar **/** too: it has no search box), **/** searches on the board, **V** switches list and
  board there (no longer in the sidebar, which is always a list).
- **Cmd/Ctrl+Enter** saves the field of the details you are in and keeps them open (it did that
  only in the notes), and sends an open send form.
- **?** (and a **?** button in the header) shows the keys. README: "In the panel and on the board"
  under Shortcuts.
- Keys typed in a text field, a select or a checkbox are never taken as shortcuts (except Esc and
  Cmd/Ctrl+Enter); a focused button keeps Enter and Space.
- These are the page's own keys, not Orca keybindings: no new access.

**Sending moves the task to In Progress**

- Sending a task to a bot or to its project now moves it to **In Progress** unless you choose
  otherwise: the send forms' **Then** starts there, and `orca-tasks send` (with or without
  `--to-project`) does the same without `--state`. `--keep-state` leaves the status as it is.
- In Progress is your open status of that name (any case), or the one that started as In Progress
  if you renamed it. If you deleted it, nothing moves: Then starts at "Leave the status as it is"
  and the CLI leaves it.
- Per-project remembered choices keep working: a status chosen last time, or "Leave the status as
  it is", is where the form starts. That choice is now kept as `keepState` in
  `~/.orca-tasks/send-prefs.json`; a project last sent from 0.5.0 or earlier (when leaving it was
  the only default) starts at In Progress.
- The worker runs `orca-tasks send … --keep-state` when the form says to leave the status.
- Scripts that only list, add and complete tasks do not send, so their use of the CLI is unchanged.

**Tests**

- `src/board/keys.test.ts`: every key on the page, in each kind of field (never a shortcut there),
  with modifiers and on buttons; the order Esc closes things in, the typed-instruction warning,
  Cmd/Ctrl+Enter, and the cursor.
- The browser test drives the keys in the sidebar and on the board in Chrome: J/K, Enter, X,
  Space, typing in quick add, Esc in the notes (saved), Cmd+Enter, the send form's warning, ?, and
  the status menu; the send form starts at In Progress.
- The default and its fallbacks (renamed, deleted, remembered, pre-0.5.1 prefs) in
  `src/send-form.test.ts`, the CLI's `send` and `send --to-project` with and without
  `--keep-state`, and, over Orca's mock host, `--keep-state` from the worker and the remembered
  choice.

## 0.5.0

**Fix: Send from the panel and the board**

- Pressing **Send to <bot>** with an empty instruction showed "input: Invalid input" and sent
  nothing (the CLI's `orca-tasks send … --dry-run` of the same send worked). The panel sent the
  instruction as `note: undefined` when it was empty. Orca's `plugin.request` takes only JSON (it
  checks `input` with `z.json()`), and `undefined` is not JSON, so Orca refused the whole request
  before it reached the worker, and printed the first problem as `<path>: <zod message>`. The other
  choices (Home Chat, leave the status, notes on) were fine.
- The send request is now built in one place (`src/core/send-input.ts`) with nothing left
  undefined; every request from the sidebar and the board also drops `undefined` fields first
  (quick add sent `project: undefined` with no project filter set). The worker checks the
  request field by field and names the form's field when it refuses one ("Chat: a status message
  cannot start a new chat", "Then: there is no status reviewing"); a refusal from Orca reads as
  the field and why instead of "input: Invalid input".
- The sidebar records its sends as `by: panel` (it said `board`).

**Send to the project**

- Besides a bot, a task can go to its project: **Send to the project…** in its details starts a
  new Orca workspace (a branch of the task's Git project) with Claude Code (default) or Codex, and
  the agent's first prompt is the task (your instruction, title, due, priority, tags, sources,
  notes, task id). Optionally moves the task to a status. The task records it (`workspaces`), shows
  what the workspace's agent is doing (working, waiting for your permission, done, idle, asleep,
  removed) and has **Open the workspace**. Nothing starts until you press the button.
- CLI: `orca-tasks send <id> --to-project [--agent claude|codex] [--note] [--no-notes] [--state]
  [--open] [--dry-run]`, with `orca worktree create`.

**Merge duplicates**

- Pick tasks with Cmd-, Ctrl- or Shift-click in the sidebar or on the board (or **Merge…** on a
  task), choose the one to keep, check the due day, priority and created date, and merge. The kept
  task keeps its title and status and gets the others' notes (under "Merged from <title> (<id>)"),
  sources, tags, bot and workspace history, the earliest created date, the earliest due day and the
  highest priority. The others move to Cancelled with `merged_into`; they stay findable.
- `orca-tasks merge <keep> <id> [<id>…] [--due] [--priority] [--created] [--dry-run]`, and
  `merge --undo` for the latest merge (when none of its tasks changed since). `get <old id>` points
  to the kept task.
- `add --dedupe` treats a source held by a kept task, or by a task merged into it, as a duplicate
  and answers the kept task, so an agent that adds with `--dedupe` never re-creates a merged task. `list --source`
  finds it too. Every other command and field works as before.

**Data**

- No new schema: `workspaces`, `sources`, `merged_into`, `merged_at` and `merged_from` are only on
  the tasks they apply to, `last_merge` on the file after a merge. 0.4.x keeps them as unknown
  fields.

**Tests**

- `src/send-form.test.ts`: every combination the bot form can produce (each kind, each chat, empty
  and non-empty instruction, every Then, notes on and off, from the sidebar and the board) is plain
  JSON, accepted by the worker as sent, and makes an `orca-tasks send` the CLI takes; the same for
  the project form; the 0.4.2 request is shown to be the one Orca refuses.
- The browser test drives the real send form through every chat, Then, instruction and notes
  choice against a stand-in worker that refuses non-JSON input as Orca does, and picks and merges
  two tasks.
- Merge rules, dedupe after a merge, undo, the CLI's `merge` and `send --to-project`, and, over
  Orca's mock host, the worker's project send (workspace, status, open, missing capabilities),
  merge and field-named refusals.

**Access**

- Two new capabilities, `workspace:create` and `agent:launch`, for Send to the project only. Orca
  asks to approve the update; until then the form says what to approve and sends nothing. Needs
  Orca 1.4.259 or newer (`engines.orca`).

## 0.4.2

**Shortcuts**

- **Agent Tasks: Show or Hide Sidebar**, a new command on Cmd+Shift+U (Ctrl+Shift+U on Windows
  and Linux): it shows or hides the right sidebar, as Orca's Toggle Right Sidebar (Cmd+L) does.
  The sidebar opens on the tab it showed last, so pick Agent Tasks there once and the shortcut
  brings it back. Orca gives plugins no way to select their own panel, so it cannot switch to
  Agent Tasks from another tab such as Files.
- **Agent Tasks: Open Board** gets Cmd+Shift+X (Ctrl+Shift+X).
- Neither chord is one of Orca's own shortcuts or the code editor's. Change or remove them in
  Settings → Shortcuts → Plugins. The README has a [Shortcuts](README.md#shortcuts) section.

**Tests**

- `src/manifest.test.ts` (in `npm test`): every shortcut runs a command of the plugin, none is one
  of Orca's default chords or Ctrl+Alt (AltGr on Windows and Linux), the README lists them, and
  the version agrees across the manifest, `package.json`, the CLI and the worker.

**Access**

- No new capabilities. The sidebar command runs Orca's built-in action without starting the
  worker. Orca may ask to approve the update again, because it adds a command and shortcuts.

## 0.4.1

**Drag and drop that works**

- In 0.4.0 dragging did not work: on the board a card dragged to another column never landed, and
  the sidebar could not drag at all. The board used the browser's drag and drop (`draggable`,
  `dragstart`, `drop`), which does not arrive reliably in the isolated frame Orca shows a custom
  editor in, and the sidebar was an Orca components panel, which has no dragging. (The list
  view's dragging in the 0.4.0 notes was never merged.)
- Dragging now uses pointer events, which reach the frame like any click, in the sidebar and on
  the board:
  - drag a task onto another status section (a collapsed one by its header, which then opens) or
    another column to change its status;
  - drag it up or down within its section or column to put it in order;
  - drag a status by its grip in Statuses to reorder the statuses.
  The target is outlined and a line shows where the task will land; a short move is still a click;
  Escape cancels; the list scrolls near its edges.
- Without dragging: the coloured dot on every task opens a menu of the statuses.
- The sidebar is now the board's page in a narrow mode (an HTML panel): sections per status,
  Show filter, overdue toggle, Group by project, quick add, the Board button, Statuses, and the
  task's details (status, due, priority, project, tags, notes and checklist, the bot and the send
  form, hold, delete) in place of the list. Typing `@` in quick add no longer suggests projects
  there.
- What the sidebar and the board show (open sections, filters) is also kept by the worker
  (`~/.orca-tasks/ui-state.json`), since an isolated frame may not keep its own storage.

**Data**

- Tasks dragged into place get `rank` (their place within their status). Tasks without one come
  first in the sidebar and the board, in the usual order. The CLI's order and every field
  scripts read are unchanged. Changing a task's status another way drops its `rank`.

**Tests**

- `npm run test:browser` (also in CI): the sidebar and the board in headless Chrome, dragged with
  real mouse input, against a stand-in worker with demo tasks. Unit tests for the drag helpers,
  the section order and the store's move.

**Access**

- No new capabilities. The sidebar panel changes from `ui: "components"` to `ui: "html"`, so Orca
  may ask to approve the update again.

## 0.4.0

**Your own statuses**

- Tasks are in statuses you choose: **To Do**, **In Progress**, **Pending**, **Done** and
  **Cancelled** to start with. Add, rename, recolour (gray, blue, purple, teal, green, amber,
  orange, red, pink), reorder and delete them, and give each a kind: open, on hold (open, waiting
  on someone), done or cancelled (both closed). In the sidebar (**Statuses**, at the bottom), on
  the board (the **Statuses** button) or with `orca-tasks statuses`. At least one open, one on-hold
  and one done status always stay; deleting one moves its tasks to another of the same kind.
- The sidebar's sections and the board's columns are the statuses, in your order; closed ones
  start collapsed and are left out when the due filter shows only open work. The editor and the
  details pane have a **Status** field, and dragging a card to a column moves it there. Sending a
  task to a bot no longer moves it to a section by itself (see below); a bot that has answered is
  still marked "answered".
- CLI: `statuses` (list, with counts), `statuses add <name> [--kind] [--color] [--position]`,
  `statuses edit <status> [--name] [--kind] [--color] [--position]`, `statuses rm <status>
  [--move-to]`; `--state <status>` on `add`, `edit` and `list` (a comma list on `list`); `edit --on
  <text>`. Text output names the status only when it is not the first of its kind, and prints a
  cancelled task as `[-]`.

**Send to a bot: options**

- The bot button opens a small form: the bot (the task's project bot first, then Orca, then any
  other), **As** a handoff (the bot owns the job), a question (it only answers) or a status message
  (for its information), **Chat** (a new chat, the Home Chat, or the chat the task was in before),
  an **Instruction** above the task ("check progress"), **Include the notes**, and **Then** (leave
  the status, or move the task to a status; to Pending it waits on the bot). The last choices are
  remembered per project (`~/.orca-tasks/send-prefs.json`), not the instruction.
- `orca-tasks send` has the same: `--type handoff|question|status` (Orca's `--type`), `--chat
  new|home|last|<chat id>`, `--no-notes` and `--state <status>`. A status message goes to the Home
  Chat by default and cannot start a new chat (Orca does not allow it). `--dry-run` shows all of
  it.
- Each handoff records its `type`, and `chat` can be `existing`. A status message does not count
  as the bot having the task (`--with-bot`, the bot's state on the row).

**Data**

- Schema 3: the file has `statuses`, and every task `state` (its status's id), `state_name` and
  `closed_at`. The worker migrates the file when it starts: done → Done, on hold or waiting on
  someone → Pending, the rest → To Do. A test covers it.
- Every 0.3.0 field keeps its meaning: `status` is still `open`, `hold` or `done` (done and
  cancelled statuses both report `done`), `done_at` is set only for a completed task (a cancelled
  one has `closed_at` and no `done_at`, so `--done-since` leaves it out), and on-hold statuses
  keep `waiting_on` and `held_at`. `hold`, `unhold`, `done` and `undone` move a task to the first
  status of the kind they mean. Every command and option of 0.3.0 works as before. `version`
  stays 1; when 0.3.0 changes a task after the migration, its fields win.

**Fixes**

- The panel showed an error from an action (a refused edit, a failed send) only until the list
  reloaded a moment later; it now stays until the next action.

**Access**

- No new capabilities. The worker also keeps `~/.orca-tasks/send-prefs.json`.

## 0.3.0

**Send a task to a bot**

- A task can be handed to an Orca bot: the bot of its project (a bot named after the project, or
  whose "what it is for" names it), the main bot "Orca", or any other. From the panel (the bot
  button on a row), the board (Send to a bot… in the details pane) or the CLI (`orca-tasks send`).
  It goes out with `orca orchestration send --to bot:<name> --type handoff`, in a new chat of its
  own by default (`--chat new`) or the bot's Home Chat. Nothing is sent until you press Send or run
  the command. Orca's mail needs a sender, which only an Orca terminal has, so Send in the panel or
  the board runs `orca-tasks send` in a background terminal of the focused workspace and closes it
  once the handoff is recorded.
- The task records each handoff (`handoffs`: bot, chat, chat id, message id, when, from where) and
  sits under **In progress** while the bot has it. The worker reads the bot's chat every minute
  (`orca agent read`) and shows its state and latest reply; when the bot has finished or waits on
  you, the task is back under **Needs you** with "answered". **Take back** ends a handoff.
- CLI: `bots [<id>]`, `send <id> [--to <bot>] [--chat new|home] [--note <text>] [--dry-run]`,
  `bot-status <id>`, `take-back <id>`, and `list --with-bot` / `--no-bot`.

**The board (center tab)**

- A custom editor for `.agenttasks` files: + in the tab bar → **Open Agent Tasks board**. List and
  board views (columns Needs you, In progress, On hold, Done; drag a card to move it), a details
  pane (title, due day and time, priority, project, tags, notes with a ticking checklist, the bot
  section, source, delete), search, a due filter, a project filter, quick add and keyboard keys
  (J/K, X, V, N, /, Esc). It uses Orca's theme colours, fonts and control sizes.
- The layout ideas (list and board, details pane, chips, quick add, the overdue toggle, the status
  count) come from [uttam-gelot/orca-todos](https://github.com/uttam-gelot/orca-todos) (MIT). No
  code was copied.

**Due dates, reminders, checklists**

- A due day can carry a time (`due_time`, `HH:MM`): `--due fri@15:30`, `--due 2026-11-25T09:00`,
  `--time 9am`, `due:fri@15:30` in a line. A task due today at a time already past is overdue.
- Quick add in the panel and the board also reads `@today`, `@tomorrow`, `@fri`, `@2026-11-25` (and
  `@fri@15:30`) as the due day, and `!u`, `!h`, `!m`, `!l` as priorities. The inbox and
  `add --parse` keep `@` for projects.
- Reminders: the worker shows an Orca notification when an open task comes due, at its time or at
  the reminder time (default 9:00) on its day. Settings **Due reminders** and **Reminder time**.
  Nothing is sent for what was already due when 0.3.0 first ran, and nothing twice.
- `- [ ]` / `- [x]` lines in notes are a checklist: rows and cards show `2/5`, and the editor and
  the details pane tick items in place.

**Sidebar and status bar**

- The sidebar's Today / Upcoming / Inbox / Done tabs are now collapsible sections, as in Orca's bot
  panel: **Needs you**, **In progress**, **On hold**, **Done**, each with a count and "Show N more"
  when long. Which ones are open is remembered; Done starts closed. A **Show** filter (All, Due
  today, Overdue, Upcoming, No due day) and the overdue count button take the place of the tabs.
- The status bar reads `12 open · 3 high · 2 overdue` (high counts urgent and high); its tooltip
  has today's count, on hold and with a bot.

**Data**

- Schema 2: every task has `due_time` (null) and `handoffs` (`[]`), and the file records
  `"schema": 2`. The worker migrates a 0.1.0 or 0.2.0 file when it starts; reading migrates in
  memory before that. `version` stays 1, so 0.2.0 still reads and writes the file and keeps the new
  fields. A test covers the migration.
- The CLI's commands, options and text output are unchanged for tasks without the new fields;
  JSON output has the two new fields. `list --overdue` also counts tasks due earlier today at a
  time already past.

**Access**

- New capabilities: `notifications:show` for reminders, and `terminal:send` and `terminal:read` for
  the terminal Send runs `orca-tasks send` in. Updating asks for approval again.
- The worker runs Orca's CLI (`orca bot list`, `orca orchestration send`, `orca bot chats`, `orca
  agent read`) for bots; it finds `orca` on PATH or in `/Applications/Orca.app`.

## 0.2.0

- Orca projects: a task's project is stored as the Orca project's exact name; group by project;
  a project group opens the project's workspace.
- On hold: a task can wait on someone's input, in its own section, never overdue.

## 0.1.0

- The task panel, the `orca-tasks` CLI, the locked JSON store and the Simple Todo inbox.
