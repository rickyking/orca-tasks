// The sidebar/board <-> worker contract, declared once: src/board/board.ts (the sidebar panel and
// the board tab) and src/worker.ts both read it.
import type { Bot, BotStatus } from './core/bots.ts'
import type { CreatedChoice, DueChoice, PriorityChoice } from './core/merge.ts'
import type { WorkspaceStatus } from './core/project-send.ts'
import type { OrcaProject, ProjectSummary } from './core/projects.ts'
import type { NavLogInput } from './core/nav-log.ts'
import type { BotSendInput, ProjectSendInput } from './core/send-input.ts'
import type { FloatingBoards } from './core/board-place.ts'
import type { MergeOutcome, ReviewAction, ReviewPatch, TriageResult, TriageReview } from './core/triage-view.ts'
import type { TriageItem } from './core/store.ts'
import type { StatusOp } from './core/statuses.ts'
import type { ProjectPrefs } from './core/send-prefs.ts'
import type { Handoff, ProjectAgent, ProjectMode, ProjectSend, SendType, StatusDef, Task, TaskPatch, View } from './core/types.ts'

/** A Triage with AI run still going in the worker. */
export interface TriageRunning {
  /** The status being triaged (its id). */
  state: string
  batch: number
  batches: number
  /** When it started (ISO 8601). */
  started: string
}

export interface TaskPaths {
  /** The folder everything lives in, `~/.orca-tasks`. */
  home: string
  /** The task list, `~/.orca-tasks/tasks.json`. */
  data: string
  /** The append-only inbox, `~/.orca-tasks/inbox.md`. */
  inbox: string
  /** The CLI the worker installed for agents, or null when it could not. */
  cli: string | null
}

/** What the send form chose last time, per project (the worker keeps it in
 *  `~/.orca-tasks/send-prefs.json`). The instruction line is not kept. */
export interface SendPrefs {
  bot: string
  type: SendType
  /** `last`: the chat the task was last sent to, when it has one. */
  chat: 'new' | 'home' | 'last'
  /** Whether the notes go with it. */
  notes: boolean
  /** The status to move the task to after sending (an id), or null. */
  state: string | null
  /** The person chose to leave the status as it is (state null). Null state without it: nothing
   *  remembered, so the form starts at In Progress. */
  keepState: boolean
  /** The chat was chosen in 0.6.0 or later, when the form starts at the Home Chat. A remembered
   *  new chat without it is from before and starts at the Home Chat once. */
  chatChosen: boolean
}

export type { ProjectPrefs }

/** Where a task sent to a project would be worked on there. */
export interface ProjectPlace {
  /** What was chosen last time for this project: a new worktree (also when nothing was), or a
   *  new branch in its own checkout. */
  mode: ProjectMode
  /** The base branches a branch in place can start from: those of main (or the repo's default
   *  branch) and dev that exist; main and dev when they could not be read (`basesRead` false: a
   *  project on another host). */
  bases: string[]
  /** The one to start at: the one chosen last time while it exists, else dev, else the default. */
  base: string
  basesRead: boolean
  /** The project's own checkout as Orca names its workspace, or null when Orca has none (then
   *  only a new worktree can be offered). */
  checkout: string | null
  /** Why a branch in its checkout cannot be offered (no checkout, no main or dev), or null. */
  unavailable: string | null
}

/** Whether a task can be sent to its project. */
export interface ProjectOffer {
  /** The Orca project it would start a workspace in, by name, or null. */
  project: string | null
  /** Why it cannot be sent (no project, not an Orca project, a folder project), else null. */
  error: string | null
  /** What to approve when Orca has not given Handoff Board the capabilities it needs, else null. */
  access: string | null
  agents: ProjectAgent[]
  last: ProjectPrefs | null
  /** How it can be worked on there, or null when it cannot be sent. Since 1.1.0. */
  place: ProjectPlace | null
}

/** The bots to offer for one task: its project's bot first, then Orca, then the rest. */
export interface BotOffer {
  bots: Bot[]
  /** The bot of the task's project, by name, or null. */
  project: string | null
  /** The main bot ("Orca"), by name, or null. */
  main: string | null
  /** The one Send picks unless the person chooses another. */
  default: string | null
  unreachable: string[]
  /** Why the bots could not be listed (Orca's CLI missing or failing), else null. */
  error: string | null
  /** The chat the task was last sent to, when Orca named it; "its earlier chat" sends there. */
  lastChat: string | null
  /** What was chosen the last time a task of this project (or of no project) was sent. */
  last: SendPrefs | null
}

