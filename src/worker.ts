// The plugin's worker. Orca runs it in Node for as long as the plugin is enabled (it has a status
// bar item). It is the panel's only way to the task file, and it:
// - answers the panel's requests by reading and writing ~/.orca-tasks/tasks.json through the
//   same locked store the CLI uses;
// - watches that file, so a change an agent makes shows in open panels within a second or two;
// - takes in lines appended to ~/.orca-tasks/inbox.md (and, when the setting is on, Simple
//   Todo's ~/.simple-todo/inbox.md);
// - keeps the status bar count (open · high · overdue);
// - sends due and start reminders as Orca notifications;
// - sends a task to an Orca bot when the person presses Send, and keeps up with that bot's chat;
// - sends a task to its project (a new Orca workspace with a coding agent) when the person presses
//   Send to project, and keeps up with that workspace's agent status;
// - merges duplicate tasks when the person confirms a merge, and undoes the latest one;
// - asks Claude Code to triage (a status's tasks, and duplicates among the open ones) when the
//   person presses Triage with AI, applies the suggestions and merges the person accepts, and
//   undoes them;
// - installs the `orca-tasks` CLI for agents at ~/.orca-tasks/bin/orca-tasks.
import type { OrcaWorkerApi } from 'orca/worker'
import { watch, type FSWatcher } from 'node:fs'
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseLine } from './core/line.ts'
import { addDays, localDay, localTime } from './core/dates.ts'
import { BOARD_EXTENSION, BOARD_TAB_NAME, PLUGIN_NAME, boardFiles, defaultFloatingFolder, floatingMessage, type FloatingBoards } from './core/board-place.ts'
import { dueNotice, readReminderState, reminderRound, startNotice, type ReminderState } from './core/reminders.ts'
import { defaultHome, TaskStore } from './core/store.ts'
import { activeHandoff, filterTasks, isClosed, isOverdue, lastChat, lastWorkspace, startProblem, viewCounts } from './core/tasks.ts'
import { PROJECT_AGENTS, SEND_TYPES, type Handoff, type NewTask, type ProjectSend, type Task, type TaskFile } from './core/types.ts'
import { botSendArgs, checkBotSend, checkProjectSend, initialChat, rememberedChat, SendFieldError } from './core/send-input.ts'
import { busyCheckout, projectPrompt, projectTarget, workspaceName, workspaceStatus, type WorkspaceStatus } from './core/project-send.ts'
import type { MergeChoices } from './core/merge.ts'
import { agentFromEnv, SuggestError } from './core/suggest.ts'
import { nextStep, recorded, stepped, type ListHistory } from './core/list-history.ts'
import { appliedPatch, changeReview, emptyReview, markApplied, markRestored, readTriage, redoPatch, reviewOf, undoPatch, saveTriage, suggestTriage, TRIAGE_FILE, triageStatus, type TriageResult } from './core/ai-triage.ts'
import { normalizeStatuses } from './core/statuses.ts'
import { botChatStatus, botChoices, defaultBot, defaultRunOrca, parseAnswer, findHandoffChat, listBotChats, listBots, type BotChat, type BotStatus, type RunOrca } from './core/bots.ts'
import { fromHostApi, matchOrcaProject, summarizeProjects, type OrcaProject } from './core/projects.ts'
import { writeProjectsCache } from './core/orca-projects.ts'
import { ownPluginKey } from './core/plugin-key.ts'
import { checkNavLog, NAV_LOG_PER_MINUTE, NAV_LOG_SETTING, navLine, navStartLine } from './core/nav-log.ts'
import type { BotOffer, ProjectOffer, ProjectPlace, SendPrefs, TaskPaths, TriageRunning } from './protocol.ts'
import { prefsKey, readPrefsFile, readProjectPrefs, writePrefsFile, writeProjectPrefs, type ProjectPrefs } from './core/send-prefs.ts'
import { branchUnavailable, chooseBase, defaultRunGit, planInPlace, readBases, type RunGit } from './core/branches.ts'

export const VERSION = '1.2.4'
const TICK_MS = 2_000
const STATUS_ITEM = 'today'
/** The panel the status bar item shows (`contributes.panels`). */
const PANEL_ID = 'tasks'
/** The status bar tooltip's last line, as in the manifest: what a click on the item does. */
export const STATUS_HINT = `Click to show ${PLUGIN_NAME} in the sidebar`
const SIMPLE_TODO_SETTING = 'takeSimpleTodoInbox'
/** How often Orca's project list is asked for again (it also is when the panel asks). */
const PROJECTS_MS = 60_000
/** How often the chats of tasks with a bot are read again. */
const BOTS_MS = 60_000
/** At most this many chats are read per round. */
const BOTS_PER_ROUND = 12
const REMINDERS_SETTING = 'dueReminders'
const REMINDER_TIME_SETTING = 'reminderTime'
/** Start reminders, on unless set to false. Not in the manifest's settings (a setting there makes
 *  Orca ask to approve the update again): the panel switches it, in Statuses. */
const START_REMINDERS_SETTING = 'startReminders'
/** Where the worker keeps which reminders it sent, so a restart does not send them again. */
const REMINDERS_FILE = 'reminders.json'
/** Where the worker keeps what the sidebar and the board were showing. */
const UI_STATE_FILE = 'ui-state.json'
/** How long Send waits for `orca-tasks send` in its terminal, and how often it looks. */
const SEND_TIMEOUT_MS = 60_000
const SEND_POLL_MS = 400
/** The board file the Board button looks for at the top of a workspace; its content is unused. */
export const BOARD_FILE = `${BOARD_TAB_NAME}${BOARD_EXTENSION}`
/** The board file the README suggested while the plugin was called Agent Tasks (up to 1.2.2). */
export const OLD_BOARD_FILE = `Agent Tasks${BOARD_EXTENSION}`

/** Where a static import or re-export names a module of this plugin, comments taken out first:
 *  the `from './x.ts'` of `import … from` and `export … from`, or a bare `import './x.ts'`.
 *  Dynamic imports are not found; the CLI has none (cli-install.test.ts checks). */
