# Handoff Board reference

Everything about [Handoff Board](../README.md) in detail: the `orca-tasks` CLI, statuses, projects,
sending to a bot or a project, merging, the board, keys, reminders and the data file. For
installing, the access the plugin asks for and privacy, see the [README](../README.md); for
working on the plugin itself, [development.md](development.md).

- [For agents: the CLI](#for-agents)
- [Statuses](#statuses) · [Projects](#projects) · [Bots](#bots) · [Send to the project](#send-to-the-project) · [Merging](#merging) · [Triage with AI](#triage-with-ai) · [The inbox](#the-inbox-simple-todos-format)
- [The board](#the-board) · [The top area](#the-top-area) · [Quick actions](#quick-actions) · [Shortcuts](#shortcuts) · [Dragging](#dragging) · [Start days](#start-days) · [Order](#order) · [Reminders](#reminders)
- [Data format](#data-format)

## For agents

When the plugin starts it installs the CLI at `~/.orca-tasks/bin/orca-tasks` (rewritten on
every start, so it follows plugin updates). From a checkout, `bin/orca-tasks` is the same
program. Add `~/.orca-tasks/bin` to `PATH`, or call it by its full path.

Every command takes `--json`. Output is then one JSON object on stdout: `{ "today", "tasks": [...] }`
for `list`, `{ "tasks": [...] }` for bulk changes (`done`, `undone`, `hold`, `unhold`, `rm`,
`import`), `{ "task": {...} }` for one task (plus `"created"` for `add`), `{ "today", "groups":
[...] }` for `list --group project`, `{ "from", "updated_at", "projects": [...] }` for `projects`,
`{ "bots", "unreachable", "default" }` for `bots`, `{ "task", "handoff" }` for `send`, `{ "task",
"handoff", "status" }` for `bot-status`, `{ "statuses": [...] }` for `statuses` (each with a
`tasks` count), and `{ "error": { "code", "message" } }` on failure. Exit codes: `0` ok, `1` error, `2` bad usage,
`3` no such task. Ids are stable; any unique prefix of 3 or more characters also works.

```sh
# Read
orca-tasks list --json                          # open tasks
orca-tasks list --view today --json             # due today or overdue, plus done today
orca-tasks list --due-to today --json           # open and due today or earlier
orca-tasks list --due-from tomorrow --due-to +7d --json
orca-tasks list --overdue --json                # open and past due (a time already past today counts)
orca-tasks list --not-started --json            # planned to start after the run date
orca-tasks list --started --json                # no start day, or one on or before the run date
orca-tasks list --start-from today --start-to +7d --json
orca-tasks list --sort smart --json             # what to do first (see Order below)
orca-tasks list --no-due --json                 # the Inbox
orca-tasks list --done-since today --json       # finished today (local midnight)
orca-tasks list --done-since 2026-11-23T08:00:00+09:00 --json
orca-tasks list --done-since -24h --project ops --tag chat --json
orca-tasks list --source "chat:msg_123" --all --json
orca-tasks list --status hold --json            # on hold (also --hold); --status open,hold for both
orca-tasks list --state "In Progress" --json    # in one of your statuses (name or id; comma list)
orca-tasks statuses --json                      # your statuses, in order, with counts
orca-tasks list --view today --group project --json
orca-tasks projects --json                      # Orca projects, then other projects in use, with counts
orca-tasks get t-k3m9x2pa --json

# Write
orca-tasks add "Reply to Alice about the budget" --due tomorrow --priority high \
  --project ops --tag chat --source "chat:msg_123" --notes "She asked in #finance" --json
orca-tasks add "Review Q4 plan" --source "https://tracker.example.com/tasks/abc" \
  --dedupe --json                               # once per source: a second call returns the same task
orca-tasks add "Ship v1 !urgent @orca #release due:fri@16:00" --parse --json
orca-tasks add "Call Alice" --due tomorrow@9:30 --json   # or --due tomorrow --time 9:30am
orca-tasks edit t-k3m9x2pa --time none --json   # keep the day, drop the time
orca-tasks add "Plan the offsite" --start mon@9:30 --due fri --json   # planned to start Monday
orca-tasks edit t-k3m9x2pa --start none --json  # no start day
orca-tasks done t-k3m9x2pa --json               # completes it now; --at <time> to backdate
orca-tasks undone t-k3m9x2pa --json
orca-tasks hold t-k3m9x2pa --on "Bob's review" --json   # waiting on someone; again to change the text
orca-tasks unhold t-k3m9x2pa --json             # back to open; `done` also works on a held task
orca-tasks edit t-k3m9x2pa --due +3d --add-tag waiting --project none --json
orca-tasks edit t-k3m9x2pa --state "In Progress" --json   # move it to another status
orca-tasks edit t-k3m9x2pa --state Cancelled --json       # closed, not completed: no done_at
orca-tasks add "Draft the memo" --state "In Progress" --json
orca-tasks rm t-k3m9x2pa --json

# Statuses (see Statuses below)
orca-tasks statuses add Review --kind hold --color purple --position 3 --json
orca-tasks statuses edit Review --name "In review" --color teal --json
orca-tasks statuses rm "In review" --move-to Pending --json

# Bots (see Bots below); nothing is sent unless you run send
orca-tasks bots t-k3m9x2pa --json               # Orca's bots; "default" is the one send picks
orca-tasks send t-k3m9x2pa --dry-run            # what would be sent, sending nothing
orca-tasks send t-k3m9x2pa --to Orca --note "Before Friday" --json      # to its Home Chat (the default)
orca-tasks send t-k3m9x2pa --chat new --json            # a new chat of its own
orca-tasks send t-k3m9x2pa --state Pending --json      # a handoff, then Pending, waiting on the bot
orca-tasks send t-k3m9x2pa --keep-state --json         # leave the status (default: In Progress)
orca-tasks send t-k3m9x2pa --type question --chat last --note "Check progress" --no-notes --json
orca-tasks send t-k3m9x2pa --type status --note "Moved to next week" --json   # to its Home Chat
orca-tasks bot-status t-k3m9x2pa --json         # the bot chat's state and latest reply
orca-tasks list --with-bot --json               # tasks a bot has (--no-bot: the others)
orca-tasks take-back t-k3m9x2pa --json

# Send to the project (see Send to the project below); nothing starts unless you run it
orca-tasks send t-k3m9x2pa --to-project --dry-run       # the workspace name and the first prompt
orca-tasks send t-k3m9x2pa --to-project --agent codex --note "Write a test first" --json
orca-tasks send t-k3m9x2pa --to-project --mode branch --base dev   # in its checkout, a new branch off dev

# Merge duplicates (see Merging below)
orca-tasks merge t-k3m9x2pa t-8fh2kq7c --dry-run       # what the kept task would look like
orca-tasks merge t-k3m9x2pa t-8fh2kq7c t-2ec27hs8 --priority keep --json
orca-tasks merge --undo --json

# Triage with AI (see Triage with AI below)
orca-tasks suggest-triage --json                                 # duplicates and To Do changes; changes nothing
orca-tasks suggest-triage --state Pending --limit 20             # another status, 20 tasks per Claude Code run
orca-tasks suggest-triage --no-duplicates                        # the changes only
orca-tasks apply-triage t-k3m9x2pa t-8fh2kq7c --json     # apply those suggestions of the last run
orca-tasks apply-triage --all --confirm-close            # every change, closes included (never a merge)
orca-tasks apply-triage t-k3m9x2pa --merge --json        # merge the duplicate group it is in
orca-tasks apply-triage t-8fh2kq7c --delete              # delete that task (only with ids, never --all)
orca-tasks apply-triage --undo --json                    # put back what the last apply changed
orca-tasks suggest-merges --json                       # the duplicates alone, with merge commands

# Bring in Simple Todo lines
orca-tasks import ~/notes/todo.md --source simple-todo --json
printf -- '- [ ] Call the bank !high due:tomorrow\n' | orca-tasks import - --json
```

`orca-tasks help` lists every command and option. Days accept `YYYY-MM-DD`, `today`, `tomorrow`,
`yesterday`, `+3d`, `-1d`, `+2w` and weekday names (the next one, not today); `none` clears.
`--due` also takes a time after the day: `fri@15:30`, `2026-11-25T09:00`, `tomorrow 9am`; a day
without a time clears the time. `--start` takes the same, for the planned start day and its time
(see [Start days](#start-days)). `--time` takes `15:30`, `9:05`, `9am`, `9:30pm`, `noon`, `none`.
Times for `--done-since` and `--at` accept ISO 8601, a day (its local midnight), `now`, `-30m`,
`-24h`, `-7d`.

A typical loop for a bot that keeps a daily note and closes linked items:

```sh
# 1. Create tasks from issues, chat messages and meeting notes, once each.
orca-tasks add "<title>" --source "<issue URL | chat:<id> | mail:<id>>" --due <day> --dedupe --json
# 2. See what was finished since the last run, for the daily note.
orca-tasks list --done-since "<last run time>" --json
# 3. For each finished task with an issue as its source, close that issue there.
```

### Statuses

Each task is in one of your statuses (`state`, its id, and `state_name`). Every status has a
**kind**, which says what it means wherever the 0.3.0 fields are read:

| Kind | Default statuses | `status` | `done_at` | `held_at`, `waiting_on` | `closed_at` |
| --- | --- | --- | --- | --- | --- |
| `open` | To Do, In Progress | `open` | null | null | null |
| `hold` (open, waiting on someone) | Pending | `hold` | null | set | null |
| `done` (closed) | Done | `done` | when it was completed | null | = `done_at` |
| `cancelled` (closed) | Cancelled | `done` | **null** | null | when it was closed |

So `status` is still `open`, `hold` or `done`, `done_at` is still "when it was completed" (a
cancelled task was not, so `list --done-since` leaves it out) and an on-hold status still has
`waiting_on` and `held_at`. The 0.3.0 commands keep their meaning: `hold` moves a task to the
first on-hold status (Pending), `unhold` and `undone` to the first open one (To Do), `done` to
the first done one (Done); a task already in a status of that kind stays in it. `add` puts a task
in the first open status unless `--state`, `--done` or a hold says otherwise.

`orca-tasks statuses` lists them in order; `statuses add <name> [--kind open|hold|done|cancelled]
[--color <c>] [--position <n>]`, `statuses edit <status> [--name] [--kind] [--color]
[--position]` and `statuses rm <status> [--move-to <status>]` change them (a status is named by
its name in any case, or its id). Colours: gray, blue, purple, teal, green, amber, orange, red,
pink. Deleting a status moves its tasks to `--move-to`, else to the first other status of its
kind, else to the first open one; renaming one renames it on every task; changing its kind
changes what its tasks report. At least one open, one on-hold and one done status always stay,
so `hold`, `unhold`, `done` and `undone` always have somewhere to go. Names are unique (ignoring
case and punctuation).

`list` shows open tasks unless told otherwise: `--status open|hold|done|all`, or several joined
by commas (`--status open,hold`); `--open`, `--hold`, `--done` and `--all` are short forms;
`done` there means closed (done or cancelled). `--state <status>[,<status>...]` lists the tasks in
those statuses (open or closed, unless `--status` also narrows it). `--done-since` means
completed; `--view` (today, upcoming, inbox, done: the 0.2.0 panel's tabs) means every status the
view shows. A held task is never `--overdue`. `hold <id> --on <text>` needs the text (it is what
the task waits on); holding a held task again changes the text and keeps `held_at`; `unhold` makes
it open; `done` completes it and clears both hold fields; a closed task cannot be put on hold
(reopen it first). `edit --state <status>` moves a task to any status, and `edit --on <text>`
sets what it waits on (putting an open task on hold).

Text output names the status only when it is not the first of its kind (`(status In Progress,
…)`), so tasks in To Do, Pending and Done print as before; a cancelled task prints as `[-]`.

### Projects

`--project <name>` on `add`, `edit` and `list` matches an Orca project in any case and with `-`,
`_` or spaces, and stores or filters by that project's exact name; a name that is not an Orca
project is kept as typed.

`list --group project --json` answers groups in display order (most open first, "No project"
last):

```json
{ "today": "2026-11-23", "groups": [
  { "project": "online-store", "orca": true, "open": 2, "hold": 1, "total": 3, "tasks": [ ... ] },
  { "project": null, "orca": false, "open": 1, "hold": 0, "total": 1, "tasks": [ ... ] } ] }
```

`open` counts open tasks only; `hold` counts tasks on hold. `projects --json` lists every Orca
project, then every other project tasks use:

```json
{ "from": "host-api", "updated_at": "2026-11-23T08:00:00.000Z", "projects": [
  { "name": "online-store", "orca": true, "id": "…", "kind": "git", "path": "/home/me/…",
    "hidden": false, "open": 2, "hold": 0, "done": 1, "total": 3 },
  { "name": "Personal", "orca": false, "id": null, "kind": null, "path": null,
    "hidden": false, "open": 1, "hold": 0, "done": 0, "total": 1 } ] }
```

The CLI learns your Orca projects from `~/.orca-tasks/orca-projects.json`, which the plugin
keeps current from Orca (`from: "host-api"`, refreshed every minute). Before the plugin has run,
or with `projects --refresh`, it asks `orca repo list --json` instead (`from: "orca-cli"`).

### Bots

`orca-tasks send <id>` hands a task to an Orca bot with Orca's own CLI:

```sh
orca orchestration send --to bot:<name> --type handoff --subject "<title>" --body "<the task>"
```

- **Which bot**: `--to <name>`, else the bot of the task's project, else the main bot "Orca". A
  bot is a project's bot when its name is the project's (in any case, with `-`, `_` or spaces), or
  when what it is for (`orca bot list`, the first paragraph of its SOUL.md) names the project.
  `orca-tasks bots <id>` shows the choice.
- **What it asks** (`--type`, Orca's own message types): `handoff` (the default: the bot owns the
  job and says what it did when it has finished), `question` (it answers in its reply and does
  not take the task on unless asked; the subject starts `Question:`) or `status` (for its
  information, nothing back; `FYI:`).
- **Which chat**: the bot's Home Chat, its main chat (`--chat home`, the default since 0.6.0; it
  was a new chat before), a new chat of its own (`--chat new`; not for `--type status`, which
  cannot start a chat), the chat the task was last sent to (`--chat last`, for "check progress"
  on earlier work) or any chat by its id.
- **What it gets**: the title, due, priority, project, tags, status, source and task id, the notes
  unless `--no-notes`, and your `--note` (an instruction such as "check progress") above them.
  For a handoff the bot is told that you tick the task off after reading its reply.
- **Afterwards** (`--state <status>`): the task moves to that status once the message is
  recorded; to an on-hold status (Pending) it waits on the bot (`waiting_on` is the bot's name).
  Without `--state` it moves to **In Progress** (since 0.5.1): your open status named In Progress,
  or the one that started as In Progress if you renamed it. `--keep-state` leaves the status as it
  is, and so does a send when you deleted In Progress.
- **What is kept**: a `handoffs` entry on the task (below), with its type, the chat and message id Orca
  answered. Orca's answer names the message but not the chat, so the bot's chats are searched for
  the new one (Orca titles it "your owner's agent: <subject>"); if it is not there yet, the worker
  looks again on its next round and fills in `chat_id`. `list` shows "with bot <name>" and `get` every handoff.
- **Status**: `bot-status <id>` reads the chat with `orca agent read orca_session_id:<chat> --json`:
  `working`, `done`, `waiting`, `blocked` or `unknown`, and the bot's latest reply. In the panel
  and the board the task shows the bot and its state, and "answered" once the bot is done or
  waits on you; the task stays in the status the send put it in.
  `take-back <id>` ends the handoff. A status message is not a handoff: the bot does not "have"
  the task, so it is not under `--with-bot`.

**In the panel and the board**, **Send to a bot…** in a task's details opens the send form:
**Send to** (the project's bot first, then Orca, then the rest), **As** (handoff, question, status), **Chat** (the bot's Home Chat, a new chat, or the chat it had before when
it has one), **Instruction**, **Include the notes**, and **Then** (move to an open or on-hold
status, or leave the status as it is). **Chat** starts at **The bot's Home Chat** (since 0.6.0).
**Then** starts at **In Progress** (since 0.5.1), or at
"Leave the status as it is" when you deleted In Progress. A line under it says what will happen.
Nothing is sent until you press Send. The choices (not the instruction) are remembered per
project in `~/.orca-tasks/send-prefs.json` and are where the form starts next time for a task of
that project (the bot only while it exists, the status only while it exists; a project with
nothing remembered for Then, including one last sent from 0.5.0 or earlier, starts at In
Progress; a project whose remembered chat is "a new chat" from 0.5.1 or earlier, when that was
where the form started, starts at the Home Chat once, and what you choose then is remembered).

**It needs a sender.** Orca's mail names who sent it, so `orchestration send` works only in an
Orca terminal (`ORCA_TERMINAL_HANDLE` is set there): run `orca-tasks send` in one, yours or an
agent's. When you press Send in the panel or the board, the worker opens a terminal in the
focused workspace (in the background, titled "Handoff Board: send to <bot>"), runs `orca-tasks send
<id> --to <bot> --type <type> --chat <new|home|last> --by panel [--note …] [--no-notes] [--state …
| --keep-state]`
in it, waits until the message is on the task (and the task in the chosen status), and closes the
terminal; an error it prints shows in the panel.

The CLI and the plugin's worker look for `orca` on PATH (or `$ORCA_CLI`), then in
`/Applications/Orca.app/Contents/Resources/bin/orca`.

### Send to the project

Besides a bot, a task can go to its **project**: a coding agent starts there, and the agent's
first prompt is the task. **Work in** says where:

- **A new worktree** (the default): Orca starts a new workspace for the task (a new branch and Git
  worktree of the project). Your own checkout is left as it is.
- **A new branch in its checkout** (branch in place): no new worktree. The agent starts in the
  project's own checkout (the workspace Orca has at the project's folder) and is told to start a
  new branch off a **base branch**, named after the task, and to work and commit there. The base
  is the repo's default branch (main, else master) or dev: only those that exist, locally or on
  origin, are offered, and it starts at dev when there is one. Before anything starts, the plugin
  reads the checkout with `git` and refuses when it has uncommitted changes to tracked files
  (untracked files do not count), naming them; it never stashes, resets or discards anything.
  The agent is told the same: check `git status --porcelain --untracked-files=no` first, and if it
  prints anything, stop and report the changed files. Then `git switch <base>`, `git pull
  --ff-only` (if that fails, say so and go on from the local base) and `git switch -c <branch>`.
  When a branch of that name exists (locally or on origin), the plugin picks `<name>-2` (and so
  on). While an agent is at work in the checkout (working, or waiting for your permission), a
  send in place there is refused, from the panel and the CLI alike, so that agent's branch is not
  switched away under it. For a project on
  another host (SSH, a paired server) the plugin cannot run `git` there: it offers main and dev,
  checks nothing, and the agent stops if the base is missing or the checkout is not clean. It
  needs a workspace for the checkout in Orca: when Orca has none (only worktrees are open),
  branch in place is not offered for that project.

Work in and the base are remembered per project with the other choices, so the next send to that
project starts there, in the details' form, the send menu and the CLI alike; each lets you change
them for one send.

- **Where**: the task's project must be one of your Orca projects, and a Git one (Orca starts
  workspaces only in Git projects). The send menu (▶ on a task, see
  [The send menu](#the-send-menu)) can also start it in any other of your Orca Git projects; the
  task keeps its own project, and the choices are remembered for the project it went to. The
  workspace (or, in place, the branch) is named after the task: its title in a few words and the
  start of its id (`fix-the-login-bug-2ec2`).
- **Which agent**: Claude Code (`claude`, the default) or Codex (`codex`).
- **What it gets**: where to work (its new worktree, or the steps above for a branch in its
  checkout), your instruction, then the title, due, priority, tags, source(s) and task id,
  the notes unless you leave them out, and how to read the task again (`orca-tasks get <id>`). Orca
  takes at most 4096 characters, so very long notes are cut, with a pointer to the rest.
- **Afterwards**: moves the task to a status, In Progress unless you choose another or to leave
  it, as for a bot (an on-hold one waits on "<agent> in <workspace>", or "<agent> in <branch>"). The
  task records the workspace, and for a branch in place the branch and its base (`workspaces`,
  below).
- **In the panel and the board**, **Send to the project…** in a task's details (shown when the task
  has a project) opens a small form: the project, **Agent**, **Work in** (a new worktree, or a new
  branch in its checkout, greyed out with the reason when the project cannot take one), **Base**
  (for a branch in place), **Then**, an **Instruction**, **Include the notes** and **Show the
  workspace in Orca** (off: it starts in the background; in place, it shows the checkout). Nothing starts
  until you press **Send to <project>**. The choices (not the instruction) are remembered per
  project. Afterwards the details show the workspace (in place: `<branch> off <base> in
  <checkout>`), what its agent is doing (working, waiting for
  your permission, done, idle, asleep, or "workspace removed"), **Open the workspace** and
  **Check**; rows and cards show the agent and its state. The worker reads it every minute with
  `workspace.list` (and when you press Check).
- **How**: the worker calls Orca's host API `workspace.create` with the project, the name, the
  agent and the prompt. In place, it finds the checkout's workspace with `workspace.list` (the one
  at the project's folder) and starts the agent there with `agent.launch`, the prompt telling it
  to start the branch: Orca's plugin API has no call to switch or create a branch in a workspace,
  so the agent does that part. `git` runs in the worker (`for-each-ref`, `status`),
  read-only. That needs two capabilities, `workspace:create` and `agent:launch`, which 0.5.0 adds
  (branch in place, 1.1.0, needs nothing more): Orca asks you to approve the update. Until you do,
  the form says what to approve and sends nothing. No terminal is opened for it (a bot send needs
  one only because Orca's mail needs a sender).
- **Status**: in place, what the details show is the checkout's workspace, so it reads what any
  agent there is doing, not only this one.
- **CLI**: `orca-tasks send <id> --to-project [--agent claude|codex] [--mode worktree|branch]
  [--base <branch>] [--note …] [--no-notes] [--state … | --keep-state] [--open] [--dry-run]` runs
  `orca worktree create --project <project> --name <name> --agent <agent> --prompt <the task>
  --no-parent` (`--open` adds `--activate`) and records the workspace the same way. With `--mode
  branch` it checks the checkout with `git` as the worker does, finds its workspace with `orca
  worktree show --worktree path:<folder>`, asks `orca agent list --worktree path:<folder>` whether
  an agent is at work there (working, blocked or waiting), and runs `orca agent launch --agent
  <agent> --worktree path:<folder> --prompt <the task>` (`--open` adds `--focus`). Without `--mode` and `--base`, it
  takes what the panel last chose for the task's project (`send-prefs.json`), else a new worktree
  and dev; the CLI does not change what is remembered. A refused send (no such base, uncommitted
  changes, an agent at work in the checkout) exits 2. `--dry-run` shows what would refuse it now
  (`refused` in JSON, null when nothing would) beside the branch and the prompt, and exits 0; it
  asks Orca nothing, so an agent at work there shows only when you send.

### Merging

Duplicates come in from different places: an agent that collects tasks can pick up the same ask
from a chat message and from a meeting's notes. Merging keeps one task and folds the others into it.

- **The kept task** keeps its title and status, and gets from the others:
  - their notes, each under a `## Merged from <title> (<id>)` heading (with its source);
  - their sources (`sources` lists them all, its own `source` first) and tags, each once;
  - their bot handoffs and project workspaces, in time order;
  - the earliest created date, the earliest due day (with its time) and the highest priority.
    The confirm step shows these and lets you choose otherwise (its own, none, another task's due
    day, any priority).
- **The others** are not deleted: they move to the first cancelled status (Cancelled) with
  `merged_into` set to the kept task and `merged_at`. `orca-tasks get <old id>` prints the task
  and the kept one (JSON: `merged_into` is the kept task). `add --dedupe --source <s>` answers the
  kept task when `<s>` belongs to it or to a task merged into it, so a merged duplicate is never
  added again; `list --source <s>` finds the kept task too.
- **Undo**: the latest merge can be undone (the notice's **Undo**, or `orca-tasks merge --undo`)
  as long as none of its tasks changed since; the file keeps what they were (`last_merge`).
- **In the sidebar and on the board**: Cmd-click (Ctrl-click) or Shift-click tasks to pick them; a
  bar shows how many are picked, with **Merge…** and **Clear** (Esc clears). **Merge…** on a task's
  details starts from that task (and any picked ones) and lets you add others. The confirm step
  lists them with the one to keep (the oldest to start with), Due, Priority and Created.
- **CLI**: `orca-tasks merge <keep> <id> [<id>…] [--due earliest|keep|none|<day>] [--priority
  highest|keep|<p>] [--created earliest|keep] [--dry-run]`, and `orca-tasks merge --undo`.

### Triage with AI

**Triage with AI** (✦ in the sidebar's top area, **Triage with AI** in the
board's toolbar) asks Claude Code two things in one run: which open tasks look like duplicates,
and what to set on each task in To Do (the first open status). It shows one review of both.
Nothing changes until you accept. Since 1.0.0 it also finds duplicates, which Suggest merges
(since 0.6.0) did on its own; 1.0.0 called the feature Tidy up with AI. The earlier commands still
work (see CLI below).

- **While it runs**, the review shows how long it has taken (and, for more than 40 To Do tasks,
  the batch: Claude Code gets 40 tasks at a time, each batch told the start days the earlier ones
  suggested). The duplicates are asked at the same time, in a run of their own. **Cancel** (or
  Esc, or **Close**) stops Claude Code; the Triage with AI button leaves a run going alone.
- **The review** replaces the list or the board: the **Duplicates** first, then the **Changes**.
  Rows keep their order when acted on, so nothing moves under the pointer.
- **A duplicate row** shows the task to keep and each task folded into it (with its source), what
  the kept task's due day and priority become (before → after, only when they change), a
  one-line reason and a confidence, and:
  - **Merge** (A) merges the group as [Merging](#merging) does: the kept task gets the others'
    notes, sources, tags and history, the earliest due day and the highest priority; the others
    move to Cancelled with `merged_into`. The row shows ✓ Merged.
  - **Edit** (E) opens the group's choices: the task to keep (any of them), the due day (the
    earliest of them, the kept task's own, or none) and the priority (the highest, or the kept
    task's own), then **Merge as edited** (Enter or A).
  - **Skip** (S) says they are not duplicates: the row greys (**Restore** brings it back), and the
    next run leaves the group out (its pairs of tasks are added to `merge-dismissed.json` when the
    next run starts, so a Restore before then counts).
  - **Done** (X) merges the group, then marks the kept task done. The row shows ✓ Merged, done.
  - **Delete** (⌫) asks once, in the row ("Delete "…" without merging? Undo last triage puts it
    back."), then deletes the other tasks as `orca-tasks rm` does, without merging; the kept task
    stays as it is. The row shows Copies deleted.
  - A group with a task changed after the run (by hand, an agent, another panel), closed or merged
    since shows "Changed since", with nothing to act on; a group refused when applied says why. A
    change made from the review itself does not count: accept a task's change row, then merge its
    group (or the other way round), and both apply. The review keeps each task's stamp after its
    own changes (`review.bases`) for that.
- **A change row** shows its task's changes as before → after, every day with its weekday (`Due
  Tue 2026-12-01 → Thu 2026-12-03 from "before the Thursday call"`; `Status To Do → In Progress`
  with why work looks under way; `Status To Do → Pending` with what it waits on), a one-line reason
  and a confidence, and:
  - **Accept** applies that row; **Edit** opens the priority, start and due fields (and checkboxes
    to keep the status or project change), then **Accept as edited**; **Skip** greys it
    (**Restore** brings it back); **Done** moves the task to Done at once, as `orca-tasks done`
    does (no line in its notes), and shows the row as ✓ Done; **In Progress** (since 1.2.2) moves
    the task to In Progress at once, as its status menu would (off hold too; no line in its notes;
    whatever the row suggests), and shows the row as ✓ In Progress; it is left out when there is no
    In Progress status or the task is in it already, and never shown on a duplicate row; **Delete** asks once, in the row
    ("Delete …? Undo last triage puts it back.", with **Delete task** and **Keep it**; Esc keeps
    it too), then deletes the task as `orca-tasks rm` does and shows the row as Deleted.
  - A **Done** suggestion is a flag pointing at the row's **Done**; a **Cancelled** one is a flag
    with its own **Mark Cancelled** button; **Accept** and **Accept all shown** never close a
    task. Claude Code may flag a task as **Looks safe to delete** (plainly not a real task, such as
    an empty test task, or one whose own text says it is obsolete), with its reason; the row's own
    **Delete** is the only way to act on it.
  - An accepted row turns green; a row that could not be applied says why (the task changed after
    the suggestion, or its start would come after its due).
- **Accept all shown** applies every change row still waiting (not skipped, not being edited), in
  one write. It never merges, marks a task done or deletes one, and moves a task to In Progress only when
  its row suggests it: duplicates are merged one row at a
  time.
- **Undo last triage** puts back every task accepted, merged, marked done, moved to In Progress
  or deleted from the
  run, in one step (a task marked done goes back to the status it had; a deleted task comes back
  exactly as it was, id, fields, notes and history, at its place in the list); a task changed
  since stays as it is and the notice says so. The file's `last_triage` keeps each task as it was
  before the run first changed it.
- The answer's parts that the checks dropped, and a part that gave no usable answer, are listed
  under the rows. When one of the two questions fails (Claude Code's answer is not the JSON asked
  for, or it errs or takes too long) and the other answered, the review shows the other's rows
  with that warning; when Claude Code is missing, is stopped, or neither answers, the review says
  so, with **Try again**.
- **Leaving and coming back.** The run belongs to the plugin's worker, not to the panel: hiding the
  panel (another sidebar view or tab, closing the sidebar or the floating workspace) or Orca
  reloading it does not stop it; only Cancel or Close does. Coming back, the panel shows the run
  still going (then its review), or reopens the review as you left it (each row accepted, merged,
  skipped, edited or waiting), while rows still wait. Your decisions are kept beside the run in
  `~/.orca-tasks/triage-suggestions.json` (`review`), so the sidebar, the board and the floating
  workspace show the same review, and an open review follows what is decided on another surface
  or with `orca-tasks apply-triage`. After **Close**, or once no row waits, it does not come back by
  itself; the button then offers **Review (N waiting)** (✦ with the count in the sidebar) while
  rows wait, and **Run again** in the review asks Claude Code afresh.
- **What a change can be**: `priority`; `start` (on or after the run date, spread over the days by
  priority and the work already planned, Monday to Friday unless the task says otherwise); `due`,
  only when the task's own title, notes or source state or imply a deadline, with the words it
  comes from (`due_from`): words found in the task, at least 6 characters, that say when (a
  number, a weekday, a month, or a word such as by, before, due, until); a move to In Progress
  (since 1.2.0; the status a send moves a task to: the open one named In Progress, else the one
  that started as In Progress; offered only when the first open status, To Do, is triaged) with `progress_reason`, one short line saying why work looks under way: its start day
  is on or before the run date, it is with a bot or a coding agent (`sent_to`) and nothing in its
  notes says that work stopped, its notes,
  checklist or sources show work begun, or its due day is within 2 working days of the run date
  and it is plainly next; never for a task with none of these; a move to a hold status (Pending)
  with `waiting_on`; `project`, only one of your projects (`orca-tasks projects`, hidden
  ones left out).
- **The checks**: an unknown task id, status or project; a day that is not an exact date
  (`YYYY-MM-DD`, or with its weekday as `Wed 2026-12-02`, which must be right) or is before the run
  date; a start after the due day; a due day whose `due_from` is not the task's own words that say
  when; a move to Pending without what it waits on; a move to In Progress without
  `progress_reason`, or for a task whose start (as it is, or as suggested) comes after the run
  date; a move to another open status (or to In Progress from a status other than To Do). Each is dropped
  with a warning, the rest of that task's suggestion stays. A duplicate group keeps only ids of the
  open tasks Claude Code was given, two or more to a group, each task in one group (the surer
  one); a group skipped or dismissed before is left out.
- **Applying** goes through the same code as `orca-tasks edit` and `orca-tasks merge` (the
  store's `patchTask` and `mergeTasks`, under the lock), so the orders, the status bar, the due and
  start reminders and every open panel see it at once. Each task changed by an accepted change gets
  one line at the end of its notes, `AI triage <run date>: <what changed>`, in place of such a
  line already there (also one written before 1.0.0, `AI triage …`). A merge adds the others' notes
  under `## Merged from …`, as a merge by hand does.
- **CLI**: `orca-tasks suggest-triage [--state <status>] [--limit <n>] [--timeout <seconds>]
  [--no-duplicates] [--json]` prints the duplicate groups (each with its `apply-triage … --merge`
  command) and the suggestions (the warnings on standard error), and keeps the run in
  `~/.orca-tasks/triage-suggestions.json`; the panel's runs are kept there too. `orca-tasks
  apply-triage <id...>` or `--all` applies that run's changes (`--confirm-close` also applies the
  close flags), `apply-triage <id...> --done` marks those tasks done and `--delete` deletes them
  (only with ids), `apply-triage <id...> --merge` merges the duplicate groups those tasks are in, as
  suggested (with `--done`: merge, then mark the kept task done; with `--delete`: delete the
  others instead), and `apply-triage --undo` undoes the last. `--all` never merges. A task or group
  that changed after the run is skipped. `tidy` and `apply-tidy` (the names in 1.0.0) are the
  same commands; `orca-tasks suggest-merges [--timeout <seconds>] [--json]` still
  prints the duplicates alone, in its earlier output, with the `orca-tasks merge` command for each.
- **Keys** (since 0.9.3), in the review, while the focus is not in a field or in the details beside
  it; each button shows its key, and **?** lists them:

  | Key | In the review |
  | --- | --- |
  | ↓ ↑ or J K | Move a ring between the rows still to decide (waiting, skipped, being edited), never onto a decided or changed one; the rows never move. The duplicates come first |
  | Home, End | The first, the last waiting row |
  | A | Accept the row with the ring (on a duplicate row: Merge); before a row has it, A, E, S, X, I and Delete are left to the panel. The ring moves to the next waiting row (as after S, X, I and Delete) |
  | E | Edit it. In a change row's editor: 1 2 3 4 0 the priority (urgent, high, medium, low, none); S or D, then 1 2 3 M W the start or due day (1, 2 or 3 days after the run date, the Monday after it, one week after it; the row lists each date), P the date picker, 0 no change to that day (it stays as it is). In a duplicate row's editor: its three choices. Enter or A accepts as edited, Esc unmarks the date row, then cancels the edit. The arrows and J K wait until then |
  | S | Skip it, or restore a skipped one |
  | X | Mark the task done (as the status menu's X); on a duplicate row, merge, then mark the kept task done |
  | I | Move the task to In Progress (since 1.2.2), as the row's **In Progress** does; nothing on a duplicate row or a task in In Progress already |
  | Delete or Backspace (⌫) | Ask "Delete …?" in the row; Delete, Backspace or Enter again deletes (on a duplicate row, the other copies), Esc keeps it |
  | Shift+A | **Accept all shown**, after a question in the review (Shift+A again or Enter: yes; Esc: no) |
  | U | **Undo last triage**, after a question (U again or Enter: yes; Esc: no) |
  | ⌘Z (Ctrl+Z) | Undo the last action in the review (since 0.9.4): see below |
  | ⇧⌘Z (Ctrl+Shift+Z, Ctrl+Y) | Redo what ⌘Z took back |
  | Esc | No to a question, then out of the editor, then close the review as **Close** does |

  The keys are the same in the sidebar, on the board and in the floating workspace, and work on a
  review shown again after leaving and coming back. With the review shown, ?, N, O and / keep
  their meaning; with a task's details open beside it, the panel's task keys (X, P, C, T, S, D,
  the priority keys) act on that task while the focus is in its details. Clicking a row or its
  button gives it the ring.
- **⌘Z, one action at a time** (since 0.9.4). Each action taken in the review is one step:
  **Merge**, **Merge as edited**, **Accept**, **Accept as edited**, **Mark Cancelled**, **Done**,
  **Delete**, **Skip**, **Restore**, and **Accept all shown** (one step for the whole batch). ⌘Z
  (Ctrl+Z) takes back the last one: its tasks go back exactly as they were (a deleted task with its
  id, fields, notes and history, at its place in the list), its rows as they were (an edit's
  changes stay for the next accept), and the notice says what was undone, with **Redo**. A merge
  goes back whole: when one of its tasks changed since, none of them goes back, and the notice
  says why. Pressing it again steps further back. ⇧⌘Z (Ctrl+Shift+Z, Ctrl+Y) takes it again;
  anything else done in the review drops what Redo had. **Undo** and **Redo** at the top of the
  review do the same. A task changed since an action (by hand, an agent, another panel) stays as it
  is, and the notice says so. **Undo last triage** still takes back the whole run, and leaves
  nothing to step through. ⌘Z does nothing while a question waits (Delete, Accept all, Undo last
  triage), and in a text field or the date picker it stays the field's own undo.
  - The steps are kept beside the run in `triage-suggestions.json` (`review.history` and
    `review.redo`), so they survive leaving the panel and coming back, and the sidebar, the board
    and the floating workspace step through the same list. The tasks go back through the store,
    under its lock, from the copies `last_triage` keeps; a step undone leaves `last_triage` with
    the run's other changes.
  - The list and the board have a ⌘Z of their own (since 0.9.6, see [Shortcuts](#shortcuts)); in
    the review, ⌘Z is the review's.
- **What Claude Code gets**: Claude Code runs once on this computer without a terminal or a chat:
  `claude --print --output-format text --no-session-persistence --strict-mcp-config --tools ""`,
  from the temp folder, with the prompt on its standard input. The worker (or the CLI) runs it
  directly, as it runs `orca`, so it needs no Orca access beyond what the plugin has. It looks for
  `claude` on PATH, then in `~/.claude/local/`, `~/.local/bin/`, `/opt/homebrew/bin/` and
  `/usr/local/bin/` (`$ORCA_TASKS_SUGGEST_AGENT` names another program that takes the same
  arguments). The agent has no tools and no MCP servers, so it can read nothing but the prompt,
  and nothing of the session is saved. It gets only this:
  - for the duplicates (one run): the open tasks (at most 300, the most recently changed), each
    with its `id`, `title`, `notes` (the first 1000 characters), `sources`, `tags`, `project`, due
    day and status;
  - for the changes (one run per 40 tasks): the run date with its weekday; a calendar of the 42
    days from it, each with its weekday; for each task in the status, its `id`, `title`, `notes`
    (the first 1000 characters), `sources`, `tags`, `project`, `priority`, `start`, `due` (with its
    time), `created` and `sent_to` (since 1.2.0: the bot the task is handed to now, not taken
    back, and the coding agent it was last sent to its project with, each by name with the day it
    was sent, such as `bot Ada, Tue 2026-12-01`); for the other open tasks (at most 150), their
    `title`, `priority`, `start` and `due`; how many open tasks (the status's other tasks included) start and are due on each
    of those days; your project names; the names of your hold, done and cancelled statuses, and
    of In Progress when the first open status (To Do) is triaged.

  Claude Code sends the prompt to Anthropic's API under your own sign-in, as any prompt you give
  it. Without Claude Code the review says to install it (`npm install -g
  @anthropic-ai/claude-code`, then sign in once with `claude`); no answer in time (3 minutes a run)
  says so, with **Try again**.

### The inbox (Simple Todo's format)

Agents that only append text can keep doing so: one line per task, appended to
`~/.orca-tasks/inbox.md` (create it if it is missing). The plugin takes lines in within a few
seconds, and every CLI command takes them in first, then the file is emptied.

```
- [ ] Text of the task !high @project-name #tag due:2026-01-31
```

Markers are optional and may sit anywhere: `!urgent`, `!high`, `!medium`, `!low` (or `!u`, `!h`,
`!m`, `!l`) for priority, `@name` for the project, `#name` for tags, `due:YYYY-MM-DD` (or
`due:today`, `due:tomorrow`, `due:fri`, `due:+3d`, and a time: `due:fri@15:30`,
`due:2026-01-31T09:00`). `start:<day>` (the same words, with a time too: `start:mon@9:30`) sets
the planned start day; a line whose start is after its due comes in without the start.
`source:<text-without-spaces>` sets the source. `- [x]` adds it as done.

This is the format of Simple Todo's `~/.simple-todo/inbox.md`. To keep existing agent
instructions working without editing them, turn on **Also take in Simple Todo's agent inbox** in
the plugin's settings: lines appended there then come into this list instead. Leave it off while
you still use Simple Todo, or the two plugins race for the same file.

## The board

The board is a custom editor for files ending in `.agenttasks`. Press **+** in the tab bar (or
run it from the command palette) and choose **Open Handoff Board**: Orca opens an untitled
`.agenttasks` tab with the board in it. The file stays empty; the tasks come from the worker.
Where it lives, floating workspace (recommended) or main area, is under
[Where to open the board](#where-to-open-the-board). (Orca opens editor tabs only for files
inside a workspace, and the plugin never writes into one.)

- **List**: a group per status (its colour, name, a chevron, a count and "Show N more"); rows show
  the status dot (a menu of the statuses), the priority, on hold, the bot, the due chip (red when
  overdue, amber today), "starts Wed" while the start day is ahead (and "starts today" on it),
  checklist progress, the project (an Orca project opens its workspace) and tags.
- **Board**: a column per status. Drag a card to another column, or within its own.
- **Details**: title, status, start day and time, due day and time, priority, project, tags, what it waits on, notes
  with the checklist, the bot (the send form, its state and reply, Check the bot, Take back), the
  source link, the id, Put on hold and Delete. Fields save when you leave them.
- **Statuses** (in **⋯** in the top area): each status with its colour, name, kind and task count; drag
  it by its grip (or use the arrows) to put it elsewhere in the order, delete it (its tasks move to the first other status of its kind), or add one.
  Closed statuses are left out when the due filter shows only open work (Overdue, Upcoming, No
  due day).
- **The top area**: see [The top area](#the-top-area). Quick add adds to the project filter's
  project when the line names none; with Due today or Upcoming shown it gives the task that view's
  day as its due day, unless the line names a due day or its `start:` comes after that day.

### The top area

Since 1.0.0 the top area of the sidebar, the board and the floating workspace is compact; what is
used often is one click (or one key) away, and the rest is in **⋯**:

| Control | Sidebar | Board, 1100 px and wider (`data-one-row`) | Board, narrower | Key |
| --- | --- | --- | --- | --- |
| "Handoff Board" title | – | from 1440 px (`data-title`) | – | |
| List / Board | – | row 1 | row 1, icons only | V |
| Quick add (+) | row 1 | row 1 | row 1 | N (sidebar: / too) |
| Board ▾ (where to open the board) | row 1 | – | – | |
| Search | – | row 1 | row 2 | / |
| Show (due filter) | row 2 | row 1 | row 2 | |
| Project filter | – | row 1 | row 2 | |
| Overdue toggle (when any is overdue) | row 2 | row 1 | row 2 | |
| Counts (`13 open · 4 high · 2 with a bot`) | row 2 (without the bots) | row 1 (the bots from 1440 px) | row 2 | |
| ✦ Triage with AI (its waiting count) | row 2, icon | row 1 | row 1 | |
| ⋯ | row 2 | row 1 | row 1 | |
| ⋯ → Order: Manual / Smart | ✓ | ✓ | ✓ | O |
| ⋯ → Group by project | ✓ | – | – | |
| ⋯ → Statuses and start reminders… | ✓ | ✓ | ✓ | |
| ⋯ → Keyboard shortcuts | ✓ | ✓ | ✓ | ? |

- **⋯** is a menu (arrows and Enter move and pick; Esc or a click elsewhere closes it). The order
  and the grouping stay open in it, so the list changes behind it at once; Statuses and the
  shortcuts close it. The order is per view, as before (the sidebar's list, the board's list and
  the board's columns each keep their own); O switches the view shown and says so in the bar.
- **Quick add** shows a short example; its tooltip has the whole syntax.
- The counts' tooltip always has all three numbers.
- Before 1.0.0 the board's toolbar had the title, Manual or Smart, Suggest merges, Statuses and ?
  in it, with quick add on a row of its own below 1440 px, and the sidebar four rows (quick add;
  Show, Board, Suggest merges, Statuses, ?; the counts; the order and Group by project), with
  Triage with AI on the To Do header.

### Where to open the board

The sidebar's **Board** button opens the board where it was opened last (`place` in
`ui-state.json`; the floating workspace to start with); **▾** beside it lists both places:

- **Floating workspace (recommended)**, also **Handoff Board: Open Board in the Floating
  Workspace** (`tasks.openBoardFloating`): runs Orca's `floatingWorkspace.maximize`
  (`commands.run`), which shows the floating workspace full window while it is switched on and
  closed, and is refused otherwise. The worker then looks for `.agenttasks` files in the floating
  workspace's default folder (`<Orca's user data>/floating-workspace`: `~/Library/Application
  Support/orca/` on macOS, `~/.config/orca/` on Linux; `tasks.boardPlaces`), and the bar says
  what happened: shown, and the board is one of its tabs; shown, and no board there yet, with the
  step (**+** → **Open Handoff Board**); or not shown (open already, or switched off). It
  never names a path. When Orca's settings put the floating workspace in another folder, the
  worker cannot tell, and gives the step each time.
- **Main area**, also **Handoff Board: Open Board in the Main Area** (`tasks.openBoard`,
  Cmd+Shift+X): the board file at the top of the focused workspace (`Handoff Board.agenttasks`, or
  any `.agenttasks` file there), in an editor tab.

**The tab's name.** While the floating workspace's folder holds a board file Orca named
`untitled.agenttasks` (or `untitled-1.agenttasks`...), the board shows a hint, until dismissed
(`hintDismissed`): double-click the name on the tab, or right-click the tab or the path above the
board and choose **Rename**, then type `Handoff Board` and press Enter (Orca selects the name
without `.agenttasks` and keeps it). Orca's own **Rename tab** action (`tab.rename`, which a plugin
can run with `commands.run`) renames only terminal and agent tabs, so the hint has no button for
it. The plugin does not rename the file itself: Orca moves an open tab only when it renames the
file; a file renamed outside Orca leaves its tab marked as renamed.

**The board's layout** follows the width it has (`src/board/layout.ts`): one compact toolbar
(quick add joins its row from 1440 px wide); the details docked beside the list or the board from
900 px wide (a third of the width, 340 to 480 px), stacked under them below that; board columns at
least 220, 250 or 290 px wide that scroll sideways inside the board. The sidebar keeps its own
narrow layout.

What Orca lets a plugin do here: show the floating workspace (full window), but not open a file in it
or choose its tab (`editor.open` finds only the window's workspaces, and the floating one is not
among them), and not name a new file (a `newFiles` contribution always makes `untitled<ext>`; the
tab shows the file's name). The board's page learns only its own size, not where it is shown. So
the board shows in the floating workspace once you add it there (**+** → **Open Handoff
Board**), and the Board button comes back to that tab.

## Quick actions

In the sidebar and on the board (list rows and cards), pointing at a task, or giving it the
keyboard focus, shows small icon buttons at its right edge, laid over it so nothing moves:

- **One icon per status** the task can move to (all of yours but its own), in your order, with
  your status's name as its tooltip: ✓ for a done status, a clock for an on-hold one, ✕ for a
  cancelled one, ▶ for In Progress and ○ for another open one. A click moves the task there, as
  the status menu does, and never opens it; ▶ on an open task no bot has opens the send menu
  instead (below). Moving to an on-hold status (Pending) puts it on hold
  as before, waiting on nobody yet: **Waiting on** in its details says on whom.
- **When they do not all fit** (a sidebar row takes 4, a card 3, a board list row 6), your first
  done, on-hold and cancelled statuses (Done, Pending, Cancelled) come first, with ▶ right after
  Done when it opens the send menu; the others go to **…**.
- **…** lists those statuses and the other actions: **Open**, **Send to a bot…**, **Send to the
  project…** (a task with a project), **Merge…** and **Pick for a merge**.
- Keys for the same, on the task under the cursor (or the open one): **X** or **Space** done,
  **P** Pending (your first on-hold status; P again takes it off hold), **C** Cancelled (your
  first cancelled status; C again reopens it). Without a cancelled status, C says so.

### The send menu

▶ (In Progress) on an open task that no bot has opens a menu by the button; the task stays
closed. It lists:

- **Bots**: the one the send form would pick first (the bot chosen last for this project, else
  the project's bot, else Orca), then the others, as `orca bot list` gives them. A paused bot is
  greyed out. They come from Orca a moment after the menu opens.
- **Projects**: the task's own project first when it is one of your Orca Git projects, then your
  other Orca Git projects (folder projects take no workspaces; hidden ones are left out).
- **Work in**: **A new worktree** or **A new branch in its checkout** (see
  [Send to the project](#send-to-the-project)); it starts at what the task's project chose last,
  and choosing keeps the menu open. For a branch in its checkout, each project is listed once per
  base branch it has, the one it starts at first (`online-store · off dev`, `online-store · off
  main`); a project without a checkout in Orca, or without main or dev, is greyed out with the
  reason. The branches come from the worker a moment after the menu opens.
- **Only move to In Progress**: the move ▶ made before, without sending.

A click, or the arrows (Home, End) and Enter, sends at once with the forms' usual choices: to a
bot's Home Chat as a handoff, with the notes unless this project's last send left them out; or to
a project with the agent, notes and **Show the workspace in Orca** chosen there last (Claude Code
at first), in a new worktree or on a new branch off the base picked, as **Work in** says. The task moves to In Progress, and the bar at the top
says "Sending…" and then what happened, or why not. Esc or a click elsewhere closes the menu, and
the keyboard goes back to the row or card. For an instruction, a question, a status message or
another chat, use the forms in the task's details.

A task a bot has (a handoff not taken back) and a closed task keep the plain ▶: it moves the task
to In Progress.

## Shortcuts

| Command (palette) | macOS | Windows and Linux |
| --- | --- | --- |
| **Handoff Board: Show or Hide Sidebar** | Cmd+Shift+U | Ctrl+Shift+U |
| **Handoff Board: Open Board in the Main Area** | Cmd+Shift+X | Ctrl+Shift+X |

- **Show or Hide Sidebar** opens the right sidebar on the tab it showed last, or hides it when it
  is open; it is Orca's own **Toggle Right Sidebar** (Cmd+L / Ctrl+L) under a name of its own. To
  switch to Handoff Board from another tab such as Files, click the status bar item.
- **The status bar item** (`12 open · 3 high · 2 overdue`) runs **Handoff Board: Show in the
  Sidebar** when it is clicked: the right sidebar opens if it is closed and switches to Handoff Board
  from any other tab. A click while Handoff Board is showing leaves it open; Show or Hide Sidebar
  hides it. The worker runs `orca plugin open <key> --panel tasks` for this. When that cannot
  work (Orca's CLI is not found, or no workspace is open), the click shows or hides the sidebar
  instead, as Show or Hide Sidebar does. Its tooltip has the counts and says what a click does.
- **Open Board in the Main Area** opens the board file in the focused workspace, like **Main
  area** under the sidebar's **Board** button (see
  [Where to open the board](#where-to-open-the-board)); without one it says how to make it.
  **Open Board in the Floating Workspace** has no shortcut; give it one there.
- Neither chord is one of Orca's own shortcuts or the code editor's. To change or remove one:
  Settings → **Shortcuts**, group **Plugins** (or search for "Handoff Board"); its **Conflicts**
  filter shows a chord bound twice.

### In the panel and on the board

These keys belong to the page itself, so they work while the sidebar panel or the board has the
focus (click in it first), and Orca's Settings → Shortcuts does not list them. Press **?** (or the
**Keyboard shortcuts** in **⋯** at the top) to see them there.

| Key | What it does |
| --- | --- |
| ↑ ↓ or J K | Move between the tasks shown. With the details closed a cursor moves (an outlined row or card); with them open the details follow, unless a send or merge form is open there |
| Enter | Open the task under the cursor |
| X or Space | Done, or reopen, the task under the cursor (else the open one) |
| P | Pending: the task under the cursor (else the open one) to your first on-hold status; on hold already, back to your first open status |
| C | Cancelled: to your first cancelled status; cancelled already, reopened (your first open status) |
| T | Open the triage menu of the task under the cursor (else the open one): status, priority, start, due. In the menu, T closes it |
| 1 2 3 4 0 | Priority of that task: urgent, high, medium, low, none. In the triage menu too |
| S or D, then 1 2 3 M W | Its start or due day: 1, 2 or 3 days after the run date, the Monday after it, or one week after it (the menu opens with that row marked and shows each date). P instead opens the date picker, 0 clears it. Esc unmarks the row |
| N | Put the cursor in quick add (in the sidebar, / too) |
| / | Search (the board) |
| V | List or board (the board) |
| O | Order: manual or smart, for the view shown (also in **⋯**); the bar says which |
| Cmd+Enter (Ctrl+Enter) | In a field of the details (notes, title, tags): save it and stay. In a send form: send |
| Esc | Close what is on top: a menu (the status menu, ⋯), the shortcuts list, a send or merge form, a question in the Triage with AI review, the details, Statuses, the review; then clear the picked tasks |
| Mouse back button, Cmd+[ | Back: close what is on top, as Esc does (the details first, then a form or menu on top of them); then go back to the view before: the Show filter, the project, list or board (the board). A Logitech MX Master's thumb button, or any mouse's button 4 ("back"), whichever of its pointer, mouse or `auxclick` events arrive (one step per press); the Browser Back key, Cmd+[ (also in a field) and Cmd+Left (not in a field) too |
| Mouse forward button, Cmd+] | Forward again: the view Back left, or the task it closed; Cmd+Right too (not in a field) |
| ⌘Z (Ctrl+Z) | Undo the last change made from a task's status menu or quick triage (status, priority, start, due, Done or reopen; the row's tick, the hover icons and X, P, C, 1 2 3 4 0, S, D too), one at a time. Not edits in the details pane, drags or sends. A notice says what was undone, with Redo. A task changed since that change (by hand, an agent, another panel) is left as it is and the notice says so. In a text field ⌘Z is the field's own; in the Triage with AI review it is the review's |
| ⇧⌘Z (Ctrl+Shift+Z, Ctrl+Y) | Redo what ⌘Z took back; any new change drops it |
| ? | Show or hide the list of these keys |

- **⌘Z's history** is kept by the worker in `~/.orca-tasks/list-history.json`: each change with the
  task as it was before and after, the last 50 each way. The sidebar, the board and the floating
  workspace share it, and it outlasts the panel and Orca. ⌘Z puts the task's earlier copy back
  through the store, under its lock, only while the task is as that change left it; ⇧⌘Z puts the
  copy from after the change back the same way.

- **A mouse's back button**: Orca does not pass the mouse's back and forward buttons (buttons 4
  and 5) to plugin panels, so a thumb button does nothing in the panel or the board by itself. Have
  the mouse software send the keystroke Cmd+[ (and Cmd+] for Forward) for Orca alone, for example
  Logi Options+'s app-specific settings for Orca: Back button → keystroke ⌘[. The page takes both
  also from a field.
- **Logging what the mouse sends** (off by default): turn on the plugin setting **Log back and
  forward events** (Settings → Plugins → Handoff Board), or run `agentTasksDebugNav(true)` in the
  frame's console (or open it with `?debug-nav`). The page then tells the worker about every
  event that could be a back or forward gesture, and the worker writes one line each to the
  plugin's log: run `orca plugin logs rickyking.agent-tasks` (`local.agent-tasks` for a
  development copy). With it off, the worker writes nothing about navigation. When logging
  starts:

  ```
  nav listeners attached: sidebar (views list, details, statuses, menus; top frame; focus=no; host API 1.9; MacIntel): pointerdown, mousedown, pointerup, mouseup, auxclick, keydown, wheel, popstate, hashchange, pagehide, beforeunload, navigate
  ```

  Then one line per event: the thumb buttons (button 3 or more, or held: `buttons` 8 or 16),
  Cmd, Alt or Ctrl with `[`, `]`, Left or Right, the Browser Back and Forward keys, a sideways
  wheel (40 pixels or more, once per 500 ms) and the page's own navigation events, with the
  surface and view (`sidebar/list+details`, `board/board+menu`), what it landed on (`row`,
  `card`, `details`, `menu`, `header`, `field`, `page`), whether the frame had the keyboard focus,
  and what the page did (`back`, `forward`, `stopped` for the other events of a press that
  already stepped, another key action, or `none`):

  ```
  nav sidebar/list pointerdown button=3 buttons=8 pointer=mouse mods=none on=row focus=yes -> stopped
  nav sidebar/list pointerup button=3 buttons=0 pointer=mouse mods=none on=row focus=yes -> back
  nav board/board keydown key=[ code=BracketLeft mods=meta on=page focus=yes -> back
  ```

  No line when you press the button over the panel means the press never reached it. The page
  sends at most 20 lines at once and 2 a second after that, and the worker writes at most 60 a
  minute, then says how many it left out. The console switch also logs every mouse button and
  every key with Cmd, Ctrl or Alt to that console; `agentTasksDebugNav(false)` stops it.
- **Orca's own back**: Orca's **Worktree History Back** and **Forward** (Cmd+Alt+Left and
  Cmd+Alt+Right) step through the workspaces you visited; they are Orca's, not the page's, and
  Orca gives plugins no back or navigation event to follow.
- **Typing is never a shortcut**: while the focus is in a text field, a select or a checkbox, every
  key is the field's, except Esc and Cmd/Ctrl+Enter. A focused button takes Enter and Space.
- **Esc does not lose what you typed**: in a field of the details (title, notes, tags, waiting on)
  Esc saves it, as leaving it always does, and closes the details. In quick add, search or
  Statuses it only leaves the box and keeps the text. On a send form with an instruction typed in
  it, the first Esc says it has not been sent and the second discards it; with none, one Esc
  closes the form.
- **Back is the page's own**: the panel and the board keep the views you went through (up to 50)
  and go back through them; they never navigate the frame or add entries to Orca's history, and
  the button's own "go back" is stopped there, so it never takes the panel or the board away.
  Forward is dropped when you change the view yourself, as in a browser.
- They need no access: they are not Orca keybindings, only the page listening to its own keys and
  mouse buttons.

## Dragging

The sidebar and the board are the same page (`src/board/`), so they drag the same way:

- **To another status**: drag a task onto another section (a collapsed one by its header; it
  opens) or another column. It lands where the line shows (above the task under the pointer, or
  at the end), and its fields change as with the Status field: to a done status it is completed
  (`done_at`), to an on-hold one it goes on hold (`held_at`), and so on.
- **Within a status**: drag it up or down to put the section in your order. Tasks you never
  dragged come first, in the usual order (due day, priority, age); the ones you placed follow in
  your order. The order is kept on the tasks (`rank`) and shows in the sidebar and the board in
  Manual order; the CLI's `list` keeps its own order (due day, priority) unless `--sort manual`,
  and scripts using the CLI see no change.
- **In smart order** a view works its order out itself, so a drag within a status places nothing
  (the bar says to choose Manual order), and a drag to another status changes the status and puts
  the task at the end of that status's manual order. No insertion line shows. The other tasks'
  manual order is not touched.
- **Statuses**: in Statuses, drag a status by its grip (⋮⋮) to another place in the order.
- A press only becomes a drag after the pointer moves a few pixels, so a click still opens the
  task. Escape cancels a drag. Near the top or bottom of the list (or a column) it scrolls.
- **Without dragging**: the coloured dot on each task opens its triage menu, statuses first
  (arrow keys and Enter work in it; see [Quick triage](#quick-triage)); the details have a Status
  field.

Dragging uses pointer events, not the browser's drag and drop (`draggable`, `dragstart`,
`drop`): Orca shows the board and the sidebar in isolated frames, where that drag and drop does
not arrive reliably (in 0.4.0 a dragged card did not land), while pointer events are plain mouse
input there. The sidebar was an Orca components panel up to 0.4.0, which has no dragging at all;
since 0.4.1 it is this page as an HTML panel.

## Quick triage

The coloured dot on a task opens one menu for what triage sets: its status, its priority, its
start day and its due day. The dot is on each row in the sidebar and in the board's list, on each
card on the board (in the floating workspace and in the main area alike), and beside the status
in a task's open details. **T** opens the same menu for the task under the cursor (else the open
one).

| Row | Entries (key) |
| --- | --- |
| Status | Your statuses, the current one ticked. X beside your first done status, P beside your first on-hold one, C beside your first cancelled one (they toggle as on a task: reopened, or off hold) |
| Priority | Urgent (1), High (2), Medium (3), Low (4), None (0); the current one marked, and named in the row's heading |
| Start (S) | 1, 2 and 3 days after the run date (1, 2, 3), the Monday after it (M), one week after it (W); a date picker (P); Clear (0). The heading shows the start day it has, with its weekday |
| Due (D) | The same choices for the due day |

- **Exact dates.** Every one-click day is written with its weekday, `Tue 2026-12-01`, and its
  tooltip says what it is ("1 week on"). From a Sunday, M is the next day; from a Monday, M and W
  are both a week on: each key keeps its meaning.
- **It stays open.** A change keeps the menu open and redraws it from the task as saved, so
  priority, then start, then due takes one click each (four with the click that opens it). Esc, T
  or a click elsewhere closes it; on the board, when it does not fit above or below the dot, it
  opens beside the card.
- **Keys in the menu.** 1 2 3 4 0 set the priority. S or D marks the start or due row ("press a
  key"); then 1 2 3 M W set that day, P focuses its date picker (Esc closes the browser's calendar,
  then the menu), and 0 clears it. The arrow keys move between the entries and skip the date
  pickers, where an arrow steps the day; Tab reaches them too. Emptying a picker clears nothing:
  Clear or 0 does. Each day is one S or D: S 1 then D W sets both. Esc unmarks a marked
  row before it closes the menu. On a task with the menu closed, 1 2 3 4 0 set the priority
  directly, and S or D opens the menu with that row marked. None of these keys is taken by another of
  the panel's keys (see [Shortcuts](#shortcuts)), and they are the page's own: no Orca command, so
  nothing to approve.
- **The start never after the due.** A start day after the due day, or a due day before the start,
  is greyed out in the menu with the reason as its tooltip; by key, the bar says why and nothing
  is saved. The date pickers stop at the other day.
- **A day keeps its time.** A task due at 15:00 that moves to another day stays due at 15:00, as
  in the details' Due field; Clear clears the time too.
- **Same path as an edit.** Each change is the request the details pane sends (`tasks.update`):
  the file, the CLI (`orca-tasks list --sort smart|manual|due|start|priority`, `get`), both
  orders in the panel, the status bar and the due and start reminders see it at once. The CLI
  sets the same fields with `orca-tasks edit <id> --priority high --start mon --due +1w`.

## Start days

A task may have a planned start day (`start`, `YYYY-MM-DD`), with a time (`start_time`, `HH:MM`)
or without. It is when you mean to begin, not a deadline.

- **Never after the due day.** A start day after the due day, or the same day at a later time than
  the due time, is refused, with a message that names both: `add` and `edit` (`--start`, and
  `--due` on a task with a start), quick add, the details pane and `tasks.update`. The Start
  picker stops at the due day and the Due picker starts at the start day. A merge keeps the
  kept task's start day unless the merged due day comes before it; then the start is dropped. A
  file written by 0.6 or a script may still hold a start after the due: it is read as it is, and
  only a change to the start or the due is checked.
- **Views.** Each open task is in one of today, upcoming and inbox. Today: due on or before the
  run date (a start day does not change that). Upcoming: due after the run date, or no due day
  and a start day after the run date. Inbox (the panel's "No due day"): no due day, and no start
  day after the run date. So a task planned to start next week with no due day waits under
  Upcoming with its "starts" chip, not in the Inbox. `--no-due` still means only "no due day".
- **CLI.** `add --start <day>`, `edit --start <day|none>` (the words `--due` takes, with a time:
  `--start mon@9:30`), `--parse` reads `start:<day>`; `list --start-from <day>`, `--start-to
  <day>`, `--not-started` (start day after the run date) and `--started` (no start day, or one on
  or before the run date: the tasks that can be worked on). JSON has `start` and `start_time` on
  every task (null when none); text output says `start 2026-12-09 09:30`.
- **The chip** ("starts Wed", "starts Dec 21 09:30", "starts today") shows on open and on-hold
  tasks until the start day has passed; after that the task is simply one to work on.

![A task's details with its Start day and time, and the list in smart order with "starts" chips](screenshots/start-details-dark.png)

## Order

Each status in the panel and the board is in one of two orders, chosen in **⋯** at the top, or with O (**Manual**
or **Smart**), separately for the sidebar's list, the board's list and the board's columns
(kept with what the view shows, in `ui-state.json`):

- **Manual**: the order you dragged (see [Dragging](#dragging)).
- **Smart**: worked out on the run date, for open tasks:
  1. overdue, the oldest due first (a time already past on the run date counts);
  2. due on the run date, by time (a day without a time last), then priority;
  3. can be worked on (no start day, or one on or before the run date): by priority (urgent,
     high, medium, low, none), then due day (none last), then start day (none last), then the
     manual order, then the one added first;
  4. starts after the run date: by start day and time, then priority, then due day, then the
     manual order.

  On-hold tasks (their own statuses): the one waiting longest first (`held_at`), then priority.
  Closed: the most recently closed first. The README has a worked example.

`orca-tasks list --sort smart|manual|due|start|priority` gives the same orders across statuses:
open first, then on hold, then closed (`manual`: by status in your order of statuses, then as
dragged). `due` is the default and what `list` has always printed: due day and time (none
last), priority, age. `start`: start day and time (none last), then as `due`. `priority`:
priority, then as `due`. Sorting never changes the tasks: switching between Manual and Smart
leaves your manual order as it was.

## Reminders

While the plugin is enabled its worker checks every few seconds:

- **Due reminders**: open tasks that came due: at their time, or at **Reminder time** (Settings →
  Plugins → Handoff Board, default 9:00) on their day when they have none. Several at once make one
  notification. Another due day reminds again. Turn **Due reminders** off to stop them.
- **Start reminders** (since 0.7.0): "Ready to start: <title>" when an open task's start day
  comes: at its start time, or at the same **Reminder time** when it has none. Once per task and
  start day (a later start day reminds again; another time on the same day does not). None for
  done, cancelled or on-hold tasks, and none while due reminders are on when its due reminder
  comes at the same moment or before (a task due on its start day with no times): that one says
  it. A start set for the run date after its reminder time reminds at once, as a due day does.
  Several at once make one notification. On
  by default; switch them off in **Statuses** (in **⋯** at the top), under
  **Reminders**. The switch is the plugin setting `startReminders`, which Orca's Settings page
  does not list: a setting declared in the manifest would make Orca ask every user to approve
  the update again.
- **Kept** in `~/.orca-tasks/reminders.json` (`sent` for due reminders, `started` for start
  reminders), so a restart does not repeat them. Clearing a task's start forgets its entry.
- **Switched off**, a kind sends nothing, but what comes meanwhile is still recorded, so switching
  it on again sends nothing from before.
- **When Orca is closed** (or the computer sleeps) at a reminder's time, it is shown when the
  worker next runs, if that is at most 12 hours late; a reminder more than 12 hours late is
  recorded and never shown. Tasks that were already due when 0.3.0 first ran were not sent.

## Data format

`~/.orca-tasks/tasks.json` (or `$ORCA_TASKS_HOME/tasks.json`; that variable is for tests and
scripts, the panel always uses `~/.orca-tasks`):

```json
{
  "format": "orca-tasks",
  "version": 1,
  "schema": 3,
  "revision": 42,
  "updated_at": "2026-11-23T06:12:09.120Z",
  "statuses": [
    { "id": "todo", "name": "To Do", "color": "gray", "kind": "open", "closed": false },
    { "id": "in-progress", "name": "In Progress", "color": "blue", "kind": "open", "closed": false },
    { "id": "pending", "name": "Pending", "color": "amber", "kind": "hold", "closed": false },
    { "id": "done", "name": "Done", "color": "green", "kind": "done", "closed": true },
    { "id": "cancelled", "name": "Cancelled", "color": "red", "kind": "cancelled", "closed": true }
  ],
  "tasks": [
    {
      "id": "t-k3m9x2pa",
      "title": "Reply to Alice about the budget",
      "notes": "She asked in #finance",
      "created_at": "2026-11-23T01:02:03.000Z",
      "updated_at": "2026-11-23T06:12:09.120Z",
      "due": "2026-11-24",
      "due_time": "15:30",
      "priority": "high",
      "project": "ops",
      "tags": ["chat"],
      "source": "chat:msg_123",
      "done_at": null,
      "status": "hold",
      "waiting_on": "Bob's review",
      "held_at": "2026-11-23T05:00:00.000Z",
      "state": "pending",
      "state_name": "Pending",
      "closed_at": null,
      "handoffs": [
        {
          "bot": "Orca",
          "bot_id": "aab02357-…",
          "type": "handoff",
          "chat": "new",
          "chat_id": "3540ecf3-47c3-4876-b825-81bf5d6b3595",
          "message_id": "msg_…",
          "subject": "Reply to Alice about the budget",
          "sent_at": "2026-11-23T06:00:00.000Z",
          "by": "panel",
          "returned_at": null
        }
      ]
    }
  ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | `t-` and 8 lowercase letters or digits. Never changes or gets reused. |
| `title` | string | One line, not empty. |
| `notes` | string | Free text, `""` when none. |
| `created_at`, `updated_at` | string | ISO 8601 in UTC. |
| `due` | string or null | A local calendar day, `YYYY-MM-DD`; null means no due day (Inbox). |
| `priority` | string | `urgent`, `high`, `medium`, `low` or `none`. |
| `project` | string or null | Free name; an Orca project's exact name when it names one. |
| `tags` | string[] | Without `#`. |
| `source` | string or null | Free text: an issue URL, `chat:<id>`, `issue:<id>`... |
| `done_at` | string or null | ISO 8601 in UTC when completed (a done status); null otherwise, also for a cancelled task. |
| `status` | string | `open`, `hold` or `done`, from the kind of the task's status: open → `open`, hold → `hold`, done and cancelled → `done`. Always agrees with the next fields: `done` when `done_at` or `closed_at` is set, else `hold` when `held_at` is set, else `open`. |
| `waiting_on` | string or null | On hold: who or what it waits on. null otherwise. |
| `held_at` | string or null | On hold: ISO 8601 in UTC when it went on hold. null otherwise. |
| `due_time` | string or null | A local time on the due day, `HH:MM` (24-hour); null means due by the end of the day. Only set when `due` is. Since 0.3.0. |
| `handoffs` | object[] | Each time the task was sent to a bot, oldest first: `bot`, `bot_id`, `type` (`handoff`, `question` or `status`; since 0.4.0, `handoff` when missing), `chat` (`new`, `home`, or `existing` for an earlier chat; since 0.4.0), `chat_id` (the chat's Orca session id), `message_id`, `subject`, `sent_at`, `by` (`panel`, `board` or `cli`), `returned_at` (when it was taken back, else null). The latest handoff or question without `returned_at`, on a task not closed, is the bot it is with now. Since 0.3.0. |
| `state` | string | The id of its status, one of the file's `statuses`. Since 0.4.0. |
| `state_name` | string | That status's name, kept up to date when the status is renamed. Since 0.4.0. |
| `closed_at` | string or null | ISO 8601 in UTC when it was closed (done or cancelled); equal to `done_at` for a done task; null while open. Since 0.4.0. |
| `workspaces` | object[] | Only on tasks sent to their project: each time, oldest first: `project`, `project_id`, `workspace_id` (the id `workspace.list` gives it), `workspace_name`, `terminal_id` (the agent's terminal, when known), `agent` (`claude` or `codex`), `sent_at`, `by`. Since 0.5.0. A branch in place (1.1.0) adds `mode` (`branch`), `branch` and `base`; its `workspace_id` and `workspace_name` are the project's own checkout. |
| `sources` | string[] | Only on a task others were merged into: every source it holds, its own `source` first. Since 0.5.0. |
| `merged_into`, `merged_at` | string | Only on a task merged into another: the kept task's id, and when. Such a task is cancelled. Since 0.5.0. |
| `merged_from` | string[] | Only on a kept task: the ids merged into it. Since 0.5.0. |
| `start`, `start_time` | string | Only on tasks with a planned start day: `start` is a local calendar day, `YYYY-MM-DD`, never after `due`; `start_time` a local time on it, `HH:MM`, or null. A task without them has no start day. The CLI's JSON has both on every task, null when none. Since 0.7.0. |
| `rank` | number | Only on tasks dragged into place: their place within their status (1 first). Tasks without it come first in the sidebar and the board; the CLI does not use it. Dropped when the task changes status another way. Since 0.4.1. |

The file's `statuses` (since 0.4.0) lists the statuses in the order shown: `id` (lowercase
letters, digits and `-`; never changes), `name`, `color`, `kind` (`open`, `hold`, `done` or
`cancelled`) and `closed` (true for done and cancelled).

`status`, `waiting_on` and `held_at` arrived in 0.2.0 without a format change: a task written
before has none and reads as `open` (or `done`), and older versions keep the fields as they are.

**Schema 2 (0.3.0).** `due_time` and `handoffs` are on every task, and the file records
`"schema": 2` (a file without `schema` is schema 1). Reading an older file fills them in (null and
`[]`) in memory; the worker writes the migrated file once when it starts, and any write does too.
`version` stays 1: 0.2.0 still reads the file, and its writes keep `due_time` and `handoffs` as
unknown fields. `due` is still a plain day, so readers that only know `due` see the same day.

**Schema 3 (0.4.0).** The file has `statuses` and every task `state`, `state_name` and
`closed_at`. A file without them gets the default statuses, and each task: done (`done_at` set)
→ Done; on hold (`held_at` set) or waiting on someone (`waiting_on` set) → Pending; otherwise →
To Do. `status`, `done_at`, `held_at` and `waiting_on` are kept as they were. The worker writes the
migrated file once when it starts. `version` stays 1, so 0.3.0 still reads the file. When an older
version changes a task after that (completes, reopens, holds or unholds it), its fields win: the
task is put in the first status of the kind they describe when its `state` no longer agrees.

**0.5.0** adds no schema: `workspaces`, `sources`, `merged_into`, `merged_at` and `merged_from`
are only on the tasks they apply to, and the file's `last_merge` (what undoing the latest merge
puts back) only after a merge. Older versions keep them as unknown fields. Every field that scripts
using the CLI read keeps its meaning; a merged task reads as a closed (`done` status, no `done_at`) task.

**0.7.0** adds no schema either: `start` and `start_time` are only on the tasks that have a start
day, so a file without them is read and written as before, with no migration step. Versions up to
0.6.6 keep them as unknown fields (and can move the due day before the start, which 0.7.0 reads as it
is).

**0.9.0** adds no schema: the file's `last_triage` (what undoing the latest accepted AI triage,
since 1.0.0 Triage with AI, puts back) is there only after one is accepted, and older versions keep it as an unknown field.
**0.9.3** keeps that format: a task marked done from the review has an ordinary entry (its copy
from before). Its review row is `done` in `triage-suggestions.json`, which 0.9.2 shows as
"Changed since" (the task changed after the run), with nothing to accept.

**1.0.0** adds no schema to `tasks.json`: a merge from the review is kept in `last_triage` as any
other change of the run (each task as it was, so Undo last triage puts it back), and merged tasks
carry the fields merges have had since 0.5.0. An entry of a task changed twice in the run (merged,
then its own change accepted, or the other way) has `steps`, the task as it was before each later
change, so ⌘Z takes back one change at a time; 0.9.x keeps them as an unknown field. `triage-suggestions.json` gains `merges` (the run's
duplicate groups: `key`, `ids`, `keep`, `reason`, `confidence`, `based_on`), review rows keyed by
a group's `key` (`merge:<id>`), `review.picks` (a group as edited), `review.bases` (each task's
stamp after the review's own changes) and history steps whose item is
a `merge` (`keep`, `others`, `mode`, `due`, `priority`, `based_on`). A run kept by 0.9.x reads as a
run with no duplicates. 0.9.x reads a 1.0.0 run: it lists and applies its change rows and keeps
the rest of the file as it is; its ⌘Z and Redo leave a merge step as it is (the notice says it was
undone already, or could not be applied); its Undo last triage puts back the whole run, merges
included (`src/compat.test.ts` checks this with the last 0.9 tag's own code). Change lines
written in notes start `AI triage` (1.0.0 wrote `AI tidy-up`; such a line at the end of the notes
is replaced the same way).

**1.2.0** adds no schema to `tasks.json`: a move to In Progress is a `state` in a suggestion's
`changes`, as a move to Pending has been, so `last_triage`, undo and the review's history keep it
as any other change. A suggestion in `triage-suggestions.json` gains `progress_reason` (why work
looks under way; missing in runs kept before 1.2.0, read as none). Earlier versions read a 1.2.0
run and apply its In Progress rows as status changes.

**1.2.2** adds no schema to `tasks.json` either: a task moved with the review's **In Progress** is
kept in `last_triage` as any other change of the run. In `triage-suggestions.json` its row is
`started`, and its history step's item is `{ "id", "based_on", "progress": true }`. 1.2.0 reads
such a run: it counts a `started` row as no longer waiting (left out of the counts and of Accept
all shown), though it shows it without a mark; its ⌘Z puts the task back, and its Redo of that
step leaves it as it is.

`revision` goes up by one on every write, so a reader can tell cheaply whether anything changed.
Fields this version does not know, on the file or on a task, are kept when it writes.
`version` changes only for a change older readers cannot read; they then refuse the file
rather than damage it.

**Writing safely.** Use the CLI (or `TaskStore` in `src/core/store.ts`) rather than editing the
file. Every write takes `~/.orca-tasks/tasks.json.lock` (created exclusively), reads the file,
writes a temporary file beside it and renames it over `tasks.json`, then removes the lock. Readers
take no lock: the rename swaps the file in one step, so they see the old list or the new one. A
lock whose process has died, or that is older than 30 seconds, is cleared by the next writer. The
panel, the worker and any number of CLI processes can write at once without losing a change (the
tests run six processes writing together).

