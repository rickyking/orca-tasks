# Agent Tasks for Orca

![Agent Tasks: tasks from your apps flow through a scheduled bot into one board, then out to a bot or a project](docs/screenshots/cover.png)

Your tasks are spread over many apps: reminders on your phone, requests in chat, tickets in a
tracker, flagged email, action items in meeting notes. Orca's own task view works with GitHub
issues and Linear. Agent Tasks gives everything else one place in [Orca](https://orca.dev),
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

Everything reads and writes one file, `~/.orca-tasks/tasks.json`. When a bot adds a task you see it
within a couple of seconds, and when you tick one off the bot sees that too.

![The board: a column per status, with due days, priorities, projects and a bot at work](docs/screenshots/board-light.png)

## What it does

- **Statuses of your own.** You start with To Do, In Progress, Pending, Done and Cancelled. You
  can add, rename, recolour, reorder and delete them. Each one is open, on hold (waiting on
  someone), done or cancelled.
- **A sidebar panel and a board.** The panel has a section per status, a due filter and
  "Group by project". The board has a list and columns, a details pane, search and filters. In
  both you drag tasks between statuses or into order, and hover a task for quick actions.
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
- **Triage with AI.** A button on the To Do status asks Claude Code to suggest, per task, a
  priority, a start day (spread over the days), a due day only where the task's own text gives
  one, a move to Pending, a project, or a flag to close or merge it, each with a reason. You
  review the list (before → after), accept, edit, skip, mark done or delete each, or accept all
  shown, and undo the last triage in one step, by mouse or by keys. Nothing changes until you
  accept. See [Triage with AI](#triage-with-ai).
- **Manual or smart order.** Within each status you drag tasks into your own order, or switch the
  view to the smart order (see [Smart order](#smart-order)). The sidebar's list, the board's list
  and the board's columns each keep their own choice, and your manual order stays as you left it.
- **Floating workspace or main area.** The board lives in Orca's floating workspace
  (recommended) or as a tab of a workspace, and fits either, from a narrow panel to a large
  monitor. See [Where to open the board](#where-to-open-the-board).
- **Reminders.** You get an Orca notification when an open task comes due, and "Ready to start"
  when its start day comes. The status bar shows `12 open · 3 high · 2 overdue`.
- **Send to a bot.** Hand a task to the bot of its Orca project, the main bot "Orca", or any other.
  It can go as a handoff (the bot owns the job), a question or a status message. The task keeps
  the bot's state and latest reply.
- **Send to the project.** Start an Orca workspace of its own in the task's Git project, with Claude
  Code or Codex. The task is the agent's first prompt.
- **Send in one click.** ▷ on a task's row or card opens a menu of your bots and projects, without
  opening the task: pick one and the task goes to that bot's Home Chat, or to a workspace in that
  project, and moves to In Progress.
- **Merge duplicates.** Pick tasks to fold into one. Notes, sources, tags and history come along,
  and the merge can be undone. **Suggest merges** asks Claude Code which open tasks look like
  duplicates, and nothing merges until you confirm.
- **A CLI for agents.** `orca-tasks` can list, add, edit, complete, hold, send and merge tasks,
  with JSON output, stable ids and documented exit codes.

![Sending a task to the project's bot from its details](docs/screenshots/send-light.png)

![The send menu of ▷ on a task: its project's bot, Orca and the other bots, then its project and the other projects](docs/screenshots/send-menu-light.png)

![The triage menu of a card on the board: its status, priority, start and due, each one-click day written with its weekday and its key beside it](docs/screenshots/triage-board-light.png)

*Quick triage: the status dot on a task sets its status, priority, start and due in one menu.*

Everything is described in detail in the [reference](docs/reference.md).

## Triage with AI

![The board's To Do column with its Triage with AI button](docs/screenshots/ai-triage-action-light.png)

*Triage with AI sits on the To Do column (✦ on the sidebar's To Do header).*

**Triage with AI** (✦ on the sidebar's To Do header, **Triage with AI** on the board's To Do
column) asks Claude Code about every task in To Do, then shows a review list in place of the list
or the board. While Claude Code works, the panel shows how long it has taken; **Cancel** stops it.

- **Per task**, its suggested changes as before → after (`Start — → Wed 2026-12-02`), a one-line
  reason and a confidence, with **Accept**, **Edit**, **Skip**, **Done** and **Delete**. **Accept
  all shown** takes every row still waiting, in one write, and never marks done or deletes; rows
  stay where they are when accepted. **Undo last triage** puts back what you accepted, marked done
  and deleted from the run, in one step.
- **Done** moves the task to Done at once, as `orca-tasks done` does, and the row shows ✓ Done;
  Undo last triage puts it back in the status it had.
- **⌘Z (Ctrl+Z) undoes one action at a time**: an accept, an edit accepted, a skip or restore,
  Done or a delete (a deleted task comes back with its id, fields, notes and place), and **Accept
  all shown** as one. The row waits again and a notice says what was undone, with **Redo**
  (⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y). **Undo** and **Redo** also sit at the top of the review. The
  steps are kept beside the run, so they survive leaving and coming back and are the same in the
  sidebar, on the board and in the floating workspace. In a text field ⌘Z stays the field's own.
- **Delete** asks once, in the row ("Delete …? Undo last triage puts it back."), then deletes the
  task as `orca-tasks rm` does. Claude Code may flag a task as **Looks safe to delete** (an empty
  test task, one its own text calls obsolete) with its reason; only your press deletes it.
- **What it can change**: the priority; the planned start day, spread by priority and by the work
  already planned; the due day, only when the task's own text gives one (the row says which
  words); a move to Pending, with what it waits on; the project, only one of yours. **Done** is a
  flag pointing at the row's **Done**; **Cancelled** is a flag with its own **Mark Cancelled**; a
  likely duplicate offers **Review merge…**.
- **Checked**: unknown tasks, statuses or projects, days in the past, a start after the due, and a
  due day the task's text does not give are dropped, and the list says what was dropped.
- **Leave and come back**: the run goes on while the panel is hidden, and the review comes back as
  you left it while rows still wait. After **Close**, the To Do header offers **Review last
  triage (N waiting)** (on the board: **Review (N waiting)**).
- Each accepted task gets a line in its notes: `AI triage Tue 2026-12-01: priority high, start
  Wed 2026-12-02`.
- **Keys.** Each button shows its key. ↓ ↑ or J K move a ring between the rows still to decide
  (Home and End: the first and last waiting row); then:

  | Key | In the review |
  | --- | --- |
  | A | Accept the row (then the ring moves to the next waiting row) |
  | E | Edit it; in the editor 1 2 3 4 0 set the priority, S or D then 1 2 3 M W the start or due day (P picks a day, 0 leaves the day as it is), Enter accepts, Esc cancels. The ring stays on the editor until then |
  | S | Skip it, or restore a skipped one |
  | X | Mark the task done |
  | Delete or ⌫ | Delete: asks once in the row; again or Enter deletes, Esc keeps it |
  | Shift+A | Accept all shown, after a confirm (Shift+A again or Enter) |
  | U | Undo last triage, after a confirm (U again or Enter) |
  | ⌘Z or Ctrl+Z | Undo the last action in the review, one at a time |
  | ⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y | Redo it |
  | Esc | Answer No, leave the editor, or close the review |

  They work in the sidebar, on the board and in the floating workspace, also after you leave and
  come back, never while you type in a field; with a task's details open beside the review, the
  keys act on that task while the focus is in its details.

![The review list: each task's changes as before → after with the reason and each button's key; one accepted, one marked done, one skipped, and the focused row's editor waiting for a due day](docs/screenshots/ai-triage-review-light.png)

*The review: each task's changes as before → after with the reason, and Accept, Edit, Skip, Done and Delete, each with its key; Accept all shown and Undo last triage at the top.*

![A run in progress shown again after leaving the panel and coming back](docs/screenshots/ai-triage-running-dark.png)

*Leave and come back: a run still going shows its progress again, then its review.*

![The To Do column offering the closed review's waiting rows: Review (5 waiting)](docs/screenshots/ai-triage-waiting-light.png)

*After Close, the To Do header offers the rows still waiting.*

From a terminal or an agent:

```sh
orca-tasks suggest-triage                   # print the suggestions; changes nothing
orca-tasks apply-triage t-k3m9x2pa t-8fh2   # apply these (--all: every one)
orca-tasks apply-triage t-8fh2 --done       # mark it done (--delete: delete it)
orca-tasks apply-triage --undo              # put back what the last apply changed
```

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

In the panel and the board, **Smart** in the order menu (beside the Show filter) sorts each status
this way; **Manual** goes back to the order you dragged, which sorting never changes. In smart
order a drag only moves a task to another status. For agents, `orca-tasks list --sort smart` gives
the same order (open, then on hold, then closed); `list` without `--sort` keeps its due-day order.

![The list in smart order: overdue and due today first, then by priority, then the tasks that start later with their "starts" chips](docs/screenshots/smart-order-light.png)

## Reminders

- **Due**: "Due: <title>" when an open task comes due: at its time, or at **Reminder time**
  (Settings → Plugins → Agent Tasks, 9:00 by default) on its due day when it has none.
- **Start**: "Ready to start: <title>" when an open task's start day comes: at its start time, or
  at the same reminder time when it has none. One per task and start day. None for done,
  cancelled or on-hold tasks, and none when due reminders are on and its due reminder comes at
  the same moment or before (that one says it). A start set for the run date after its reminder
  time reminds at once, as a due day does. On by default; switch them off in **Statuses** (⚙ in
  the panel, **Statuses** on the board), under **Reminders**. The switch is kept in the plugin's
  own settings but not listed in Orca's Settings: a setting listed there is one more thing Orca
  asks every user to approve.
- **When Orca is not running** at that time, nothing is shown then: the plugin's worker runs only
  while Orca does. When Orca starts again (or the computer wakes), a reminder up to 12 hours late
  is shown at once; one more than 12 hours late is missed: recorded in `reminders.json` and never
  shown. Due and start reminders work the same way here.

## Where to open the board

The board opens in one of two places. **Board** in the panel's header opens it where you opened
it last; **▾** beside it lists both:

- **Floating workspace (recommended).** Orca's floating workspace, the panel it shows over any
  workspace. The board stays there whichever workspace you are in. Orca lets a plugin show the
  floating workspace but not open a file in it, so it shows it **full window** (Orca's
  *maximise*; a plugin can show it no other way), and only while it is switched on in Orca and
  closed. The palette has the same: **Agent Tasks: Open Board in the Floating Workspace**.
- **Main area.** The board as a tab of the focused workspace, from a `.agenttasks` file saved at
  its top (**Agent Tasks: Open Board in the Main Area**, Cmd+Shift+X).

**The first time**, in the floating workspace, press **+** and choose **Open Agent Tasks board**.
It stays there; the panel says so when there is no board there yet. (When Orca's settings keep
the floating workspace in a folder of your own, the panel cannot look there and gives the step
each time.)

**Name the tab.** Orca names that tab `untitled.agenttasks`, and a plugin cannot name it. Double-
click the name on the tab (or right-click the tab, or the path above the board, and choose
**Rename**), type `Agent Tasks` and press Enter; Orca keeps `.agenttasks`. The board shows this
as a hint until you rename the tab or dismiss the hint.

**The board fits its surface**, from a narrow floating workspace to a maximised one:

- One compact toolbar: the view, search, Show, project, Manual or Smart, the counts and the
  buttons; quick add joins that row from 1440 px wide, else it has a row of its own.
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
  **Suggest merges** and **Triage with AI**.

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

- **The panel**: the check icon in the right sidebar's activity bar, or **Cmd+Shift+U**
  (Ctrl+Shift+U on Windows and Linux) to show or hide the sidebar.
- **The board**: in Orca's floating workspace (recommended), press **+** and choose **Open Agent
  Tasks board**; the panel's **Board** button shows it from then on. Or, for the main area, save
  that tab as `Agent Tasks.agenttasks` at the top of a workspace and open it with **Cmd+Shift+X**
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
| `workspace:create`, `agent:launch` | **Send to the project.** It creates a workspace in the task's project with Claude Code or Codex, and the task as the agent's first prompt (`workspace.create`). This happens only when you press Send. |

**Updating to 0.7.1 asked you to approve the plugin again**, once: it added the command **Agent
Tasks: Open Board in the Floating Workspace** (0.7.0's **Open Full Screen** is gone). 0.8.0 and
0.9.0 add no command, capability or setting, so they update without asking. The capabilities above are the
same as in 0.6.6.

Besides the capabilities, the worker runs two programs on your machine:

- **Orca's CLI (`orca`)**, for bots: `orca bot list`, `orca bot chats`, `orca agent read`, and
  `orca orchestration send --to bot:<name>` (only when you send).
- **Claude Code (`claude`)**, for **Suggest merges** and **Triage with AI**, only when you press
  one of them (see Privacy).

## Privacy

- **Your tasks stay on your machine** in `~/.orca-tasks/` (below). The plugin makes no network
  requests of its own and has no analytics.
- **Suggest merges** runs `claude --print` once as a child process, with no tools, no MCP servers
  and no saved session. It gives Claude Code the open tasks (at most 300, the most recently
  changed): their id, title, notes (the first 1,000 characters), sources, tags, project, due day
  and status. **Claude Code sends that prompt to Anthropic's API** under your own Claude Code
  sign-in and settings, as it does any prompt you give it. Nothing is sent until you press
  **Suggest merges** or run `orca-tasks suggest-merges`. Without Claude Code it says so and does
  nothing.
- **Triage with AI** runs `claude --print` the same way (once per 40 tasks), with no tools, no MCP
  servers and no saved session. It gives Claude Code only: the run date with its weekday and a
  calendar of the 42 days from it; for each task in To Do (or the status you name), its id, title,
  notes (the first 1,000 characters), sources, tags, project, priority, start day, due day and
  created time; for the other open tasks, their title, priority, start and due day (as workload);
  how many open tasks start or are due on each day; your project names; and the names of your
  hold, done and cancelled statuses. Nothing is sent until you press **Triage with AI** or run
  `orca-tasks suggest-triage`.
- **Send to a bot** gives the task (title, due, priority, project, tags, status, source, id, and
  the notes unless you leave them out) to that Orca bot, as any `orca orchestration send` does.
  The bot's agent then works with it as it works with any message.
- **Send to the project** makes the task the first prompt of a coding agent in a workspace the
  plugin creates, as Orca's own workspace dialog would.
- **The plugin's log** (`orca plugin logs rickyking.agent-tasks`, kept by Orca on your machine)
  gets nothing about navigation unless you turn on the setting **Log back and forward events**:
  then a `nav …` line for each mouse or key event that could be a back or forward gesture, with
  its type, button or key, modifiers and where in the page it landed, never anything about a
  task or anything you type. See the [reference](docs/reference.md#in-the-panel-and-on-the-board).

## Collect tasks from anywhere

Agent Tasks has no connectors of its own. The collecting is done by an Orca bot, with whatever tools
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
orca-tasks suggest-triage --json            # Claude Code's triage of To Do; changes nothing
orca-tasks apply-triage --all --json        # apply that run (apply-triage --undo to put back)
orca-tasks help                             # every command and option
```

An agent that can only append text can write lines such as
`- [ ] Call the bank !high @ops #chat due:tomorrow` to `~/.orca-tasks/inbox.md`, and the plugin
takes them in. The [reference](docs/reference.md#for-agents) covers every command, the JSON shapes,
statuses, bots, merging and the inbox.

## Shortcuts

| Command (palette) | macOS | Windows and Linux |
| --- | --- | --- |
| **Agent Tasks: Show or Hide Sidebar** | Cmd+Shift+U | Ctrl+Shift+U |
| **Agent Tasks: Open Board in the Main Area** | Cmd+Shift+X | Ctrl+Shift+X |
| **Agent Tasks: Open Board in the Floating Workspace** | none (add one in Settings → Shortcuts) | none |

You can change them in Settings → **Shortcuts**, group **Plugins**. In the panel and on the board,
J/K or the arrows move, Enter opens, X or Space ticks, P puts on hold, C cancels, T opens the
triage menu, 1 2 3 4 0 set the priority, S or D then 1 2 3 M W set the start or due day, N adds, Esc
closes, Cmd+[ goes back (closes what is on top, then the view before), Cmd+] goes forward, and ?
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
| `merge-dismissed.json` | Merge suggestions you dismissed. |
| `triage-suggestions.json` | The last Triage with AI run, for `orca-tasks apply-triage`. |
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
`rm -rf ~/.orca-tasks`, and take `~/.orca-tasks/bin` off your `PATH`. Any `Agent Tasks.agenttasks`
board files you saved in workspaces are empty and can be deleted.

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