const RELATIVE_IMPORT = /(?:\bfrom|^\s*import)\s*['"](\.{1,2}\/[^'"]+)['"]/gm
/** Block comments, and line comments that do not start inside a URL such as `https://`. */
const COMMENTS = /\/\*[\s\S]*?\*\/|(?<![:'"`\\])\/\/.*$/gm

/** The CLI's own files and their text, by path relative to `sourceDir`: cli-bin.ts and every
 *  module it imports, so a module the CLI starts to import is never left behind. */
export async function cliFiles(sourceDir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const visit = async (file: string): Promise<void> => {
    if (files.has(file)) return
    const text = await readFile(join(sourceDir, file), 'utf8')
    if (files.has(file)) return
    files.set(file, text)
    const specs = [...text.replace(COMMENTS, '').matchAll(RELATIVE_IMPORT)].map(([, spec]) => join(dirname(file), spec))
    const outside = specs.find((path) => path.startsWith('..'))
    if (outside) throw new Error(`${file} imports ${outside}, outside the plugin's src folder`)
    await Promise.all(specs.map(visit))
  }
  await visit('cli-bin.ts')
  return files
}

/** The capabilities sending a task to its project needs, as the manifest names them. */
export const PROJECT_SEND_CAPABILITIES = ['workspace:create', 'agent:launch'] as const

export interface WorkerOptions {
  /** Where tasks.json lives; default ~/.orca-tasks. */
  home?: string
  now?: () => Date
  /** Poll and watch the file (off in tests, which call the handlers directly). */
  timers?: boolean
  /** Copy the CLI into `<home>/bin` when the worker starts. */
  installCli?: boolean
  /** Simple Todo's inbox; default ~/.simple-todo/inbox.md. */
  simpleTodoInbox?: string
  /** The floating workspace's folder; default Orca's default one (board-place.ts). */
  floatingFolder?: string | null
  /** Runs Orca's CLI (`orca bot list`, `orca orchestration send`...); default the real one. */
  runOrca?: RunOrca
  /** Runs `git` in a project's folder, for a branch in place; default the real one. */
  runGit?: RunGit
  /** The agent Triage with AI runs (tests: a stand-in); default Claude Code. */
  suggestAgent?: { command?: string; timeoutMs?: number; env?: Record<string, string | undefined> }
  /** This plugin's key for `orca plugin open`; default the one Orca runs the worker under. */
  pluginKey?: string
}

/** This file, where Orca runs the worker from; the CLI is copied from beside it. */
const WORKER_FILE = fileURLToPath(import.meta.url)

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

/** Copies the CLI next to the data and writes `<home>/bin/orca-tasks`; answers its path. */
export async function installCli(home: string, sourceDir: string): Promise<string> {
  const libDir = join(home, 'cli', VERSION)
  // Copied beside the data so the installed command keeps working when the plugin's folder moves
  // on an update.
  for (const [file, text] of await cliFiles(sourceDir)) {
    const target = join(libDir, file)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, text, 'utf8')
  }
  await writeFile(join(libDir, 'package.json'), `${JSON.stringify({ type: 'module', private: true, version: VERSION }, null, 2)}\n`, 'utf8')
  const binDir = join(home, 'bin')
  await mkdir(binDir, { recursive: true })
  const bin = join(binDir, 'orca-tasks')
  const script = [
    '#!/bin/sh',
    `# Installed by the ${PLUGIN_NAME} plugin ${VERSION}; rewritten each time the plugin starts.`,
    '# Needs Node 22.18 or newer on PATH. Run `orca-tasks help` for usage.',
    `exec node --disable-warning=ExperimentalWarning ${shellQuote(join(libDir, 'cli-bin.ts'))} "$@"`,
    ''
  ].join('\n')
  await writeFile(bin, script, { encoding: 'utf8', mode: 0o755 })
  await chmod(bin, 0o755)
  return bin
}

function summary(tasks: readonly Task[], today: string, time: string): string {
  const open = filterTasks(tasks, { statuses: ['open'], dueTo: today }, today, time)
  const held = filterTasks(tasks, { statuses: ['hold'] }, today).length
  const onHold = held ? `\n${held} on hold.` : ''
  if (open.length === 0) return `Nothing due today.${onHold}`
  const lines = open.map((task) => `${isOverdue(task, today, time) ? `overdue ${task.due}${task.due_time ? ` ${task.due_time}` : ''}: ` : task.due_time ? `${task.due_time} ` : ''}${task.title}${task.priority !== 'none' ? ` !${task.priority}` : ''}`)
  return `${open.length} due today:\n${lines.join('\n')}${onHold}`
}

/** The status bar text: `5 open · 2 high · 1 overdue`, leaving out what is zero. */
export function statusText(counts: { open: number; high: number; overdue: number }): string {
  const parts = [`${counts.open} open`]
  if (counts.high) parts.push(`${counts.high} high`)
  if (counts.overdue) parts.push(`${counts.overdue} overdue`)
  return parts.join(' · ')
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The send choices kept for each project, or none when the file is missing or unreadable. */
async function readSendPrefs(home: string): Promise<Record<string, SendPrefs>> {
  const { projects } = await readPrefsFile(home)
  const out: Record<string, SendPrefs> = {}
  for (const [key, value] of Object.entries(projects && typeof projects === 'object' ? projects : {})) {
    const p = value as Partial<SendPrefs> | null
    if (!p || typeof p.bot !== 'string') continue
    out[key] = {
      bot: p.bot,
      type: (SEND_TYPES as readonly unknown[]).includes(p.type) ? (p.type as SendPrefs['type']) : 'handoff',
      chat: rememberedChat(p),
      notes: p.notes !== false,
      state: typeof p.state === 'string' && p.state !== '' ? p.state : null,
      keepState: p.keepState === true,
      chatChosen: p.chatChosen === true
    }
  }
  return out
}

async function writeSendPrefs(home: string, key: string, prefs: SendPrefs): Promise<void> {
  const all = await readSendPrefs(home)
  all[key] = prefs
  await writePrefsFile(home, { ...(await readPrefsFile(home)), projects: all })
}

/** An error from running Claude Code, with the code the panel reads: `unavailable` when it is
 *  not installed, `timeout` when it did not answer in time, `cancelled` when it was stopped, else
 *  `action_failed`. */
function agentError(error: unknown): unknown {
  if (!(error instanceof SuggestError)) return error
  return Object.assign(new Error(error.message), { code: error.code === 'timeout' ? 'timeout' : error.code === 'agent_missing' ? 'unavailable' : error.code === 'cancelled' ? 'cancelled' : 'action_failed' })
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: 'invalid_params' })
}

/** The error code a host call rejected with, or ''. */
function codeOf(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : ''
}

