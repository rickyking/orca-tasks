# Handoff Board for Orca

**Every task from every app, on one board your agents can work.**

![A bot adds three tasks to the board, one goes to Claude Code in a new worktree and shows it working, and Triage with AI merges a duplicate. Made-up tasks.](docs/screenshots/demo.gif)

```sh
orca plugin install rickyking/orca-tasks
```

Or find it in [Orca's plugins](https://orca.dev/plugins/rickyking/orca-tasks). See [Install](#install)
for the approval step.

Your tasks are spread over many apps: reminders on your phone, requests in chat, tickets in a
tracker, flagged email, action items in meeting notes. Orca's own task view works with GitHub
issues and Linear. Handoff Board gives everything else one place in [Orca](https://orca.dev),
and lets your agents work on it from both ends:

1. **Collect.** An Orca bot runs on a schedule, reads the apps it has tools for, and adds what it
   finds with the `orca-tasks` CLI. Each task keeps a link to where it came from, and `--dedupe`
   adds it only once, however often the bot runs. See
   [Collect tasks from anywhere](#collect-tasks-from-anywhere).
2. **One board.** The tasks land in one list: a panel in the right sidebar and a board in a center
   tab, with statuses of your own, start and due dates, reminders and checklists, in your own
   order or a smart one. You add and edit tasks there too.
3. **Dispatch.** From the same view, hand a task to one of your Orca bots, or start it in its
   project: a workspace of its own with Claude Code or Codex, the task as its first prompt.
4. **Status comes back.** The task shows the bot's state and latest reply, or what the project's
   agent is doing. Agents finish tasks with the same CLI, and you see it on the board.

| **1 · Collect** | **2 · One board** |
|---|---|
| ![A scheduled Orca bot adds the requests it finds in chat, email, tickets, reminders and meeting notes, each once](docs/screenshots/listing-collect.png) | ![The board, a column per status, with a bot and an agent at work on cards](docs/screenshots/listing-board.png) |
| **3 · Hand it off** | **4 · Triage with AI** |
| ![A task's send form: Claude Code in a new worktree or branch of its project, its status back on the task, or a bot](docs/screenshots/listing-handoff.png) | ![Triage with AI: the same request from mail and chat to merge, and a change before and after with its reason](docs/screenshots/listing-triage.png) |

Everything reads and writes one file, `~/.orca-tasks/tasks.json`. When a bot adds a task you see it
within a couple of seconds, and when you tick one off the bot sees that too.

![Handoff Board: the name and tagline beside the board, with a bot adding tasks from chat, email and a tracker, and Claude Code at work on one](docs/screenshots/cover.png)

## What it does

- **Statuses of your own.** You start with To Do, In Progress, Pending, Done and Cancelled. You
  can add, rename, recolour, reorder and delete them. Each one is open, on hold (waiting on
  someone), done or cancelled.
- **A sidebar panel and a board.** The panel has a section per status and a due filter. The board
  has a list and columns, a details pane, search and filters. In both you drag tasks between
  statuses or into order, and hover a task for quick actions. The top area is compact: quick
  add, the filters and the AI button stay one click away, and **⋯** holds what you set less often
  (the order, grouping by project, Statuses, the shortcuts). See [The top area](#the-top-area).
- **Tasks.** A task has a title, notes, a planned start day and a due day (each with an optional
  time), a priority, a project, tags and a source (where it came from). `- [ ] step` lines in the
  notes become a checklist with progress. Quick add reads
  `Call Alice !high @ops #chat @fri@15:30 start:wed`.
- **Start days.** A task that starts later shows "starts Wed" on its row and card until that day,
  sits under Upcoming rather than the Inbox when it has no due day, and comes after the work you
  can do on the run date in the smart order (below). A start day may not come after the due day:
  the CLI, the panel and the board refuse it and say why.
- **Quick triage.** The coloured dot on a task (its row, its card, or its open details) opens
  one menu for its status, priority, start day and due day, with keys for each (T opens it on
  the task under the cursor). It stays open, so priority, then start, then due is one click each.
  Every one-click day shows its date and weekday (`Tue 2026-12-01`); a date picker and Clear are
  beside them. See [Quick triage](docs/reference.md#quick-triage).
- **Triage with AI.** One button asks Claude Code which open tasks look like duplicates, and,
  per task in To Do, for a priority, a start day (spread over the days), a due day only where the
  task's own text gives one, a move to Pending, a project, or a flag to close it, each with a
  reason. One review shows the duplicates to merge, then the changes (before → after): accept,
  merge, edit, skip, mark done or delete each, or accept all the changes shown, and undo one
  action or the whole run, by mouse or by keys. Nothing changes until you accept. See
  [Triage with AI](#triage-with-ai).
- **Manual or smart order.** Within each status you drag tasks into your own order, or switch the
  view to the smart order (see [Smart order](#smart-order)). The sidebar's list, the board's list
  and the board's columns each keep their own choice, and your manual order stays as you left it.
- **Floating workspace or main area.** The board lives in Orca's floating workspace
  (recommended) or as a tab of a workspace, and fits either, from a narrow panel to a large
  monitor. See [Where to open the board](#where-to-open-the-board).
- **Reminders.** You get an Orca notification when an open task comes due, and "Ready to start"
  when its start day comes. The status bar shows `12 open · 3 high · 2 overdue`; a click on it
  shows Handoff Board in the sidebar (see [Shortcuts](docs/reference.md#shortcuts)).
- **Send to a bot.** Hand a task to the bot of its Orca project, the main bot "Orca", or any other.
  It can go as a handoff (the bot owns the job), a question or a status message. The task keeps
  the bot's state and latest reply.
- **Send to the project.** Start Claude Code or Codex on the task in its Git project, with the task
  as the agent's first prompt. **Work in** a new worktree (an Orca workspace of its own), or on a
  new branch off main or dev in the project's own checkout, no new worktree; the agent stops and
  reports if the checkout has uncommitted changes. Each project remembers which.
- **Send in one click.** ▷ on a task's row or card opens a menu of your bots and projects, without
  opening the task: pick one and the task goes to that bot's Home Chat, or to that project in a
  new worktree or on a new branch off a base you pick, and moves to In Progress.
- **Merge duplicates.** Pick tasks to fold into one. Notes, sources, tags and history come along,
  and the merge can be undone. **Triage with AI** finds likely duplicates for you, and nothing
  merges until you confirm.
- **A CLI for agents.** `orca-tasks` can list, add, edit, complete, hold, send and merge tasks,
  with JSON output, stable ids and documented exit codes.

![Sending a task to the project's bot from its details](docs/screenshots/send-light.png)

![The send menu of ▷ on a task: its project's bot, Orca and the other bots, then its project and the other projects, each once per base branch, and Work in: a new worktree or a new branch in its checkout](docs/screenshots/send-menu-light.png)

![Send to the project from a task's details: Agent, Work in a new branch in its checkout, Base dev, Then](docs/screenshots/send-project-light.png)

![The triage menu of a card on the board: its status, priority, start and due, each one-click day written with its weekday and its key beside it](docs/screenshots/triage-board-light.png)

*Quick triage: the status dot on a task sets its status, priority, start and due in one menu.*

Everything is described in detail in the [reference](docs/reference.md).

## Triage with AI

![The board's toolbar with its Triage with AI button](docs/screenshots/ai-triage-action-light.png)

*One button in the top area: ✦ in the sidebar, **Triage with AI** on the board.*

**Triage with AI** asks Claude Code two things at once: which open tasks look like duplicates,
and what to set on each task in To Do. It shows one review in place of the list or the board:
the duplicates first, then the changes. While Claude Code works, the panel shows how long it has
taken; **Cancel** stops it. Since 1.0.0 it also finds the duplicates Suggest merges used to (1.0.0 called it Tidy up with AI).

- **A duplicate row** names the task to keep and the ones to fold into it (with their sources),
  what the kept task's due day and priority become, a one-line reason and a confidence, with
  **Merge**, **Edit**, **Skip**, **Done** and **Delete**:
  - **Merge** folds the others into the kept task as [merging](docs/reference.md#merging) does
    (notes, sources, tags, history; the others are cancelled and point to it).
  - **Edit** chooses the task to keep, its due day (the earliest, its own, none) and its priority
    (the highest, its own), then **Merge as edited**.
  - **Skip** says they are not duplicates: the next run does not suggest them again.
  - **Done** merges them, then marks the kept task done.
  - **Delete** asks once, then deletes the other copies without merging.
- **A change row** shows its task's changes as before → after (`Start — → Wed 2026-12-02`), a
  one-line reason and a confidence, with **Accept**, **Edit**, **Skip**, **Done**, **In
  Progress** and **Delete**. **Done** moves the task to Done at once, as `orca-tasks done` does;
  **In Progress** (since 1.2.2) moves it to In Progress at once, as its status menu would, whatever
  the row suggests, and is left out when the task is in In Progress already; **Delete** asks once, then
  deletes the task as `orca-tasks rm` does. Claude Code may flag a task as **Looks safe to
  delete** (an empty test task, one its own text calls obsolete); only your press deletes it.
- **Accept all shown** takes every change row still waiting, in one write. It never merges, marks
  done or deletes, and moves a task to In Progress only when its row suggests it: duplicates are merged one row at a time. Rows stay where they are when acted
  on. **Undo last triage** puts back everything accepted, merged, marked done, moved to In Progress and deleted from
  the run, in one step.
- **⌘Z (Ctrl+Z) undoes one action at a time**: a merge, an accept, an edit accepted, a skip or
  restore, Done, In Progress or a delete (a deleted task comes back with its id, fields, notes and place), and
  **Accept all shown** as one. A merge comes back whole: both tasks as they were, or, when one of
  them changed since, neither. The row waits again and a notice says what was undone, with
  **Redo** (⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y). **Undo** and **Redo** also sit at the top of the review.
  The steps are kept beside the run, so they survive leaving and coming back and are the same in
  the sidebar, on the board and in the floating workspace. In a text field ⌘Z stays the field's
  own.
- **What a change can be**: the priority; the planned start day, spread by priority and by the
  work already planned; the due day, only when the task's own text gives one (the row says which
  words); a move to In Progress, with why work looks under way (its start day has come, it is
  with a bot or a coding agent, its notes or checklist show work begun, or it is due within 2
  working days and plainly next; since 1.2.0); a move to Pending, with what it waits on; the
  project, only one of yours. A move is a change like the others: **Accept**, **Edit** (a
  checkbox), **Accept all shown** and ⌘Z take it. **Done** is a
  flag pointing at the row's **Done**; **Cancelled** is a flag with its own **Mark Cancelled**.
- **Checked**: unknown tasks, statuses or projects, days in the past, a start after the due, a
  due day the task's text does not give, and a move to In Progress without why or for a task that
  starts after the run date are dropped, and the review says what was dropped. If one
  of the two questions gets no usable answer, the other's rows still show, with a warning.
- **Leave and come back**: the run goes on while the panel is hidden, and the review comes back as
  you left it while rows still wait. After **Close**, the button offers them: **Review (N
  waiting)** on the board, ✦ with the count in the sidebar.
- Each accepted change adds a line to its task's notes: `AI triage Tue 2026-12-01: priority
  high, start Wed 2026-12-02`.
- **Keys.** Each button shows its key. ↓ ↑ or J K move a ring between the rows still to decide
  (Home and End: the first and last waiting row); then:

  | Key | In the review |
  | --- | --- |
  | A | Accept the row; on a duplicate row, merge (then the ring moves to the next waiting row) |
  | E | Edit it; in a change row's editor 1 2 3 4 0 set the priority, S or D then 1 2 3 M W the start or due day (P picks a day, 0 leaves the day as it is); in a duplicate row's, the task to keep, the due day and the priority. Enter accepts, Esc cancels. The ring stays on the editor until then |
  | S | Skip it, or restore a skipped one |
  | X | Mark the task done; on a duplicate row, merge, then mark the kept task done |
  | I | Move the task to In Progress (not on a duplicate row, nor when it is in In Progress already) |
  | Delete or ⌫ | Delete the task (on a duplicate row, the other copies): asks once in the row; again or Enter deletes, Esc keeps it |
  | Shift+A | Accept all shown, after a confirm (Shift+A again or Enter) |
  | U | Undo last triage, after a confirm (U again or Enter) |
  | ⌘Z or Ctrl+Z | Undo the last action in the review, one at a time |
  | ⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y | Redo it |
  | Esc | Answer No, leave the editor, or close the review |

  They work in the sidebar, on the board and in the floating workspace, also after you leave and
  come back, never while you type in a field; with a task's details open beside the review, the
  keys act on that task while the focus is in its details.

![The review: two duplicate rows first, then the changes as before → after, one merged, one accepted, one marked done, one skipped, and the focused row's editor waiting for a due day](docs/screenshots/ai-triage-review-light.png)

*The review: the duplicates first, then the changes, each with Accept (Merge), Edit, Skip, Done, In Progress (a change row) and Delete and their keys; Accept all shown and Undo last triage at the top.*

![A run in progress shown again after leaving the panel and coming back](docs/screenshots/ai-triage-running-dark.png)

*Leave and come back: a run still going shows its progress again, then its review.*

![The board's toolbar offering the closed review's waiting rows: Review (6 waiting)](docs/screenshots/ai-triage-waiting-light.png)

*After Close, the button offers the rows still waiting.*

From a terminal or an agent:

```sh
orca-tasks suggest-triage                             # print the duplicates and the changes; changes nothing
orca-tasks apply-triage t-k3m9x2pa t-8fh2     # apply these changes (--all: every change, never a merge)
orca-tasks apply-triage t-k3m9 --merge        # merge the duplicate group t-k3m9 is in
orca-tasks apply-triage t-8fh2 --done         # mark it done (--delete: delete it)
orca-tasks apply-triage --undo                # put back what the last apply changed
```

`tidy` and `apply-tidy`, the names 1.0.0 gave these commands, still work as the same commands,
and `suggest-merges` prints the duplicates alone, for bots and scripts written for earlier
versions.

What Claude Code gets is listed under [Privacy](#privacy).

## Smart order

The smart order puts first what needs you first, on the run date (the day you look):

1. **Overdue**, the longest overdue first.
2. **Due on the run date**, by time (a day without a time last), then priority.
3. **What you can work on** (no start day, or one on or before the run date): by priority (urgent,
   high, medium, low, none), then due day (none last), then start day (none last), then your
   manual order.
4. **What starts later**, by start day, then priority.

On-hold tasks stay in their own status, the one waiting longest first; closed ones, newest first.
For example, on Monday 7 December:

| | Task | Why there |
| --- | --- | --- |
| 1 | Send the invoice (low, due Thu 3 Dec) | overdue the longest |
| 2 | Renew the domain (urgent, due Sat 5 Dec) | overdue |
| 3 | Call the dentist (due Mon 7 Dec, 16:00) | due on the run date |
| 4 | Fix the login bug (urgent) | can be worked on, urgent |
| 5 | Write the blog post (high, due Fri 11 Dec) | high, with a due day |
| 6 | Update the docs (high, started Tue 1 Dec) | high, no due day |
| 7 | Tidy the backlog | no priority |
| 8 | Plan the offsite (urgent, starts Wed 9 Dec) | starts later, the earliest first |
| 9 | Order a laptop (high, starts Mon 14 Dec) | starts later |

In the panel and the board, **Smart** under **⋯** in the top area (or the O key) sorts each status
this way; **Manual** goes back to the order you dragged, which sorting never changes. In smart
order a drag only moves a task to another status. For agents, `orca-tasks list --sort smart` gives
the same order (open, then on hold, then closed); `list` without `--sort` keeps its due-day order.

![The list in smart order: overdue and due today first, then by priority, then the tasks that start later with their "starts" chips](docs/screenshots/smart-order-light.png)

## Reminders

- **Due**: "Due: <title>" when an open task comes due: at its time, or at **Reminder time**
  (Settings → Plugins → Handoff Board, 9:00 by default) on its due day when it has none.
- **Start**: "Ready to start: <title>" when an open task's start day comes: at its start time, or
  at the same reminder time when it has none. One per task and start day. None for done,
  cancelled or on-hold tasks, and none when due reminders are on and its due reminder comes at
  the same moment or before (that one says it). A start set for the run date after its reminder
  time reminds at once, as a due day does. On by default; switch them off in **Statuses** (in
  **⋯** at the top), under **Reminders**. The switch is kept in the plugin's
  own settings but not listed in Orca's Settings: a setting listed there is one more thing Orca
  asks every user to approve.
- **When Orca is not running** at that time, nothing is shown then: the plugin's worker runs only
  while Orca does. When Orca starts again (or the computer wakes), a reminder up to 12 hours late
  is shown at once; one more than 12 hours late is missed: recorded in `reminders.json` and never
  shown. Due and start reminders work the same way here.

## The top area

Since 1.0.0 the top of the sidebar, the board and the floating workspace is compact, and what is
used often stays one click or one key away:

| | Sidebar | Board, 1100 px and wider | Board, narrower (a floating workspace beside other windows) |
| --- | --- | --- | --- |
| Rows | 2 | 1 | 2 |
| First row | quick add, **Board ▾** | List \| Board, quick add, search, Show, project, overdue, the counts, **Triage with AI**, **⋯** | List \| Board, quick add, **Triage with AI**, **⋯** |
| Second row | Show, overdue, the counts, ✦, **⋯** | | search, Show, project, overdue, the counts |

- **Quick add** shows a short example; its tooltip has the whole syntax (`!high @project #tag
  @fri due:fri@15:30 start:mon`). N (or / in the sidebar) puts the cursor there.
- **⋯** holds what is set less often: the order (**Manual** or **Smart**; O switches it),
  **Group by project** (the sidebar), **Statuses and start reminders…**, and **Keyboard
  shortcuts** (?). The order and the grouping stay open in the menu, so a change shows at once.
- The counts (`13 open · 4 high`) show how many tasks are with a bot where there is room; the
  tooltip always says.

![The sidebar's top area in two rows, with ⋯ open: the order, Group by project, Statuses and the shortcuts](docs/screenshots/top-area-light.png)

## Where to open the board

The board opens in one of two places. **Board** in the panel's header opens it where you opened
it last; **▾** beside it lists both:

- **Floating workspace (recommended).** Orca's floating workspace, the panel it shows over any
  workspace. The board stays there whichever workspace you are in. Orca lets a plugin show the
  floating workspace but not open a file in it, so it shows it **full window** (Orca's
  *maximise*; a plugin can show it no other way), and only while it is switched on in Orca and
  closed. The palette has the same: **Handoff Board: Open Board in the Floating Workspace**.
- **Main area.** The board as a tab of the focused workspace, from a `.agenttasks` file saved at
  its top (**Handoff Board: Open Board in the Main Area**, Cmd+Shift+X).

**The first time**, in the floating workspace, press **+** and choose **Open Handoff Board**.
It stays there; the panel says so when there is no board there yet. (When Orca's settings keep
the floating workspace in a folder of your own, the panel cannot look there and gives the step
each time.)

**Name the tab.** Orca names that tab `untitled.agenttasks`, and a plugin cannot name it. Double-
click the name on the tab (or right-click the tab, or the path above the board, and choose
**Rename**), type `Handoff Board` and press Enter; Orca keeps `.agenttasks`. The board shows this
as a hint until you rename the tab or dismiss the hint.

**The board fits its surface**, from a narrow floating workspace to a maximised one:

- One toolbar row from 1100 px wide (with the "Handoff Board" title from 1440 px); narrower, two
  rows (see [The top area](#the-top-area)).
- From 900 px wide the details are docked beside the list or the board, a third of the width
  (340 to 480 px); narrower, they are stacked under them. Neither covers the other.
- Board columns share the width, at least 220 px each (250 from 900 px, 290 from 1600 px); when
  they do not fit, the board scrolls sideways inside itself, never the page.

![▾ beside the panel's Board button: the floating workspace (recommended) and the main area, with the step for the first time](docs/screenshots/open-board-menu-light.png)

![The board while its tab in the floating workspace is still called untitled.agenttasks: the hint says how to rename it](docs/screenshots/rename-hint-light.png)

## Requirements

- **Orca 1.4.274 or newer** (`engines.orca` in `orca-plugin.json`).
- **Node 22.18 or newer on `PATH`** for the `orca-tasks` CLI. **Send to a bot** also needs it,
  because the plugin runs the CLI in a terminal to send. The panel and the board work without it.
- **macOS or Linux.** The CLI is a POSIX shell script; Windows is not supported.
- Optional: Orca bots, for **Send to a bot**. A Git project in Orca, for **Send to the project**.
  Claude Code (`npm install -g @anthropic-ai/claude-code`, then sign in once with `claude`), for
  **Triage with AI**.

## Install

```sh
orca plugin install rickyking/orca-tasks
```

This installs the highest `vX.Y.Z` release tag (`@v0.6.3` picks one). The plugin runs code of its own, so
Orca first stops with `approval_required`. It lists the access the plugin asks for (see below)
and prints a fingerprint. Read the list, then run the command it prints:
`orca plugin install rickyking/orca-tasks --approve <fingerprint>`. It installs as
`rickyking.agent-tasks`.

Then:

- **The panel**: the check icon in the right sidebar's activity bar, or a click on the status bar
  item. **Cmd+Shift+U** (Ctrl+Shift+U on Windows and Linux) shows or hides the sidebar.
- **The board**: in Orca's floating workspace (recommended), press **+** and choose **Open Handoff
  Board**; the panel's **Board** button shows it from then on. Or, for the main area, save
  that tab as `Handoff Board.agenttasks` at the top of a workspace and open it with **Cmd+Shift+X**
  (Ctrl+Shift+X). The file stays empty, because the tasks come from `~/.orca-tasks`. See
  [Where to open the board](#where-to-open-the-board).
- **The CLI**: see [For agents](#for-agents) below.

## Access it asks for, and why

The plugin runs a worker (`trusted-worker`): a Node process that Orca starts with your user
account's access to the machine. It is needed to read and write `~/.orca-tasks`, watch it for
changes, and send reminders. Orca keeps the worker running while the plugin is enabled, because the
plugin has a status bar item. The capabilities it asks for:

| Capability | Used for |
| --- | --- |
| `settings:own` | Its own settings: due reminders, the reminder time, the Simple Todo inbox (below), and start reminders (switched in Statuses, not listed in Orca's Settings). |
| `workspace:read` | Reading your Orca projects (`project.list`), so a task's project matches one exactly. Reading their workspaces (`workspace.list`), to open one and to show what a project agent is doing. |
| `workspace:write` | Opening a project's workspace when you press its button (`workspace.open`), opening the board file (`editor.open`), and showing Orca's floating workspace for the board (`commands.run` with `floatingWorkspace.maximize`). |
| `notifications:show` | Due and start reminders. |
| `terminal:send`, `terminal:read` | **Send to a bot.** Orca's mail needs a sender, so the plugin opens a background terminal in the focused workspace and runs `orca-tasks send` in it (`terminal.create`). It then reads the terminal's output for errors (`terminal.read`) and closes it (`terminal.close`). This happens only when you press Send. |
| `workspace:create`, `agent:launch` | **Send to the project.** It creates a workspace in the task's project with Claude Code or Codex, and the task as the agent's first prompt (`workspace.create`), or, for a branch in its checkout, starts the agent in the project's own checkout (`agent.launch`). This happens only when you press Send. |

**Updating to 0.7.1 asked you to approve the plugin again**, once: it added the command **Agent
Tasks: Open Board in the Floating Workspace**, Agent Tasks being the plugin's name up to 1.2.2
(0.7.0's **Open Full Screen** is gone). 0.8.0 to 1.0.1 add no command, capability or setting,
so they update without asking. **Updating to 1.0.2 asks once more**: the status bar item ran
**Show or Hide Sidebar** in place of **Show Today**. 1.1.0 updates without asking. **Updating to
1.1.1 asks once more too**: it adds the command **Agent Tasks: Show in the Sidebar**, which the
status bar item now runs. 1.2.3 renames the plugin and its commands to Handoff Board and updates
without asking. The capabilities above are the same as in 0.6.6.

Besides the capabilities, the worker runs two programs on your machine:

- **Orca's CLI (`orca`)**, for bots: `orca bot list`, `orca bot chats`, `orca agent read`, and
  `orca orchestration send --to bot:<name>` (only when you send). And `orca plugin open
  <key> --panel tasks` when you click the status bar item.
- **Claude Code (`claude`)**, for **Triage with AI**, only when you press it (see Privacy).

## Privacy

- **Your tasks stay on your machine** in `~/.orca-tasks/` (below). The plugin makes no network
  requests of its own and has no analytics.
- **Triage with AI** runs `claude --print` as a child process, with no tools, no MCP servers and
  no saved session: once for the duplicates and once per 40 tasks for the changes. For the
  duplicates it gives Claude Code the open tasks (at most 300, the most recently changed): their
  id, title, notes (the first 1,000 characters), sources, tags, project, due day and status. For
  the changes it gives only: the run date with its weekday and a calendar of the 42 days from it;
  for each task in To Do (or the status you name), its id, title, notes (the first 1,000
  characters), sources, tags, project, priority, start day, due day, created time and the names
  of the bot it is handed to and the coding agent last sent to its project, each with the day it
  was sent; for the
  other open tasks, their title, priority, start and due day (as workload); how many open tasks
  start or are due on each day; your project names; and the names of your hold, done and
  cancelled statuses, and of In Progress when To Do is triaged. **Claude Code sends that prompt to Anthropic's API** under your own Claude
  Code sign-in and settings, as it does any prompt you give it. Nothing is sent until you press
  **Triage with AI** or run `orca-tasks suggest-triage` (or `suggest-merges`). Without Claude Code it says
  so and does nothing.
- **Send to a bot** gives the task (title, due, priority, project, tags, status, source, id, and
  the notes unless you leave them out) to that Orca bot, as any `orca orchestration send` does.
  The bot's agent then works with it as it works with any message.
- **Send to the project** makes the task the first prompt of a coding agent in a workspace the
  plugin creates, as Orca's own workspace dialog would, or (a branch in its checkout) in the
  project's own checkout. For that, the plugin runs `git` there to list the branches and check for
  uncommitted changes; it never changes the checkout itself.
- **The plugin's log** (`orca plugin logs rickyking.agent-tasks`, kept by Orca on your machine)
  gets nothing about navigation unless you turn on the setting **Log back and forward events**:
  then a `nav …` line for each mouse or key event that could be a back or forward gesture, with
  its type, button or key, modifiers and where in the page it landed, never anything about a
  task or anything you type. See the [reference](docs/reference.md#in-the-panel-and-on-the-board).

## Collect tasks from anywhere

Handoff Board has no connectors of its own. The collecting is done by an Orca bot, with whatever tools
you have given it: Orca's connectors, MCP servers, command-line tools. If the bot can read an app,
it can turn what it reads into tasks. The plugin's part is the CLI it writes them with (see
[For agents](#for-agents) for where it lives):

- `orca-tasks add "<title>" --source "<link or id>" --dedupe --json` adds a task once per source.
  Run it again with the same source and it returns the task already there (or the one it was
  merged into) instead of adding another. When the item has a web link, use it as the source: the
  task's details show it as a link back to the original.
- `--due`, `--priority`, `--project`, `--tag` and `--notes` fill in the rest. A tag per app
  (`--tag mail`, `--tag chat`) lets you filter by where tasks came from.
- `orca-tasks list --source "<link>" --all --json` finds the task for one item, and
  `orca-tasks list --done-since -24h --json` what was finished, for a bot that closes or answers
  items back where they came from.

To run the bot on a schedule, make it an Orca automation. For example, from the CLI:

```sh
orca automations create --name "Collect tasks" --bot <bot> \
  --trigger weekdays --time 08:30 --prompt "<a prompt like the ones below>"
```

Two example prompts. The apps in them are examples: each works only if the bot has tools for those
apps, and the bot, not the plugin, does the reading.

> Read my chat mentions and direct messages and my flagged email from the last day. For each one
> that asks me to do something, add a task with
> `orca-tasks add "<short title>" --source "<the message's link>" --tag chat --dedupe --json`
> (`--tag mail` for email), with who asked and a one-line quote in `--notes`. Set `--due` only when
> the message names a day. Skip what was already answered. Reply with the tasks you added.

> Read the meeting notes from the last day and my reminders list. Add each action item that is
> mine as a task, with the note's link plus the item number (or the reminder's id) as `--source`,
> `--tag meeting` or `--tag reminders`, and `--dedupe`. Then run
> `orca-tasks list --done-since -24h --json` and mark the matching reminders complete.

A bot that can only append text can write lines such as
`- [ ] Call the bank !high #mail source:mail:<id>` to `~/.orca-tasks/inbox.md` instead; the plugin
takes them in (see [the reference](docs/reference.md#for-agents)). Lines in the inbox are not
deduped, so a bot that runs on a schedule should use `add --dedupe` when it can.

## For agents

When the plugin starts, it installs the CLI at `~/.orca-tasks/bin/orca-tasks`. It rewrites it on
every start, so it follows plugin updates. Add `~/.orca-tasks/bin` to `PATH`, or call the CLI by
its full path. Every command takes `--json`.

```sh
orca-tasks list --json                      # open tasks
orca-tasks list --view today --json         # due today or overdue, plus done today
orca-tasks list --done-since -24h --json    # finished in the last day
orca-tasks add "Reply to Alice about the budget" --due tomorrow --priority high \
  --project ops --source "chat:msg_123" --dedupe --json   # once per source
orca-tasks add "Plan the offsite" --start mon --due fri --json   # planned to start Monday
orca-tasks list --sort smart --json         # what to do first (see Smart order)
orca-tasks list --not-started --json        # planned to start after the run date
orca-tasks done t-k3m9x2pa --json
orca-tasks hold t-k3m9x2pa --on "Bob's review" --json
orca-tasks send t-k3m9x2pa --to Orca --dry-run           # what a bot would get
orca-tasks suggest-triage --json                      # Claude Code's duplicates and To Do changes; changes nothing
orca-tasks apply-triage --all --json          # apply that run's changes (apply-triage --undo to put back)
orca-tasks help                             # every command and option
```

An agent that can only append text can write lines such as
`- [ ] Call the bank !high @ops #chat due:tomorrow` to `~/.orca-tasks/inbox.md`, and the plugin
takes them in. The [reference](docs/reference.md#for-agents) covers every command, the JSON shapes,
statuses, bots, merging and the inbox.

## Shortcuts

| Command (palette) | macOS | Windows and Linux |
| --- | --- | --- |
| **Handoff Board: Show or Hide Sidebar** | Cmd+Shift+U | Ctrl+Shift+U |
| **Handoff Board: Open Board in the Main Area** | Cmd+Shift+X | Ctrl+Shift+X |
| **Handoff Board: Open Board in the Floating Workspace** | none (add one in Settings → Shortcuts) | none |

You can change them in Settings → **Shortcuts**, group **Plugins**. In the panel and on the board,
J/K or the arrows move, Enter opens, X or Space ticks, P puts on hold, C cancels, T opens the
triage menu, 1 2 3 4 0 set the priority, S or D then 1 2 3 M W set the start or due day, N adds, O switches
the order, Esc closes, Cmd+[ goes back (closes what is on top, then the view before), Cmd+] goes forward, and ?
lists them all. ⌘Z (Ctrl+Z) takes back the last change made from a task's status menu or quick
triage (status, priority, start, due, Done), one at a time, and ⇧⌘Z (Ctrl+Shift+Z, Ctrl+Y) redoes
it. The Triage with AI review has keys of its own (see [Triage with AI](#triage-with-ai)).
See [Shortcuts](docs/reference.md#shortcuts).

**Tip: a mouse's back button.** Orca does not pass the mouse's back and forward buttons (buttons 4
and 5) to plugin panels, so a thumb button does nothing there by itself. Have your mouse software
send the keystroke Cmd+[ for Back (and Cmd+] for Forward) instead, if it can do so for Orca alone:
in Logi Options+, for example, add Orca under the app-specific settings and set the Back button to
the keystroke ⌘[. The panel and the board then go back with it, with the pointer over them.

## Where your data lives

Everything is in `~/.orca-tasks/`:

| File | What it is |
| --- | --- |
| `tasks.json` | The tasks and your statuses (and the latest merge and accepted triage, for undo). See [Data format](docs/reference.md#data-format). |
| `tasks.json.lock` | Held for a moment while something writes. |
| `inbox.md` | Lines agents append; the plugin takes them in and empties it. |
| `orca-projects.json` | Your Orca project names, for the CLI. |
| `reminders.json` | Due and start reminders already shown, so a restart does not repeat them. |
| `send-prefs.json` | The send forms' last choices per project (never the instruction). |
| `merge-dismissed.json` | Duplicate groups you skipped (or dismissed before 1.0.0): not suggested again. |
| `triage-suggestions.json` | The last Triage with AI run and your review of it, for `orca-tasks apply-triage`. |
| `ui-state.json` | What the panel and the board were showing. |
| `bin/`, `cli/` | The installed CLI. |

Write to `tasks.json` through the CLI rather than by hand: the CLI takes the lock and keeps the
file consistent.

**Simple Todo.** If your agents were told to append to
[Simple Todo](https://github.com/csavur/simple-todo)'s `~/.simple-todo/inbox.md`, turn on **Also
take in Simple Todo's agent inbox** in the plugin's settings. The plugin then takes those lines
in too. It is off by default; leave it off while you use Simple Todo.

## Uninstall

```sh
orca plugin uninstall rickyking.agent-tasks
```

This removes the plugin's files and its approval. Your tasks stay in `~/.orca-tasks/`, so a
reinstall picks them up again. To remove them too, together with the installed CLI, run
`rm -rf ~/.orca-tasks`, and take `~/.orca-tasks/bin` off your `PATH`. Any `.agenttasks` board
files you saved in workspaces are empty and can be deleted.

## More

- [Reference](docs/reference.md): the CLI, statuses, projects, bots, sending to a project,
  merging, the board, keys, dragging, reminders and the data format.
- [Development](docs/development.md): loading a checkout, tests, screenshots and releasing.
- [Changelog](CHANGELOG.md).

## Credits

The board's layout, the details pane, the quick add words, due chips, the overdue toggle,
reminders and the `open · high · overdue` status count follow ideas from
[ToDos for Orca](https://github.com/uttam-gelot/orca-todos) by Uttam Gelot (MIT). The code here
was written for this plugin, and none of it is copied. The icons on the board are path data from
[Lucide](https://lucide.dev) (ISC; some icons derive from Feather, MIT). Their notices are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE).