declare module 'orca' {
  interface PluginRequests {
    /** Every task, with the revision of the file they were read from, and what the bots a task
     *  was sent to last said (by task id; only tasks with a bot and a known chat). */
    'tasks.list': { output: { tasks: Task[]; revision: number; today: string; bots: Record<string, BotStatus>; workspaces?: Record<string, WorkspaceStatus>; statuses: StatusDef[]; canUndoMerge?: boolean; canUndoTriage?: boolean } }
    /** Changes the statuses (add, rename, recolour, change kind, move, delete); tasks follow. */
    'tasks.statuses': { input: StatusOp; output: { statuses: StatusDef[] } }
    /** Adds a task from one line of text, markers and all (`!high @project #tag due:fri@15:30`,
     *  and `@today`/`@fri` for the due day). `view` gives a due day when the line names none:
     *  today for Today, tomorrow for Upcoming. `project` is used when the line names none. */
    'tasks.add': { input: { text: string; view?: View; project?: string | null; hold?: boolean; state?: string }; output: { task: Task } }
    /** `undo`: what the change is called, for ⌘Z on the list (a change from the status menu or quick
     *  triage); the worker keeps it with the task as it was before. */
    'tasks.update': { input: { id: string; patch: TaskPatch; undo?: string }; output: { task: Task } }
    /** ⌘Z (`undo`) on the list: takes back the last change kept with `undo`; ⇧⌘Z (`redo`) takes
     *  again what ⌘Z took back. `label` is null when there is none, `reason` says why its task was
     *  left as it is (it changed since). */
    'tasks.stepList': { input: { way: 'undo' | 'redo'; expect?: string }; output: { label: string | null; reason: string | null } }
    /** Dragging: moves a task to status `state` (null: the one it is in) and sets that section's
     *  order to `order` (task ids, first to last). */
    'tasks.move': { input: { id: string; state: string | null; order: string[] }; output: { task: Task } }
    /** Whether start reminders are on (a plugin setting not listed in Orca's Settings, so the
     *  Statuses screen switches it); with `start` given, turns them on or off first. */
    'tasks.reminders': { input: { start?: boolean }; output: { start: boolean } }
    /** What the sidebar or the board was showing (open sections, filters, view), kept by the worker
     *  in `~/.orca-tasks/ui-state.json` because an isolated frame may not keep its own storage. */
    'tasks.uiState': { input: { surface: 'sidebar' | 'board'; set?: Record<string, unknown> }; output: { state: Record<string, unknown> | null } }
    'tasks.setDone': { input: { id: string; done: boolean; undo?: string }; output: { task: Task } }
    'tasks.delete': { input: { id: string }; output: { task: Task } }
    /** The person's Orca projects (from Orca's `project.list`), and every project with counts. */
    'tasks.projects': { output: { orca: OrcaProject[]; summary: ProjectSummary[] } }
    /** Shows an Orca project's workspace in Orca: its own checkout or folder, else its first one. */
    'tasks.openProject': { input: { name: string }; output: { opened: boolean; workspace: string } }
    /** Where the list, the inbox and the CLI are, for the panel's "For agents" section. */
    'tasks.paths': { output: TaskPaths }
    /** Orca's bots (`orca bot list`), with the ones to offer for this task. */
    'tasks.bots': { input: { id?: string }; output: BotOffer }
    /** Sends the task to a bot (`orca orchestration send --to bot:<name> --type <type>`), records
     *  it on the task, moves the task to `state` when given, and remembers the choices for the
     *  task's project. Only ever called when the person presses Send. The input is plain JSON
     *  (core/send-input.ts builds it): Orca refuses a field set to `undefined`. */
    'tasks.send': {
      input: Pick<BotSendInput, 'id' | 'bot'> & Partial<BotSendInput>
      output: { task: Task; handoff: Handoff }
    }
    /** Whether the task can be sent to its project (or to `project`, another of the person's Orca
     *  projects), and the choices made last time for that project. */
    'tasks.projectOffer': { input: { id: string; project?: string }; output: ProjectOffer }
    /** For the send menu: where a task would be worked on in each of the person's Orca Git
     *  projects, by name. Reads each local project's branches (`git for-each-ref`). */
    'tasks.projectPlaces': { input: { id: string }; output: { places: Record<string, ProjectPlace> } }
    /** Sends the task to its project (or to `project`, from the send menu): `agent`, whose first
     *  prompt is the task, in a new Orca workspace (`workspace.create`), or with `mode: 'branch'`
     *  in the project's own checkout (`agent.launch`), told to start a new branch off `base`;
     *  records it on the task and moves it to `state` when given. Only ever called when the person
     *  presses Send to project. */
    'tasks.sendToProject': { input: Pick<ProjectSendInput, 'id'> & Partial<ProjectSendInput>; output: { task: Task; workspace: ProjectSend } }
    /** Reads the agent status of the workspace the task was sent to, now. */
    'tasks.workspaceStatus': { input: { id: string }; output: { status: WorkspaceStatus | null } }
    /** Shows the workspace the task was sent to in Orca. */
    'tasks.openWorkspace': { input: { id: string }; output: { opened: boolean; workspace: string } }
    /** Merges the tasks `ids` into `keep` (core/merge.ts); with `dryRun`, only says what it would do. */
    'tasks.merge': {
      input: { keep: string; ids: string[]; due?: DueChoice; priority?: PriorityChoice; created?: CreatedChoice; dryRun?: boolean }
      output: { keeper: Task; merged: Task[] }
    }
    /** Undoes the latest merge, when nothing it touched changed since. */
    'tasks.undoMerge': { output: { keeper: Task; restored: Task[] } }
    /** Triage with AI: asks Claude Code about the tasks of status `state` (default the first open
     *  one, To Do) and about duplicates among the open tasks (core/ai-triage.ts): checked
     *  suggestions and duplicate groups, each with a reason and a confidence. Changes nothing; only
     *  ever called when the person presses Triage with AI. */
    'tasks.suggestTriage': { input: { state?: string | null }; output: TriageResult }
    /** What the panel needs to show Triage with AI again when it comes back: the run still going
     *  (its status, batch, and when it started), and the last run kept, with the person's
     *  decisions on it. */
    'tasks.triageState': { output: { running: TriageRunning | null; last: TriageResult | null } }
    /** A panel that came back while a run went: that run's answer, or the run kept if it ended
     *  meanwhile. Never starts a run. */
    'tasks.awaitTriage': { output: TriageResult }
    /** Changes the person's decisions on the last run (rows accepted, skipped, edited; the review
     *  shown or closed), when `run` is still the last one; answers the review as kept. */
    'tasks.triageReview': { input: { run: string; patch: ReviewPatch }; output: { review: TriageReview | null } }
    /** Stops the Triage with AI run that is going. */
    'tasks.cancelTriage': { output: { cancelled: boolean } }
    /** Applies the suggestions the person accepted (as they edited them), marks done the tasks the
     *  person pressed Done on (`done`), deletes those they pressed Delete on (`delete`), and merges
     *  the duplicate groups they pressed Merge, Done or Delete on (`merge`), in one write. */
    'tasks.applyTriage': {
      /** `label`: the action as the review's history names it, for ⌘Z (none from the CLI). */
      input: { run: string; runDate: string; items: TriageItem[]; label?: string }
      output: { applied: Task[]; done: Task[]; started: Task[]; deleted: Task[]; merges: (MergeOutcome & { keeper: Task })[]; skipped: { id: string; reason: string }[] }
    }
    /** ⌘Z in the review: takes back the last action of the run's history (its tasks put back as
     *  they were, its rows as they were); answers it, the tasks kept (changed since), and the
     *  review as kept. */
    'tasks.undoTriageStep': { input: { run: string }; output: { action: ReviewAction; restored: Task[]; kept: { id: string; reason: string }[]; review: TriageReview | null } }
    /** ⇧⌘Z in the review: takes the action ⌘Z took back again. */
    'tasks.redoTriageStep': { input: { run: string; runDate: string }; output: { action: ReviewAction; skipped: { id: string; reason: string }[]; review: TriageReview | null } }
    /** Undoes the latest accepted Triage with AI, except tasks changed since. */
    'tasks.undoTriage': { output: { run: string; restored: Task[]; kept: { id: string; reason: string }[] } }
    /** Reads the chat the task was sent to, now. */
    'tasks.botStatus': { input: { id: string }; output: { status: BotStatus | null } }
    /** Takes the task back from its bot. */
    'tasks.takeBack': { input: { id: string }; output: { task: Task } }
    /** Opens the board (the center tab) in Orca's focused workspace. */
    'tasks.openBoard': { output: { opened: boolean; reason?: string } }
    /** Shows Orca's floating workspace (full window; Orca has no other way for a plugin to show
     *  it), where the board lives once its tab is added there; `message` says what happened and,
     *  with no board there yet, the one step to add it. */
    'tasks.openBoardFloating': { output: { opened: boolean; message: string; floating: FloatingBoards } }
    /** The board files in the floating workspace's default folder, by name; null when unknown. */
    'tasks.boardPlaces': { output: { floating: FloatingBoards } }
    /** Writes what the page saw of events that could be a mouse's back or forward gesture to the
     *  plugin's log (core/nav-log.ts); nothing about tasks. */
    'tasks.navLog': { input: NavLogInput; output: { logged: boolean } }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel when the file changed, from the panel, an agent or the inbox,
     *  or when the day turned over, or when a bot's chat changed. */
    'tasks.changed': { revision: number; today: string }
    /** Posted when a Triage with AI run starts or ends, or the kept run's review changes, so every
     *  open surface shows the same (it asks tasks.triageState). */
    'tasks.triageChanged': Record<string, never>
  }
}