export function createWorker(options: WorkerOptions = {}) {
  let stop: (() => void) | undefined
  let runTick: (() => Promise<void>) | undefined

  async function activate(orca: OrcaWorkerApi): Promise<void> {
    const home = options.home ?? defaultHome()
    const now = options.now ?? (() => new Date())
    let orcaProjects: OrcaProject[] = []
    let projectsAt = 0
    const store = new TaskStore({ home, now, orcaProjects: () => orcaProjects })

    /** Asks Orca for the person's projects, and keeps them where the CLI reads them. */
    async function refreshProjects(force = false): Promise<void> {
      if (!force && Date.now() - projectsAt < PROJECTS_MS) return
      if (!orca.host.has('project.list')) return
      projectsAt = Date.now()
      const answer = await orca.host.call('project.list', {})
      orcaProjects = fromHostApi(answer.projects)
      await writeProjectsCache(home, { updated_at: now().toISOString(), from: 'host-api', projects: orcaProjects })
    }
    const simpleTodoInbox = options.simpleTodoInbox ?? join(homedir(), '.simple-todo', 'inbox.md')
    const floatingFolder = options.floatingFolder !== undefined ? options.floatingFolder : defaultFloatingFolder(platform(), homedir(), process.env)
    const runOrca = options.runOrca ?? defaultRunOrca(process.env)
    const runGit = options.runGit ?? defaultRunGit()
    const pluginKey = options.pluginKey ?? ownPluginKey(WORKER_FILE)
    let cliPath: string | null = null
    let lastKey = ''
    /** What each task's bot last said, by task id. */
    const botStatuses = new Map<string, BotStatus>()
    /** What the agent in each task's project workspace is doing, by task id. */
    const workspaceStatuses = new Map<string, WorkspaceStatus>()
    let botsAt = 0
    let botsKey = ''

    /** Reads the chats of tasks that are with a bot; answers whether anything changed. */
    async function refreshBots(force = false, only?: string): Promise<boolean> {
      if (!force && Date.now() - botsAt < BOTS_MS) return false
      botsAt = Date.now()
      let tasks = (await store.read()).tasks.filter((t) => (only ? t.id === only : true))
      // A handoff whose chat Orca had not made yet when it was sent: look for it again.
      const chatsByBot = new Map<string, BotChat[]>()
      for (const task of tasks) {
        const handoff = activeHandoff(task)
        if (!handoff || handoff.chat_id) continue
        if (!chatsByBot.has(handoff.bot)) chatsByBot.set(handoff.bot, await listBotChats(runOrca, handoff.bot).catch(() => []))
        const chat = findHandoffChat(chatsByBot.get(handoff.bot) ?? [], handoff)
        if (chat) await store.setHandoffChat(task.id, chat)
      }
      if (chatsByBot.size > 0) tasks = (await store.read()).tasks.filter((t) => (only ? t.id === only : true))
      const withBot = tasks.filter((t) => activeHandoff(t)?.chat_id).slice(0, BOTS_PER_ROUND)
      for (const task of withBot) {
        const chat = activeHandoff(task)?.chat_id
        if (chat) botStatuses.set(task.id, await botChatStatus(runOrca, chat))
      }
      if (!only) for (const id of [...botStatuses.keys()]) if (!withBot.some((t) => t.id === id)) botStatuses.delete(id)
      await refreshWorkspaces(tasks, only).catch((error: unknown) => orca.log(`workspace status: ${errorText(error)}`))
      const key = statusKey()
      if (key === botsKey) return false
      botsKey = key
      return true
    }

    /** What the bots and the workspaces last said, to tell whether it changed. */
    function statusKey(): string {
      return JSON.stringify([[...botStatuses.entries()], [...workspaceStatuses.entries()]])
    }

    /** Reads the agent status of the workspaces open tasks were sent to (one `workspace.list`). */
    async function refreshWorkspaces(tasks: readonly Task[], only?: string): Promise<void> {
      const sent = tasks.filter((t) => !isClosed(t) && lastWorkspace(t))
      if (!only) for (const id of [...workspaceStatuses.keys()]) if (!sent.some((t) => t.id === id)) workspaceStatuses.delete(id)
      if (sent.length === 0 || !orca.host.has('workspace.list')) return
      let listed: Awaited<ReturnType<typeof listWorkspaces>>
      try {
        listed = await listWorkspaces()
      } catch (error) {
        for (const task of sent) workspaceStatuses.set(task.id, { state: 'unknown', unread: false, lastActivityAt: null, error: errorText(error) })
        return
      }
      for (const task of sent) workspaceStatuses.set(task.id, workspaceStatus(listed.workspaces, (lastWorkspace(task) as ProjectSend).workspace_id, listed.truncated))
    }

    function listWorkspaces() {
      return orca.host.call('workspace.list', { includeStatus: true })
    }

    /** Due reminders and start reminders on or off (both on unless set to false), and the
     *  reminder time. */
    async function reminderSettings(): Promise<{ due: boolean; start: boolean; morning: string }> {
      const [due, start, morning] = await Promise.all(
        [REMINDERS_SETTING, START_REMINDERS_SETTING, REMINDER_TIME_SETTING].map((key) => orca.settings.get(key).catch(() => undefined))
      )
      return { due: due !== false, start: start !== false, morning: typeof morning === 'string' ? morning : '09:00' }
    }

    /** Sends a notification for the open tasks that came due, and those whose start day came,
     *  since the last look (core/reminders.ts). */
    async function remind(tasks: readonly Task[]): Promise<void> {
      if (!orca.host.has('notifications.show')) return
      const { due: dueOn, start: startOn, morning } = await reminderSettings()
      const path = join(home, REMINDERS_FILE)
      let before: ReminderState | null = null
      try {
        before = readReminderState(JSON.parse(await readFile(path, 'utf8')))
      } catch {
        before = null
      }
      const at = now()
      const round = reminderRound(tasks, before, at, { morning, due: dueOn, start: startOn })
      if (round.changed) await writeFile(path, `${JSON.stringify(round.state, null, 2)}\n`, 'utf8')
      for (const notice of [dueNotice(round.due, at), startNotice(round.start, at)]) {
        if (notice) await orca.host.call('notifications.show', notice).catch(() => undefined)
      }
    }

    /** Tells open panels and the status bar when the file or the day changed; answers the file it
     *  read, for the rest of the tick. */
    async function refresh(force = false): Promise<TaskFile> {
      const file = await store.read()
      const at = now()
      const today = localDay(at)
      const time = localTime(at)
      const counts = viewCounts(file.tasks, today, time)
      const key = `${file.revision}|${file.updated_at}|${today}|${counts.overdue}|${botsKey}`
      if (!force && key === lastKey) return file
      lastKey = key
      orca.panels.post('tasks.changed', { revision: file.revision, today })
      const todayCount = counts.dueToday + counts.overdue
      const tooltip = [
        `${PLUGIN_NAME}: ${counts.open} open, ${counts.high} high priority, ${counts.overdue} overdue`,
        `${todayCount} due today or overdue${counts.startToday ? `, ${counts.startToday} to start today` : ''}${counts.hold ? `, ${counts.hold} on hold` : ''}${counts.withBot ? `, ${counts.withBot} with a bot` : ''}`,
        STATUS_HINT
      ].join('\n')
      await orca.host
        .call('statusBar.update', {
          id: STATUS_ITEM,
          text: statusText(counts),
          tone: counts.overdue > 0 ? 'warning' : 'neutral',
          tooltip
        })
        .catch(() => undefined)
      return file
    }

    async function takeInboxes(): Promise<void> {
      const added = await store.takeInbox()
      if (added.length) orca.log(`took ${added.length} task(s) from ${store.inboxPath}`)
      const fromSimpleTodo = await orca.settings.get(SIMPLE_TODO_SETTING).catch(() => false)
      if (fromSimpleTodo === true) {
        const more = await store.takeInbox(simpleTodoInbox)
        if (more.length) orca.log(`took ${more.length} task(s) from ${simpleTodoInbox}`)
      }
    }

    // Each tick and file event runs one at a time, so two never read and write over each other
    // (the store's lock makes that safe anyway; this keeps the log quiet).
    let running: Promise<void> = Promise.resolve()
    function guarded(label: string, work: () => Promise<void>): () => Promise<void> {
      return () => {
        running = running.then(work).catch((error: unknown) => orca.log(`${label}: ${error instanceof Error ? error.message : String(error)}`))
        return running
      }
    }
    const tick = guarded('tick', async () => {
      await refreshProjects().catch((error: unknown) => orca.log(`project list: ${errorText(error)}`))
      await takeInboxes()
      const botsChanged = await refreshBots().catch((error: unknown) => {
        orca.log(`bot chats: ${errorText(error)}`)
        return false
      })
      const file = await refresh(botsChanged)
      await remind(file.tasks).catch((error: unknown) => orca.log(`reminders: ${errorText(error)}`))
    })
    const onFileEvent = guarded('watch', async () => void (await refresh()))
    runTick = tick

    orca.panels.handle('tasks.list', async () => {
      const file = await store.read()
      return { tasks: file.tasks, revision: file.revision, today: localDay(now()), bots: Object.fromEntries(botStatuses), workspaces: Object.fromEntries(workspaceStatuses), statuses: file.statuses ?? (await store.statuses()), canUndoMerge: Boolean(file.last_merge), canUndoTriage: Boolean(file.last_triage?.entries?.length) }
    })

    orca.panels.handle('tasks.statuses', async (op) => {
      const statuses = await store.editStatuses(op)
      await refresh(true)
      return { statuses }
    })

    orca.panels.handle('tasks.add', async ({ text, view, project, hold, state }) => {
      const today = localDay(now())
      const parsed = parseLine(text, today, { dueWords: true })
      if (!parsed) throw Object.assign(new Error('The task has no title.'), { code: 'invalid_params' })
      const { done, ...fields } = parsed
      const input: NewTask = { ...fields }
      if (input.project === undefined && project) input.project = project
      if (hold) input.waiting_on = ''
      if (state) input.state = state
      // The view's due day, unless the line gives one, or a start day after it.
      const viewDue = view === 'today' ? today : view === 'upcoming' ? addDays(today, 1) : undefined
      if (input.due === undefined && viewDue && !startProblem({ ...input, due: viewDue })) input.due = viewDue
      if (done || view === 'done') input.done_at = now().toISOString()
      const { task } = await store.add(input)
      await refresh()
      return { task }
    })

    // ⌘Z on the list: a change from a task's status menu or quick triage comes with `undo` (what it
    // is called), and is kept with the task as it was before and after (list-history.ts), one step
    // at a time, in list-history.json for every surface. The worker holds it (read from the file
    // once) and writes it behind each change; steps are taken in turn.
    let listChain: Promise<unknown> = Promise.resolve()
    let listHistory: ListHistory | null = null
    const onListHistory = <T>(work: (history: ListHistory) => Promise<{ history: ListHistory; answer: T }>): Promise<T> => {
      const next = listChain.then(async () => {
        const { history, answer } = await work((listHistory ??= await store.readListHistory()))
        if (history !== listHistory) {
          // The worker's copy is the history; a file that cannot be written does not undo a step.
          listHistory = history
          await store.saveListHistory(history).catch((error: unknown) => orca.log(`list history: not saved: ${errorText(error)}`))
        }
        return answer
      })
      listChain = next.catch(() => undefined)
      return next
    }
    /**
     * Makes a change named `undo` (none: not a step) through `change`, which tells the task before
     * and after once it is saved. Its place in the history is taken before the change starts, so a
     * ⌘Z sent right after it waits for it; a change that fails keeps nothing. The answer does not
     * wait for the history's file.
     */
    const withStep = async (label: unknown, change: (changed: (before: Task, after: Task) => void) => Promise<Task>): Promise<Task> => {
      if (typeof label !== 'string' || !label) return change(() => undefined)
      let saved: (step: [Task, Task] | null) => void = () => undefined
      const step = new Promise<[Task, Task] | null>((resolve) => (saved = resolve))
      void onListHistory(async (history) => {
        const made = await step
        return { history: made ? recorded(history, { label, before: made[0], after: made[1] }) : history, answer: null }
      }).catch(() => null)
      let made: [Task, Task] | null = null
      try {
        const task = await change((before, after) => (made = [before, after]))
        saved(made)
        return task
      } catch (error) {
        saved(null)
        throw error
      }
    }

    orca.panels.handle('tasks.update', async ({ id, patch, undo }) => {
      const task = await withStep(undo, (changed) => store.update(id, patch, changed))
      await refresh()
      return { task }
    })

    // ⌘Z (`undo`) and ⇧⌘Z (`redo`) on the list: the step's task put back through the store, only
    // while it is as the step left it; else the step is dropped and the answer says why.
    // `expect`: the step the notice's button names; when another change came first, nothing is
    // taken and the answer says so.
    orca.panels.handle('tasks.stepList', async ({ way, expect }) => {
      if (way !== 'undo' && way !== 'redo') throw invalid('Step: undo or redo.')
      const answer = await onListHistory<{ label: string | null; reason: string | null }>(async (history) => {
        const next = nextStep(history, way)
        if (!next) return { history, answer: { label: null, reason: null } }
        if (typeof expect === 'string' && expect !== next.step.label) return { history, answer: { label: expect, reason: 'other changes came after it' } }
        const { reason } = await store.putBackTask(next.copy, next.expect, next.fields)
        return { history: stepped(history, way, next.step, reason === null), answer: { label: next.step.label, reason } }
      })
      if (answer.label && !answer.reason) await refresh()
      return answer
    })

    orca.panels.handle('tasks.move', async ({ id, state, order }) => {
      const task = await store.move(id, state, order)
      await refresh()
      return { task }
    })

    orca.panels.handle('tasks.reminders', async ({ start }) => {
      if (typeof start === 'boolean') await orca.settings.set(START_REMINDERS_SETTING, start)
      return { start: (await reminderSettings()).start }
    })

    /** What the sidebar and the board were showing, by surface (ui-state.json). */
    async function readUiState(): Promise<Record<string, Record<string, unknown>>> {
      try {
        const raw = JSON.parse(await readFile(join(home, UI_STATE_FILE), 'utf8')) as unknown
        return raw && typeof raw === 'object' ? (raw as Record<string, Record<string, unknown>>) : {}
      } catch {
        return {}
      }
    }

    /** Changes ui-state.json one change at a time, so two never read and write over each other. */
    let uiStateChain: Promise<unknown> = Promise.resolve()
    function changeUiState(change: (all: Record<string, Record<string, unknown>>) => void): Promise<void> {
      const next = uiStateChain.then(async () => {
        const all = await readUiState()
        change(all)
        await writeFile(join(home, UI_STATE_FILE), `${JSON.stringify(all, null, 2)}\n`, 'utf8')
      })
      uiStateChain = next.catch(() => undefined)
      return next
    }

    orca.panels.handle('tasks.uiState', async ({ surface, set }) => {
      if (set) {
        await changeUiState((all) => {
          all[surface] = set
          // 0.7.0's full-screen request; nothing reads it.
          delete all.fullScreen
        })
      }
      const all = await readUiState()
      const state = all[surface]
      return { state: state && typeof state === 'object' ? state : null }
    })

    orca.panels.handle('tasks.setDone', async ({ id, done, undo }) => {
      const task = await withStep(undo, (changed) => store.setDone(id, done, undefined, changed))
      await refresh()
      return { task }
    })

    orca.panels.handle('tasks.delete', async ({ id }) => {
      const task = await store.remove(id)
      await refresh()
      return { task }
    })

    orca.panels.handle('tasks.projects', async () => {
      await refreshProjects(true).catch(() => undefined)
      return { orca: orcaProjects, summary: summarizeProjects((await store.read()).tasks, orcaProjects) }
    })

    orca.panels.handle('tasks.openProject', async ({ name }) => {
      const project = matchOrcaProject(name, orcaProjects)
      if (!project || !project.id) throw Object.assign(new Error(`${name} is not an Orca project.`), { code: 'invalid_params' })
      const { workspaces } = await orca.host.call('workspace.list', {})
      const mine = workspaces.filter((w) => w.projectId === project.id)
      // The project's own checkout or folder first, else its first worktree.
      const workspace = mine.find((w) => w.path === project.path) ?? mine[0]
      if (!workspace) throw Object.assign(new Error(`Orca has no workspace open for ${project.name}.`), { code: 'conflict' })
      await orca.host.call('workspace.open', { workspaceId: workspace.id })
      return { opened: true, workspace: workspace.name }
    })

    orca.panels.handle('tasks.paths', (): TaskPaths => ({ home: store.home, data: store.path, inbox: store.inboxPath, cli: cliPath }))

    // What the sidebar and the board saw of events that could be a mouse's back or forward
    // gesture (core/nav-log.ts), one line each in `orca plugin logs`, at most NAV_LOG_PER_MINUTE a
    // minute so they never push the other lines out; only while the setting "Log back and forward
    // events" or the page's console switch is on.
    let navMinute = 0
    let navLines = 0
    let navDropped = 0
    orca.panels.handle('tasks.navLog', async (raw) => {
      const { start, entries, dropped, debug } = checkNavLog(raw)
      // Nothing unless the setting is on or the page's console switch is.
      if (!debug && (await orca.settings.get(NAV_LOG_SETTING).catch(() => false)) !== true) return { logged: false }
      const minute = Math.floor(now().getTime() / 60_000)
      if (minute !== navMinute) {
        if (navDropped > 0) orca.log(`nav: ${navDropped} more line(s) left out in the minute before`)
        navMinute = minute
        navLines = 0
        navDropped = 0
      }
      if (start) orca.log(navStartLine(start))
      const lines = entries.map(navLine)
      if (dropped > 0) lines.push(`nav: the page left out ${dropped} more event(s), too many at once`)
      for (const line of lines) {
        if (navLines >= NAV_LOG_PER_MINUTE) navDropped += 1
        else {
          navLines += 1
          orca.log(line)
        }
      }
      return { logged: lines.length > 0 || start !== null }
    })

    orca.panels.handle('tasks.bots', async ({ id }): Promise<BotOffer> => {
      const task = id ? await store.get(id) : null
      const remembered = (await readSendPrefs(home))[prefsKey(task?.project ?? null)] ?? null
      const earlier = task ? lastChat(task) : null
      try {
        const { bots, unreachable } = await listBots(runOrca)
        const choices = botChoices(bots, task?.project ?? null)
        const statuses = await store.statuses()
        // A remembered choice counts only while it still makes sense: the bot still exists, the
        // status too, and "its earlier chat" only for a task that has one.
        const last: SendPrefs | null = remembered && bots.some((b) => b.name === remembered.bot)
          ? { ...remembered, chat: initialChat(remembered, Boolean(earlier)), state: remembered.state && statuses.some((s) => s.id === remembered.state) ? remembered.state : null }
          : null
        return {
          bots: [choices.project, choices.main, ...choices.others].filter((b): b is NonNullable<typeof b> => b !== null),
          project: choices.project?.name ?? null,
          main: choices.main?.name ?? (choices.project?.name.toLowerCase() === 'orca' ? choices.project.name : null),
          default: defaultBot(bots, task?.project ?? null)?.name ?? null,
          unreachable,
          error: null,
          lastChat: earlier,
          last
        }
      } catch (error) {
        return { bots: [], project: null, main: null, default: null, unreachable: [], error: errorText(error), lastChat: earlier, last: null }
      }
    })

    /** The workspace to open the send terminal in: the focused one, else one of the task's
     *  project, else the first on this computer. */
    async function sendWorkspace(task: Task): Promise<string> {
      const context = orca.host.has('workspace.readContext') ? await orca.host.call('workspace.readContext', {}).catch(() => null) : null
      if (context?.workspaceId) return context.workspaceId
      const { workspaces } = await orca.host.call('workspace.list', {})
      const project = task.project ? matchOrcaProject(task.project, orcaProjects) : null
      const local = workspaces.filter((w) => w.hostId === null || w.hostId === 'local')
      const pick = (project && local.find((w) => w.projectId === project.id)) ?? local[0]
      if (!pick) throw Object.assign(new Error('Open a workspace in Orca first: sending runs orca-tasks send in a terminal there.'), { code: 'conflict' })
      return pick.id
    }

    orca.panels.handle('tasks.send', async (raw) => {
      // Checked here, field by field, so a bad request names the form's field ("Chat: …").
      const { id, bot, type, chat, note, notes, state, by } = checkBotSend(raw)
      const task = await store.get(id)
      if (isClosed(task)) throw invalid(`Task: ${task.title} is closed; reopen it before sending it to a bot.`)
      if (chat === 'last' && !lastChat(task)) throw invalid('Chat: this task has not been in a bot chat yet; send it to a new chat or the Home Chat.')
      if (state && !(await store.statuses()).some((s) => s.id === state)) throw invalid(`Then: there is no status ${state} any more; choose another.`)
      const { bots } = await listBots(runOrca).catch((error: unknown) => {
        throw Object.assign(new Error(errorText(error)), { code: 'unavailable' })
      })
      const target = bots.find((b) => b.name === bot)
      if (!target) throw invalid(`Send to: Orca has no bot named ${bot}.`)
      if (!cliPath) throw Object.assign(new Error('The orca-tasks command is not installed, so the task cannot be sent from here. Run: orca-tasks send ' + task.id), { code: 'unavailable' })
      // `orca orchestration send` needs a sender, which only an Orca terminal has: run the CLI's
      // own `send` in a terminal of a workspace, wait for the handoff to land on the task, close it.
      const before = task.handoffs.length
      const args = botSendArgs({ id, bot, type, chat, ...(note ? { note } : {}), notes, state, by }, task.id, target.name)
      const command = [cliPath, ...args].map(shellQuote).join(' ')
      const workspaceId = await sendWorkspace(task)
      const { terminalId } = await orca.host.call('terminal.create', { workspaceId, title: `${PLUGIN_NAME}: send to ${target.name}`, command })
      let handoff: Handoff | undefined
      try {
        const deadline = Date.now() + SEND_TIMEOUT_MS
        for (;;) {
          await sleep(SEND_POLL_MS)
          const now = await store.get(task.id)
          // Done once the handoff is on the task and, when a status was asked for, the task is
          // in it: the CLI writes them one after the other, and closing the terminal stops it.
          if (now.handoffs.length > before && (!state || now.state === state)) {
            handoff = now.handoffs[now.handoffs.length - 1]
            break
          }
          const output = orca.host.has('terminal.read') ? await orca.host.call('terminal.read', { terminalId, maxLines: 80 }).catch(() => null) : null
          const failed = output?.lines.map((line) => line.trim()).find((line) => line.startsWith('orca-tasks: '))
          if (failed) throw Object.assign(new Error(failed.slice('orca-tasks: '.length)), { code: 'action_failed' })
          if (Date.now() > deadline) {
            throw Object.assign(new Error(`No answer from orca-tasks send after ${SEND_TIMEOUT_MS / 1000} s. Run it in a terminal to see why: orca-tasks send ${task.id} --to ${target.name}`), { code: 'timeout' })
          }
        }
      } finally {
        await orca.host.call('terminal.close', { terminalId }).catch(() => undefined)
      }
      const saved = await store.get(task.id)
      await writeSendPrefs(home, prefsKey(task.project), { bot: target.name, type, chat, notes, state: state ?? null, keepState: !state, chatChosen: true }).catch((error: unknown) => orca.log(`send choices: ${errorText(error)}`))
      orca.log(`sent ${task.id} to bot ${target.name} as a ${type}${handoff.chat_id ? ` (chat ${handoff.chat_id})` : ''}`)
      if (handoff.chat_id) botStatuses.set(task.id, await botChatStatus(runOrca, handoff.chat_id))
      await refresh(true)
      return { task: saved, handoff }
    })

    orca.panels.handle('tasks.botStatus', async ({ id }) => {
      if (activeHandoff(await store.get(id)) && !activeHandoff(await store.get(id))?.chat_id) await refreshBots(true, id)
      const task = await store.get(id)
      const chat = (activeHandoff(task) ?? task.handoffs.at(-1))?.chat_id
      if (!chat) return { status: null }
      const status = await botChatStatus(runOrca, chat)
      if (activeHandoff(task)) {
        const before = JSON.stringify(botStatuses.get(task.id) ?? null)
        botStatuses.set(task.id, status)
        if (before !== JSON.stringify(status)) {
          botsKey = statusKey()
          await refresh(true)
        }
      }
      return { status }
    })

    orca.panels.handle('tasks.takeBack', async ({ id }) => {
      const task = await store.returnHandoff(id)
      botStatuses.delete(task.id)
      await refresh(true)
      return { task }
    })

    // ---- Sending a task to its project ----

    type Listed = Awaited<ReturnType<typeof listWorkspaces>>['workspaces']

    /** The project's own checkout as Orca lists its workspace (the one at the project's folder),
     *  or null; `listed` is what `workspace.list` answered, or null when it could not be asked. */
    function checkoutOf(project: OrcaProject, listed: Listed | null): Listed[number] | null {
      const at = project.path ? resolve(project.path) : null
      return listed?.find((w) => w.projectId === project.id && w.kind === 'worktree' && resolve(w.path) === at) ?? null
    }

    async function listedOrNull(): Promise<Listed | null> {
      if (!orca.host.has('workspace.list')) return null
      return (await orca.host.call('workspace.list', {}).catch(() => null))?.workspaces ?? null
    }

    /** Where a task sent to `project` would be worked on: the mode chosen last time (a branch in
     *  place only while the checkout and a base exist), the bases and the checkout. */
    async function placeOf(project: OrcaProject, remembered: ProjectPrefs | null, listed: Listed | null): Promise<ProjectPlace> {
      const { bases } = await readBases(runGit, project)
      const checkout = checkoutOf(project, listed)?.name ?? null
      const unavailable = branchUnavailable(project.name, bases, checkout)
      return {
        mode: unavailable === null && remembered?.mode === 'branch' ? 'branch' : 'worktree',
        bases: bases.branches,
        base: chooseBase(bases, remembered?.base),
        basesRead: bases.read,
        checkout,
        unavailable
      }
    }

    /** Whether the task can be sent to its project, and what the form chose last time. */
    orca.panels.handle('tasks.projectOffer', async ({ id, project: chosen }): Promise<ProjectOffer> => {
      const task = await store.get(id)
      await refreshProjects(true).catch(() => undefined)
      const named = typeof chosen === 'string' && chosen.trim() !== '' ? chosen.trim() : undefined
      const target = projectTarget(task, orcaProjects, matchOrcaProject, named)
      // The choices are kept per project the workspace goes to.
      const key = 'project' in target ? target.project.name : (named ?? task.project)
      const [prefs, statuses, listed] = await Promise.all([readProjectPrefs(home), store.statuses(), 'project' in target ? listedOrNull() : null])
      const remembered = prefs[prefsKey(key)] ?? null
      const last = remembered ? { ...remembered, state: remembered.state && statuses.some((s) => s.id === remembered.state) ? remembered.state : null } : null
      const access = hasProjectAccess()
      return {
        project: 'project' in target ? target.project.name : null,
        error: 'error' in target ? target.error : null,
        access: access ? null : needAccessText(),
        agents: [...PROJECT_AGENTS],
        last,
        place: 'project' in target ? await placeOf(target.project, remembered, listed) : null
      }
    })

    orca.panels.handle('tasks.projectPlaces', async ({ id }) => {
      await store.get(id)
      await refreshProjects().catch(() => undefined)
      const [remembered, listed] = await Promise.all([readProjectPrefs(home), listedOrNull()])
      const git = orcaProjects.filter((p) => p.id !== null && p.kind !== 'folder')
      const places = await Promise.all(git.map(async (p) => [p.name, await placeOf(p, remembered[prefsKey(p.name)] ?? null, listed)] as const))
      return { places: Object.fromEntries(places) }
    })

    /** Whether Orca gave Handoff Board what a project send needs (the host checks each call again). */
    function hasProjectAccess(): boolean {
      if (!orca.host.has('workspace.create')) return false
      const granted = orca.grantedCapabilities as readonly string[] | undefined
      return !Array.isArray(granted) || PROJECT_SEND_CAPABILITIES.every((c) => granted.includes(c))
    }

    function needAccessText(): string {
      return `${PLUGIN_NAME} needs your OK to start workspaces and agents (${PROJECT_SEND_CAPABILITIES.join(' and ')}). Approve it in Orca's plugin settings (Plugins, ${PLUGIN_NAME}), then try again.`
    }

    /** A failed host call as the form shows it: what to approve, or what failed. */
    function startError(error: unknown, what: string): Error {
      const code = codeOf(error)
      if (code === 'capability_denied' || code === 'consent_required' || code === 'not_permitted') return Object.assign(new Error(needAccessText()), { code })
      return Object.assign(new Error(`${what} failed: ${errorText(error)}`), { code: code || 'action_failed' })
    }

    /** A branch in place: the checkout's workspace, the base and the new branch's name, checked
     *  as far as `git` can from here (core/branches.ts); the agent is told to check again before
     *  it changes anything. */
    async function inPlace(project: OrcaProject, name: string, asked: string | undefined, remembered: ProjectPrefs | null) {
      if (!orca.host.has('agent.launch')) throw Object.assign(new Error('This Orca cannot start an agent in an existing workspace (agent.launch); send the task in a new worktree.'), { code: 'unavailable' })
      const [listed, plan] = await Promise.all([orca.host.call('workspace.list', { includeStatus: true }).then((l) => l.workspaces, (error: unknown) => Promise.reject(startError(error, `Reading ${project.name}'s workspaces`))), planInPlace(runGit, project, name, asked, remembered?.base)])
      const checkout = checkoutOf(project, listed)
      if (!checkout) throw Object.assign(new Error(`Orca has no workspace for ${project.name}'s own checkout${project.path ? ` (${project.path})` : ''}; open the project in Orca, or send the task in a new worktree.`), { code: 'conflict' })
      // Another agent at work there would have its branch switched away under it.
      const busy = busyCheckout(project.name, checkout.name, [checkout.status?.state])
      if (busy) throw Object.assign(new Error(busy), { code: 'conflict' })
      if (plan.problem) throw plan.problem.kind === 'base' ? new SendFieldError('Base branch', plan.problem.text) : Object.assign(new Error(plan.problem.text), { code: 'conflict' })
      return { checkout, ...plan }
    }

    orca.panels.handle('tasks.sendToProject', async (raw) => {
      const { id, agent, note, notes, state, open, by, project: chosen, mode: askedMode, base: asked } = checkProjectSend(raw)
      const task = await store.get(id)
      if (isClosed(task)) throw invalid(`Task: ${task.title} is closed; reopen it before sending it to its project.`)
      await refreshProjects(true).catch(() => undefined)
      const target = projectTarget(task, orcaProjects, matchOrcaProject, chosen)
      if ('error' in target) throw invalid(`Project: ${target.error}`)
      const statuses = await store.statuses()
      const after = state ? statuses.find((s) => s.id === state) : null
      if (state && !after) throw new SendFieldError('Then', `there is no status ${state} any more; choose another`)
      if (!hasProjectAccess()) throw Object.assign(new Error(needAccessText()), { code: 'capability_denied' })
      const { project } = target
      const key = prefsKey(project.name)
      const remembered = (await readProjectPrefs(home))[key] ?? null
      // Left out (the send menu before it knew): what was chosen last for the project.
      const mode = askedMode ?? remembered?.mode ?? 'worktree'
      const name = workspaceName(task)
      const place = mode === 'branch' ? await inPlace(project, name, asked, remembered) : null
      const prompt = projectPrompt(task, { note, notes, cli: cliPath ?? undefined, ...(chosen ? { project: project.name } : {}), ...(place ? { inPlace: { base: place.base, branch: place.branch } } : {}) })
      const sentAt = now()
      let created: { workspaceId: string; terminalId?: string }
      if (place) {
        try {
          const { terminalId } = await orca.host.call('agent.launch', { workspaceId: place.checkout.id, agent, prompt })
          created = { workspaceId: place.checkout.id, terminalId }
        } catch (error) {
          throw startError(error, `Starting ${agent} in ${project.name}'s checkout`)
        }
        if (open) await orca.host.call('workspace.open', { workspaceId: place.checkout.id }).catch((error: unknown) => orca.log(`open ${place.checkout.name}: ${errorText(error)}`))
      } else {
        try {
          created = await orca.host.call('workspace.create', { projectId: project.id as string, ...(project.hostId ? { hostId: project.hostId } : {}), name, agent, prompt, open })
        } catch (error) {
          throw startError(error, `Starting a workspace in ${project.name}`)
        }
      }
      const send: ProjectSend = {
        project: project.name,
        project_id: project.id,
        workspace_id: created.workspaceId,
        workspace_name: place ? place.checkout.name : name,
        terminal_id: created.terminalId ?? null,
        agent,
        sent_at: sentAt.toISOString(),
        by: by === 'cli' ? 'panel' : by,
        ...(place ? { mode: 'branch' as const, branch: place.branch, base: place.base } : {})
      }
      const where = place ? place.branch : name
      let saved = await store.recordWorkspace(task.id, send)
      if (after) saved = await store.update(task.id, { state: after.id, ...(after.kind === 'hold' ? { waiting_on: `${agent} in ${where}` } : {}) })
      await writeProjectPrefs(home, key, { agent, notes, state: state ?? null, keepState: !state, open, mode, base: place?.base ?? remembered?.base ?? null }).catch((error: unknown) => orca.log(`send choices: ${errorText(error)}`))
      orca.log(place ? `sent ${task.id} to project ${project.name}: ${agent} in its checkout ${place.checkout.name} (${place.checkout.id}), branch ${place.branch} off ${place.base}` : `sent ${task.id} to project ${project.name}: workspace ${name} (${created.workspaceId}) with ${agent}`)
      await refreshWorkspaces([saved], saved.id).catch(() => undefined)
      await refresh(true)
      return { task: saved, workspace: send }
    })

    orca.panels.handle('tasks.workspaceStatus', async ({ id }) => {
      const task = await store.get(id)
      const send = lastWorkspace(task)
      if (!send) return { status: null }
      if (!orca.host.has('workspace.list')) return { status: { state: 'unknown' as const, unread: false, lastActivityAt: null } }
      const listed = await listWorkspaces()
      const status = workspaceStatus(listed.workspaces, send.workspace_id, listed.truncated)
      const before = JSON.stringify(workspaceStatuses.get(task.id) ?? null)
      if (!isClosed(task)) workspaceStatuses.set(task.id, status)
      if (before !== JSON.stringify(status)) {
        botsKey = statusKey()
        await refresh(true)
      }
      return { status }
    })

    orca.panels.handle('tasks.openWorkspace', async ({ id }) => {
      const send = lastWorkspace(await store.get(id))
      if (!send) throw invalid('This task has not been sent to its project.')
      try {
        await orca.host.call('workspace.open', { workspaceId: send.workspace_id })
      } catch (error) {
        throw Object.assign(new Error(`Orca could not show ${send.workspace_name}: ${errorText(error)}. It may have been removed.`), { code: codeOf(error) || 'action_failed' })
      }
      return { opened: true, workspace: send.workspace_name }
    })

    // ---- Merging ----

    orca.panels.handle('tasks.merge', async ({ keep, ids, due, priority, created, dryRun }) => {
      if (typeof keep !== 'string' || keep === '') throw invalid('Keep: choose the task to keep.')
      if (!Array.isArray(ids) || ids.length === 0 || ids.some((x) => typeof x !== 'string')) throw invalid('Merge: choose at least one other task to merge into it.')
      const choices: MergeChoices = {}
      if (due !== undefined && due !== null) choices.due = due
      if (priority !== undefined && priority !== null) choices.priority = priority
      if (created !== undefined && created !== null) choices.created = created
      const plan = await store.merge(keep, ids, choices, { dryRun: dryRun === true })
      if (!dryRun) {
        orca.log(`merged ${ids.join(', ')} into ${plan.keeper.id}`)
        await refresh(true)
      }
      return plan
    })

    // Triage with AI: Claude Code reads the tasks of one status (core/ai-triage.ts), in batches, and
    // the open tasks for duplicates, and answers checked suggestions and duplicate groups. One run
    // at a time: a second press waits for the same answer.
    // Cancel stops the agent. Nothing changes until the person accepts suggestions (applyTriage).
    // The run belongs to the worker, not to the panel that asked: it goes on when the panel is
    // hidden or reloaded (the request's own signal is not followed), and stops only on Cancel or
    // Close (tasks.cancelTriage). Its result is kept with the review open, and the worker makes
    // every change to that review (one at a time), so a panel that comes back, or another surface,
    // shows it as it is (tasks.triageState, tasks.triageChanged).
    let triaging: { promise: Promise<TriageResult>; abort: AbortController; progress: TriageRunning } | null = null
    let triageChain: Promise<unknown> = Promise.resolve()
    /** Tells open panels that the run going or the run kept changed. */
    const triageChanged = () => orca.panels.post('tasks.triageChanged', {})
    /** Runs `work` on the kept run after the changes before it, then tells the panels. */
    function onTriageFile<T>(work: () => Promise<T>): Promise<T> {
      const next = triageChain.then(work)
      triageChain = next.catch(() => undefined)
      return next.finally(triageChanged)
    }

    orca.panels.handle('tasks.suggestTriage', async ({ state }) => {
      if (!triaging) {
        const abort = new AbortController()
        const agent = options.suggestAgent ?? { command: agentFromEnv(process.env) }
        const progress: TriageRunning = { state: typeof state === 'string' ? state : '', batch: 0, batches: 0, started: now().toISOString() }
        const promise: Promise<TriageResult> = store
          .read()
          .then(async (file) => {
            await refreshProjects().catch(() => undefined)
            const projects = summarizeProjects(file.tasks, orcaProjects).filter((p) => !p.hidden).map((p) => p.name)
            const statuses = file.statuses ?? normalizeStatuses(undefined)
            progress.state = triageStatus(statuses, progress.state || null).id
            const result = await suggestTriage(file.tasks, statuses, {
              ...agent,
              state: progress.state,
              runDate: localDay(now()),
              projects,
              home,
              signal: abort.signal,
              onBatch: (batch, batches) => Object.assign(progress, { batch, batches })
            })
            // Cancelled as Claude Code answered: nothing is kept, as the notice says.
            if (abort.signal.aborted) throw new SuggestError('cancelled', 'Claude Code was stopped before it answered.')
            const kept = { ...result, review: emptyReview(true) }
            await onTriageFile(() => saveTriage(home, kept)).catch(() => undefined)
            return kept
          })
          .then(
            (result) => {
              orca.log(`triage: ${result.suggestions.length} suggestion${result.suggestions.length === 1 ? '' : 's'} for ${result.considered} tasks in ${result.status.name}, ${result.merges?.length ?? 0} duplicate group${result.merges?.length === 1 ? '' : 's'}${result.warnings.length ? `, ${result.warnings.length} warnings` : ''}`)
              return result
            },
            (error: unknown) => {
              orca.log(`triage: ${errorText(error)}`)
              throw agentError(error)
            }
          )
          .finally(() => {
            if (triaging?.promise === promise) {
              triaging = null
              triageChanged()
            }
          })
        triaging = { promise, abort, progress }
        triageChanged()
      }
      return triaging.promise
    })

    orca.panels.handle('tasks.triageState', async () => ({ running: triaging ? { ...triaging.progress } : null, last: await readTriage(home) }))

    // A panel that came back while a run went: that run's answer, or the run kept if it ended
    // meanwhile. Never starts a run.
    orca.panels.handle('tasks.awaitTriage', async () => {
      if (triaging) return triaging.promise
      const last = await readTriage(home)
      if (!last) throw invalid('Triage with AI: there is no run to show.')
      return last
    })

    orca.panels.handle('tasks.triageReview', async ({ run, patch }) => {
      if (typeof run !== 'string' || !patch || typeof patch !== 'object') throw invalid('Review: the run or the change is missing.')
      // The history is the worker's to step through: a panel adds an action, never replaces it.
      if ('history' in patch || 'redo' in patch) throw invalid('Review: the history changes only through ⌘Z and ⇧⌘Z.')
      const kept = await onTriageFile(() => changeReview(home, run, () => patch))
      return { review: kept?.review ?? null }
    })

    orca.panels.handle('tasks.cancelTriage', () => {
      const running = triaging !== null
      triaging?.abort.abort()
      // A press right after this starts a run of its own rather than joining the stopped one.
      triaging = null
      if (running) triageChanged()
      return { cancelled: running }
    })

    orca.panels.handle('tasks.applyTriage', async ({ run, runDate, items, label }) => {
      if (typeof run !== 'string' || run === '' || typeof runDate !== 'string') throw invalid('Apply: the triage run is missing.')
      if (!Array.isArray(items) || items.length === 0) throw invalid('Apply: choose at least one suggestion.')
      // The changes themselves are checked by the store, under the lock.
      if (items.some((item) => !item || typeof item.id !== 'string')) throw invalid('Apply: a suggestion without a task.')
      const result = await store.applyTriage(run, items, runDate)
      // The review follows: applied rows accepted, done ones done, started ones in In Progress,
      // deleted ones deleted, refused ones waiting with why.
      // An apply from the review (it has a label) is one action of its history, for ⌘Z.
      await onTriageFile(() => changeReview(home, run, (review) => appliedPatch(review, result, items, typeof label === 'string' ? label : undefined))).catch(() => null)
      orca.log(`triage: applied ${result.applied.length}${result.merges.length ? `, merged ${result.merges.length}` : ''}${result.done.length ? `, done ${result.done.length}` : ''}${result.started.length ? `, in progress ${result.started.length}` : ''}${result.deleted.length ? `, deleted ${result.deleted.length}` : ''}${result.skipped.length ? `, skipped ${result.skipped.length}` : ''}`)
      await refresh(true)
      return result
    })

    // ⌘Z and ⇧⌘Z in the review: one action of the run's history at a time, its tasks through the
    // store (under its lock), its rows in the kept review, one after the other on the run's file.
    orca.panels.handle('tasks.undoTriageStep', async ({ run }) => {
      const answer = await onTriageFile(async () => {
        const last = await readTriage(home)
        const action = last?.run === run ? reviewOf(last).history?.at(-1) : undefined
        if (!action) throw invalid('Nothing to undo in this review.')
        const result = action.items.length ? await store.undoTriageItems(run, action.items) : { restored: [], kept: [] }
        const kept = await changeReview(home, run, (review) => undoPatch(review, action, result.kept.map((k) => k.id)))
        return { action, restored: result.restored, kept: result.kept, review: kept?.review ?? null }
      })
      orca.log(`triage: undid one action, ${answer.restored.length} task${answer.restored.length === 1 ? '' : 's'} put back`)
      if (answer.action.items.length) await refresh(true)
      return answer
    })

    orca.panels.handle('tasks.redoTriageStep', async ({ run, runDate }) => {
      const answer = await onTriageFile(async () => {
        const last = await readTriage(home)
        const action = last?.run === run ? reviewOf(last).redo?.at(-1) : undefined
        if (!action) throw invalid('Nothing to redo in this review.')
        const result = action.items.length ? await store.applyTriage(run, action.items, runDate) : null
        const kept = await changeReview(home, run, (review) => redoPatch(review, action, result ? markApplied(review, result) : undefined))
        return { action, skipped: result?.skipped ?? [], review: kept?.review ?? null }
      })
      orca.log(`triage: redid one action`)
      if (answer.action.items.length) await refresh(true)
      return answer
    })

    orca.panels.handle('tasks.undoTriage', async () => {
      const result = await store.undoTriage()
      await onTriageFile(() => changeReview(home, result.run, (review, last) => markRestored(review, result.restored.map((t) => t.id), last.merges))).catch(() => null)
      orca.log(`triage: undid ${result.restored.length}`)
      await refresh(true)
      return result
    })

    orca.panels.handle('tasks.undoMerge', async () => {
      const result = await store.undoMerge()
      orca.log(`undid the merge into ${result.keeper.id}`)
      await refresh(true)
      return result
    })

    /** Opens the board in an editor tab: a `.agenttasks` file at the top of the focused workspace.
     *  Orca opens editor tabs only for files inside a workspace, and the worker never writes into
     *  one, so without such a file it says how to make one. */
    async function openBoard(): Promise<{ opened: boolean; reason?: string }> {
      const howTo = `Press + in the tab bar and choose "Open ${PLUGIN_NAME}". Save that tab as "${BOARD_FILE}" in a workspace and the Board button opens it there.`
      if (!orca.host.has('editor.open') || !orca.host.has('workspace.readContext') || !orca.host.has('workspace.list')) return { opened: false, reason: howTo }
      const context = await orca.host.call('workspace.readContext', {})
      if (!context?.workspaceId) return { opened: false, reason: `No workspace is open. ${howTo}` }
      const { workspaces } = await orca.host.call('workspace.list', {})
      const workspace = workspaces.find((w) => w.id === context.workspaceId)
      if (!workspace || (workspace.hostId !== null && workspace.hostId !== 'local')) return { opened: false, reason: howTo }
      const names = await readdir(workspace.path).catch(() => [] as string[])
      const file = [BOARD_FILE, OLD_BOARD_FILE].find((name) => names.includes(name)) ?? boardFiles(names)[0]
      if (!file) return { opened: false, reason: howTo }
      try {
        await orca.host.call('editor.open', { workspaceId: workspace.id, path: file })
        return { opened: true }
      } catch (error) {
        return { opened: false, reason: `Orca would not open ${file} (${errorText(error)}). ${howTo}` }
      }
    }

    orca.panels.handle('tasks.openBoard', () => openBoard())

    /** The board files in the floating workspace's default folder, by name. */
    async function floatingBoards(): Promise<FloatingBoards> {
      // A missing folder is unknown, not empty: Orca's settings may keep the floating workspace
      // elsewhere, and then "no board there" would be wrong (the step is given either way).
      return floatingFolder ? readdir(floatingFolder).then(boardFiles, () => null) : null
    }

    /** Shows Orca's floating workspace, where the board lives once its tab is added there. Orca
     *  lets a plugin open it (full window, `floatingWorkspace.maximize`, only while it is switched
     *  on and closed) but not open a file in it, so with no board there yet it says the one step. */
    async function openBoardFloating(): Promise<{ opened: boolean; message: string; floating: FloatingBoards }> {
      const [opened, floating] = await Promise.all([
        orca.host.has('commands.run')
          ? orca.host.call('commands.run', { action: 'floatingWorkspace.maximize' }).then(
              () => true,
              () => false
            )
          : false,
        floatingBoards()
      ])
      return { opened, message: floatingMessage(opened, floating), floating }
    }

    orca.panels.handle('tasks.openBoardFloating', () => openBoardFloating())
    orca.panels.handle('tasks.boardPlaces', async () => ({ floating: await floatingBoards() }))

    orca.commands.register('agent-tasks.summary', async () => {
      const at = now()
      return summary((await store.read()).tasks, localDay(at), localTime(at))
    })

    // Orca has no host call that shows a plugin's panel, so this asks its CLI, as a person running
    // `orca plugin open` does: the sidebar opens if it is closed and switches to Handoff Board. When
    // the CLI cannot (not found, no workspace), it shows or hides the sidebar as 1.0.2 did.
    orca.commands.register('agent-tasks.showPanel', async () => {
      try {
        parseAnswer(await runOrca(['plugin', 'open', pluginKey, '--panel', PANEL_ID, '--json']), 'orca plugin open')
        return undefined
      } catch (error) {
        orca.log(errorText(error))
        const toggled = orca.host.has('commands.run') && (await orca.host.call('commands.run', { action: 'sidebar.right.toggle' }).then(() => true, () => false))
        return toggled ? undefined : errorText(error)
      }
    })

    orca.commands.register('agent-tasks.openBoard', async () => {
      const result = await openBoard()
      return result.opened ? `Opened the ${PLUGIN_NAME}.` : (result.reason ?? 'Could not open the board.')
    })

    orca.commands.register('agent-tasks.openBoardFloating', async () => (await openBoardFloating()).message)

    await mkdir(home, { recursive: true })
    if (await store.migrate().catch((error: unknown) => {
      orca.log(`could not bring ${store.path} to the current schema: ${errorText(error)}`)
      return false
    })) {
      orca.log(`brought ${store.path} to schema 3 (statuses)`)
    }

    if (options.installCli ?? true) {
      try {
        cliPath = await installCli(home, dirname(WORKER_FILE))
      } catch (error) {
        orca.log(`could not install the CLI: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (options.timers ?? true) {
      const timer = setInterval(() => void tick(), TICK_MS)
      let watcher: FSWatcher | undefined
      let debounce: ReturnType<typeof setTimeout> | undefined
      try {
        watcher = watch(home, (_event, name) => {
          // The kept triage run, also as the CLI changes it: the panels ask again.
          if (name === TRIAGE_FILE) return triageChanged()
          if (name && !name.startsWith('tasks.json')) return
          if (debounce) clearTimeout(debounce)
          debounce = setTimeout(() => void onFileEvent(), 100)
        })
        watcher.on('error', () => undefined)
      } catch (error) {
        orca.log(`not watching ${home} (polling instead): ${error instanceof Error ? error.message : String(error)}`)
      }
      stop = () => {
        clearInterval(timer)
        if (debounce) clearTimeout(debounce)
        watcher?.close()
      }
    }

    await tick()
    await refresh(true)
  }

  return {
    activate,
    /** One round of the worker's timer: Orca projects, inboxes, bot chats, status bar, reminders.
     *  For tests, which run without timers. */
    tick: (): Promise<void> => runTick?.() ?? Promise.resolve(),
    deactivate(): void {
      stop?.()
      stop = undefined
    }
  }
}

const worker = createWorker()
export default worker.activate
export const deactivate = worker.deactivate
