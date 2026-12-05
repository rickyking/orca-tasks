// The Agent Tasks board and sidebar. The same page is both:
// - the board, Orca's center tab (a custom editor, board.html): a list or columns, with a details
//   pane on the right; the file the tab opens is only a handle;
// - the sidebar panel (an HTML panel, sidebar.html, `data-mode="sidebar"`): the list in a narrow
//   column, the details in place of the list, and the "For agents" notes.
// Tasks live in ~/.orca-tasks/tasks.json and come from the plugin's worker. Since 0.4.1 the
// sidebar is this page rather than an Orca components panel, because components cannot be dragged.
//
// Dragging (src/board/drag.ts) uses pointer events: a row or a card goes to another status, or to
// another place in its own, and statuses are put in order in Statuses. Each row also has a status
// menu (its coloured dot) for moving it without dragging, which also sets the priority, the start
// and the due day (triage.ts) and stays open between changes.
//
// Ideas for the layout (list and board views, details pane, chips, quick add, the overdue toggle)
// come from uttam-gelot/orca-todos (MIT); the code is this plugin's own.

import type { BotStatus } from '../core/bots.ts'
import { earliestDue, highestPriority, mergeDefaults, mergeTasks, type CreatedChoice, type DueChoice, type MergePlan, type PriorityChoice } from '../core/merge.ts'
import { sendPlaceWords, workspaceStatusWords, type WorkspaceStatus } from '../core/project-send.ts'
import { botSendInput, initialChat, initialThen, projectSendInput, readableError, settleBotForm, withoutUndefined } from '../core/send-input.ts'
import { checklist, checklistLabel, setChecklistItem } from '../core/checklist.ts'
import { dayTime, isDay, localDay, localTime } from '../core/dates.ts'
import type { OrcaProject } from '../core/projects.ts'
import { groupByProject } from '../core/projects.ts'
import { botReplied, bySection as groupByStatus, dropOrder, DUE_FILTERS, dayLabel, dueLabel, matchesDue, orderSection, startLabel, visibleStatuses, type DueFilter } from '../core/sections.ts'
import { PANEL_SORTS, sortTasks, type SortMode } from '../core/order.ts'
import { boardLayout } from './layout.ts'
import { floatingStatus, isUntitledBoard, renameHint, type BoardPlace, type FloatingBoards } from '../core/board-place.ts'
import { DEFAULT_STATUSES, defaultSendStatus, firstOfKind, KIND_LABELS, type StatusOp } from '../core/statuses.ts'
import { activeHandoff, compareTasks, currentStatus, doneDay, isClosed, isOverdue, lastChat, lastWorkspace, startProblem, viewCounts } from '../core/tasks.ts'
import { PRIORITIES, STATUS_COLORS, STATUS_KINDS, type Handoff, type Priority, type ProjectAgent, type ProjectMode, type ProjectSend, type SendType, type StatusColor, type StatusDef, type StatusKind, type Task, type TaskPatch } from '../core/types.ts'
import type { BotOffer, ProjectOffer, ProjectPlace, TaskPaths } from '../protocol.ts'
import { cx, h, icon, mountInto } from './dom.ts'
import { autoScroll, ghostOf, insertionIndex, moveIndex, pointerDrag } from './drag.ts'
import type { TriageItem } from '../core/triage-view.ts'
import { appliedPatch, BATCH_SIZE, changeItem, changeRows, isSettled, isWaiting, markRestored, mergeApplies, mergeItem, mergePick, patchReview, priorityLabel, reviewOf, reviewRows, rowApplies, rowWaiting, shownDay, skipPatch, stampsOf, startStatus, stillApplies, waitingRows, type ChangeAct, type ChangeRow, type MergeMode, type MergePick, type ReviewPatch, type ReviewRow, type MergeGroup, type TriageChanges, type TriageResult, type TriageReview, type TriageRowState, type TriageSuggestion } from '../core/triage-view.ts'
import { backAction, forwardAction, MOUSE_NAV_EVENTS, MouseNav, ViewHistory, type View } from './history.ts'
import { keyTarget as statusKeyTarget, QUICK_ROOM, quickIcon, quickStatuses } from './quick.ts'
import { keyAction, moveCursor, shortcutList, type FieldPlace, type KeyAction, type KeyScreen, type KeyTarget } from './keys.ts'
import { afterAct, moveFocus, reviewShortcutList, type ReviewScreen, type ReviewStep, type RunQuestion } from './review-keys.ts'
import { botChoices, opensSendMenu, projectChoices } from './send-menu.ts'
import { datePatch, dayChoices, dayProblem, dayWithWeekday, FIELD_KEYS, PRIORITY_KEYS, triageKey, type DateField, type TriageStep } from './triage.ts'
import { NAV_LOG_SETTING, NAV_PAGE_EVENTS, navMods, NavThrottle, navWorthy, type NavEntry, type NavLogInput } from '../core/nav-log.ts'

/** The sidebar panel, or the board tab. */
const SIDEBAR = document.documentElement.dataset.mode === 'sidebar'

/** Every request to the worker goes through here: Orca's `plugin.request` takes only JSON, and a
 *  field set to `undefined` is refused as "input: Invalid input" (what broke Send in 0.4.2). */
const request: typeof orca.plugin.request = ((name: string, input?: unknown, options?: unknown) =>
  (orca.plugin.request as (n: string, i?: unknown, o?: unknown) => Promise<unknown>)(name, input === undefined ? undefined : withoutUndefined(input), options)) as typeof orca.plugin.request

type ViewMode = 'list' | 'board'

interface SendForm {
  taskId: string
  offer: BotOffer | null
  bot: string
  type: SendType
  chat: 'new' | 'home' | 'last'
  /** An instruction above the task ("check progress"). */
  note: string
  /** Whether the task's notes go with it. */
  notes: boolean
  /** The status to move the task to after sending, or '' to leave it. */
  state: string
  busy: boolean
  error: string | null
}

/** The send-to-its-project form. */
interface ProjectSendForm {
  taskId: string
  offer: ProjectOffer | null
  agent: ProjectAgent
  note: string
  notes: boolean
  state: string
  open: boolean
  /** A new worktree, or a new branch off `base` in the project's own checkout. */
  mode: ProjectMode
  base: string
  busy: boolean
  error: string | null
}

/** The merge confirm step: the tasks to merge, the one to keep, and the choices it starts from. */
interface MergeForm {
  ids: string[]
  keep: string
  /** `earliest`, `keep`, `none`, or `day:<YYYY-MM-DD>@<HH:MM or ->`. */
  due: string
  priority: PriorityChoice
  created: CreatedChoice
  busy: boolean
  error: string | null
}

interface Saved {
  view: ViewMode
  filter: DueFilter
  project: string
  /** Which statuses' groups are closed, by id; one not listed is closed when its status is. */
  closed: Record<string, boolean>
  /** Each status's tasks grouped by project. */
  byProject: boolean
  /** The order within each status, per view (the list, the board's columns): the person's own
   *  (manual, dragged into place) or the smart order. */
  sort: Record<ViewMode, SortMode>
  /** Where the sidebar's Board button opens the board: the floating workspace (recommended) or
   *  the main area; the last one chosen. */
  place: BoardPlace
  /** The board's hint about renaming an untitled tab was dismissed. */
  hintDismissed: boolean
}

interface TriageView {
  /** The status being triaged (its id), and how many tasks it had. */
  status: string
  count: number
  busy: boolean
  /** The batch Claude Code is on, of how many (0 before the first). */
  batch: number
  batches: number
  /** When the run started (ms), for the elapsed time. */
  started: number
  error: string | null
  /** The worker's code for it: `unavailable` (Claude Code missing), `timeout`, or another. */
  errorCode: string | null
  /** The run, once it answered; its `review` holds the person's decisions, kept by the worker. */
  result: TriageResult | null
  /** A request to the worker is going (Accept, Accept all, Undo). */
  working: boolean
  /** Following a run that was going when the panel came back. */
  joined?: boolean
  /** The row asking "Delete …?" before its task is deleted (by task id; a duplicate row by its
   *  key), or null. */
  confirmDelete?: string | null
  /** The row the review's keys act on (by task id; a duplicate row by its key): the focus ring. */
  focus?: string | null
  /** The whole run's question shown (Accept all shown, Undo last triage), or null. */
  asking?: RunQuestion | null
  /** What each open editor holds, not yet accepted (by task id). */
  drafts?: Record<string, TriageChanges>
  /** What each open duplicate row's editor holds (by its key). */
  pickDrafts?: Record<string, MergePick>
  /** The date row S or D armed in the focused row's editor. */
  armed?: DateField | null
}

const SURFACE = SIDEBAR ? 'sidebar' : 'board'
/** How long the panel waits for one Claude Code run: its 3 minutes, and a little. */
const AGENT_WAIT_MS = 200_000
const STORE_KEY = `agent-tasks-${SURFACE}`
const FIRST = SIDEBAR ? 10 : 30
const MORE = SIDEBAR ? 20 : 50

const saved: Saved = readSaved()
const state = {
  tasks: [] as Task[],
  loaded: false,
  today: localDay(new Date()),
  bots: {} as Record<string, BotStatus>,
  statuses: DEFAULT_STATUSES.map((s) => ({ ...s })) as StatusDef[],
  /** The Statuses settings show in place of the list or board. */
  settings: false,
  newStatus: { name: '', kind: 'open' as StatusKind, color: 'blue' as StatusColor },
  orca: [] as OrcaProject[],
  view: saved.view,
  filter: saved.filter,
  project: saved.project,
  closed: saved.closed,
  limits: {} as Record<string, number>,
  search: '',
  selected: null as string | null,
  /** The task the keys act on (J/K move it, Enter opens it, X ticks it); the open one, or the one
   *  last moved to with the details closed. */
  cursor: null as string | null,
  /** The shortcuts list (?) is shown. */
  help: false,
  /** Esc was pressed once on a send form with a typed instruction; the next one discards it. */
  escArmed: false,
  send: null as SendForm | null,
  toProject: null as ProjectSendForm | null,
  /** What the agent in each task's project workspace is doing, by task id. */
  workspaces: {} as Record<string, WorkspaceStatus>,
  /** Tasks picked with Cmd/Ctrl- or Shift-click, to merge. */
  picked: [] as string[],
  merge: null as MergeForm | null,
  canUndoMerge: false,
  /** Triage with AI: the review shown in place of the list or board while it is open. */
  aiTriage: null as TriageView | null,
  canUndoTriage: false,
  /** The last run the worker kept, with its review: for the rows still waiting on the Triage
   *  with AI button. */
  lastTriage: null as TriageResult | null,
  /** `step`: the notice offers Undo or Redo of the review action `stepOf` names, while it is still
   *  the one that would be taken. */
  notice: null as { text: string; error: boolean; undoMerge?: boolean; draft?: boolean; step?: 'undo' | 'redo'; stepOf?: string; listStep?: 'undo' | 'redo'; listStepOf?: string } | null,
  /** What the details pane shows now, so typing there is not redrawn under the cursor. */
  detailsKey: '',
  byProject: saved.byProject,
  sort: saved.sort,
  place: saved.place,
  hintDismissed: saved.hintDismissed,
  /** What the floating workspace's folder holds (the worker's look), for the rename hint. */
  floating: null as FloatingBoards | null,
  /** Start reminders on or off (the worker's setting), shown in Statuses; null until read. */
  startReminders: null as boolean | null,
  /** Where the CLI and the data are, for the sidebar's "For agents". */
  paths: null as TaskPaths | null
}

function readSaved(): Saved {
  try {
    return savedFrom(JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null'))
  } catch {
    return savedFrom(null)
  }
}

function savedFrom(value: unknown): Saved {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<Saved>
  return {
    view: raw.view === 'board' && !SIDEBAR ? 'board' : 'list',
    filter: DUE_FILTERS.some((f) => f.id === raw.filter) ? (raw.filter as DueFilter) : 'all',
    project: typeof raw.project === 'string' ? raw.project : '',
    closed: raw.closed && typeof raw.closed === 'object' ? { ...raw.closed } : {},
    byProject: raw.byProject === true,
    sort: { list: panelSort(raw.sort?.list), board: panelSort(raw.sort?.board) },
    place: raw.place === 'main' ? 'main' : 'floating',
    hintDismissed: raw.hintDismissed === true
  }
}

function panelSort(value: unknown): SortMode {
  return PANEL_SORTS.some((s) => s.id === value) ? (value as SortMode) : 'manual'
}

/** Which view's order is shown: the sidebar has only its list. */
function sortKey(): ViewMode {
  return SIDEBAR ? 'list' : state.view
}

/** The order the view shown uses. */
function sortMode(): SortMode {
  return state.sort[sortKey()]
}

function snapshot(): Saved {
  return { view: state.view, filter: state.filter, project: state.project, closed: state.closed, byProject: state.byProject, sort: state.sort, place: state.place, hintDismissed: state.hintDismissed }
}

/** Remembers what is shown: in the frame's storage when it has one, and with the worker (an
 *  isolated frame may lose its storage). */
function persist(): void {
  const value = snapshot()
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(value))
  } catch {
    // No storage in this frame; the worker keeps it.
  }
  void request('tasks.uiState', { surface: SURFACE, set: value as unknown as Record<string, unknown> }).catch(() => undefined)
}

/** What the worker remembers, when the frame's own storage had nothing. */
async function restore(): Promise<void> {
  let local = false
  try {
    local = Boolean(localStorage.getItem(STORE_KEY))
  } catch {
    // No storage: ask the worker.
  }
  try {
    if (local) return
    const { state: kept } = await request('tasks.uiState', { surface: SURFACE })
    if (!kept) return
    Object.assign(state, savedFrom(kept))
    // What the worker kept is where the history starts, not a step back from the defaults.
    viewHistory.reset(shownView())
    render()
  } catch {
    // An older worker: start from the defaults.
  }
}

/** An error as the person should read it: Orca's "input: Invalid input" names the field. */
function message(error: unknown): string {
  return readableError(error)
}



function nowTime(): string {
  return localTime(new Date())
}

// ---- Talking to the worker ----

async function load(): Promise<void> {
  try {
    const answer = await request('tasks.list')
    state.tasks = answer.tasks
    state.today = answer.today
    state.bots = answer.bots ?? {}
    state.workspaces = answer.workspaces ?? {}
    state.canUndoMerge = answer.canUndoMerge === true
    state.canUndoTriage = answer.canUndoTriage === true
    state.picked = state.picked.filter((id) => answer.tasks.some((t) => t.id === id && !t.merged_into))
    if (answer.statuses) state.statuses = answer.statuses
    state.loaded = true
    if (state.selected && !state.tasks.some((t) => t.id === state.selected)) state.selected = null
  } catch (error) {
    state.notice = { text: `Could not read the task list: ${message(error)}`, error: true }
  }
  render()
}

function loadProjects(): void {
  request('tasks.projects').then(
    (answer) => {
      state.orca = answer.orca
      render()
    },
    () => undefined
  )
}

async function act(work: () => Promise<unknown>, done?: string): Promise<void> {
  try {
    await work()
    if (done) state.notice = { text: done, error: false }
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  await load()
}

/** What a change from the status menu or quick triage is called for ⌘Z: `Priority high on "Pay
 *  the invoice"`. */
function stepLabel(what: string, task: Task): string {
  return `${what} on "${task.title}"`
}

/** Saves a change to the task. `undo`: what it is called, when it comes from the status menu or
 *  quick triage, so ⌘Z on the list can take it back (the worker keeps it, list-history.ts). */
function patch(task: Task, fields: TaskPatch, undo?: string): Promise<void> {
  if (undo) forgetStepButton()
  return act(() => request('tasks.update', { id: task.id, patch: fields, undo }))
}

/** A new change: the notice's Undo or Redo of the list's step would not take that step any more. */
function forgetStepButton(): void {
  if (state.notice?.listStep) state.notice = null
}

/** Done, or reopened; `undoable` when it comes from the status menu, a key or the row's tick. */
function setDone(task: Task, done: boolean, undoable = false): Promise<void> {
  if (undoable) forgetStepButton()
  return act(() => request('tasks.setDone', { id: task.id, done, undo: undoable ? stepLabel(done ? 'Done' : 'Reopen', task) : undefined }))
}

/** A change from the triage menu or its keys: shown at once, then saved through `tasks.update`
 *  like any edit in the details pane, and kept for ⌘Z as `undo`. Only fields a task carries as
 *  they are (priority, days). */
function quickPatch(task: Task, fields: TaskPatch, undo: string): Promise<void> {
  state.tasks = state.tasks.map((t) => (t.id === task.id ? ({ ...t, ...fields } as Task) : t))
  render(true)
  return patch(task, fields, undo)
}

function setPriority(task: Task, priority: Priority): Promise<void> {
  return task.priority === priority ? Promise.resolve() : quickPatch(task, { priority }, stepLabel(`Priority ${priority}`, task))
}

/** Sets or clears (null) the task's start or due day; a start after the due is refused here with
 *  the store's own words, before anything is sent. */
function setDay(task: Task, field: DateField, day: string | null): Promise<void> {
  if ((task[field] ?? null) === day) return Promise.resolve()
  const problem = day ? dayProblem(field, day, task) : null
  if (problem) {
    state.notice = { text: `Not set: ${problem}.`, error: true }
    render()
    return Promise.resolve()
  }
  const what = day ? `${field === 'start' ? 'Start' : 'Due'} ${dayWithWeekday(day)}` : field === 'start' ? 'No start' : 'No due day'
  return quickPatch(task, datePatch(field, day, task), stepLabel(what, task))
}

/** X, P and C on a task: Done or reopened; Pending or Cancelled, or back to the first open status. */
function statusKey(task: Task, kind: 'done' | 'hold' | 'cancelled'): void {
  if (kind === 'done') {
    void setDone(task, !isClosed(task), true)
    return
  }
  const to = statusKeyTarget(state.statuses, currentStatus(task, state.statuses).id, kind)
  if (to) void moveTo(task, to.id, true)
  else {
    state.notice = { text: kind === 'hold' ? 'You have no on-hold status to move it to.' : 'You have no cancelled status to move it to. Add one in Statuses.', error: false }
    render()
  }
}

/** Moves a task to another status (the status menu or the Status field). It shows there at once,
 *  first in its section; the worker's answer and the reload confirm it. `undoable`: from the
 *  status menu, its keys or the quick actions, so ⌘Z on the list can take it back. */
async function moveTo(task: Task, target: string, undoable = false): Promise<void> {
  const def = statusOf(target)
  if (!def || currentStatus(task, state.statuses).id === target) return
  state.tasks = state.tasks.map((t) => {
    if (t.id !== task.id) return t
    const next = { ...t, state: def.id, state_name: def.name }
    delete next.rank
    return next
  })
  render(true)
  await patch(task, { state: target }, undoable ? stepLabel(def.name, task) : undefined)
}

/** A dragged task dropped into status `target`, before the task `before` (null: at the end). */
async function dropTask(task: Task, target: string, before: string | null): Promise<void> {
  const def = statusOf(target)
  if (!def) return
  // The smart order is worked out, not placed: a drop there only changes the status, and the
  // task goes to the end of its new status's manual order, for when Manual order is chosen again.
  if (sortMode() === 'smart') {
    if (currentStatus(task, state.statuses).id === target) {
      state.notice = { text: 'Smart order places the tasks itself. Choose Manual order to drag a task into place.', error: false }
      render(true)
      return
    }
    before = null
  }
  // The whole section, also what a filter hides, in the order shown.
  const section = orderSection(state.tasks.filter((t) => currentStatus(t, state.statuses).id === target)).map((t) => t.id)
  const order = dropOrder(section, task.id, before)
  const moving = currentStatus(task, state.statuses).id !== target
  if (!moving && order.join() === section.join()) return
  const rank = new Map(order.map((id, i) => [id, i + 1]))
  state.tasks = state.tasks.map((t) => {
    if (t.id === task.id) return { ...t, state: def.id, state_name: def.name, rank: rank.get(t.id) }
    return rank.has(t.id) ? { ...t, rank: rank.get(t.id) } : t
  })
  if (isGroupClosed(def)) {
    state.closed = { ...state.closed, [def.id]: false }
    persist()
  }
  render(true)
  await act(() => request('tasks.move', { id: task.id, state: moving ? target : null, order }))
}

/** Reads start reminders on or off from the worker, or switches them. */
async function setStartReminders(on?: boolean): Promise<void> {
  try {
    const answer = await request('tasks.reminders', on === undefined ? {} : { start: on })
    state.startReminders = answer.start
  } catch (error) {
    // Unread, the switch shows the default (on) and can still be used.
    if (state.startReminders === null) state.startReminders = true
    state.notice = { text: `Start reminders: ${message(error)}`, error: true }
  }
  render()
}

function editStatuses(op: StatusOp): Promise<void> {
  return act(async () => {
    const answer = await request('tasks.statuses', op)
    state.statuses = answer.statuses
  })
}

function statusOf(id: string): StatusDef | undefined {
  return state.statuses.find((s) => s.id === id)
}

function isGroupClosed(def: StatusDef): boolean {
  return state.closed[def.id] ?? def.closed
}

async function openSend(task: Task): Promise<void> {
  state.toProject = null
  state.send = { taskId: task.id, offer: null, bot: '', type: 'handoff', chat: 'home', note: '', notes: true, state: initialThen(null, state.statuses), busy: false, error: null }
  render(true)
  try {
    const offer = await request('tasks.bots', { id: task.id })
    if (state.send?.taskId !== task.id) return
    // The project's bot (else Orca) unless the last send for this project chose another; the
    // other choices as they were that time. Then: In Progress unless this project chose otherwise.
    const last = offer.last
    state.send = {
      ...state.send,
      offer,
      bot: last?.bot ?? offer.default ?? offer.bots[0]?.name ?? '',
      type: last?.type ?? 'handoff',
      chat: initialChat(last, Boolean(offer.lastChat)),
      notes: last?.notes ?? true,
      state: initialThen(last, state.statuses),
      error: offer.error
    }
  } catch (error) {
    if (state.send?.taskId === task.id) state.send = { ...state.send, error: message(error) }
  }
  render(true)
}

async function send(): Promise<void> {
  const form = state.send
  if (!form || !form.bot || form.busy) return
  form.busy = true
  form.error = null
  render(true)
  try {
    const { task, handoff } = await request('tasks.send', botSendInput(form.taskId, form, SIDEBAR ? 'panel' : 'board'))
    state.escArmed = false
    state.send = null
    state.notice = { text: sentToBot(task, handoff), error: false }
  } catch (error) {
    form.busy = false
    form.error = message(error)
  }
  await load()
  render(true)
}

function sentToBot(task: Task, handoff: Handoff): string {
  return `Sent to ${handoff.bot}${handoff.chat === 'new' ? ' in a new chat' : handoff.chat === 'home' ? ' in its Home Chat' : ''}. The task is ${task.state_name}.`
}

function sentToProject(task: Task, workspace: ProjectSend): string {
  const where = workspace.mode === 'branch' ? `${workspace.project}'s checkout (${workspace.workspace_name}), to work on a new branch ${workspace.branch} off ${workspace.base}` : `a new workspace of ${workspace.project}, ${workspace.workspace_name}`
  return `Started ${workspace.agent} in ${where}. The task is ${task.state_name}.`
}

/** Words for where a task sent to a project is worked on: a new worktree, or a branch off `base`. */
function placeWords(mode: ProjectMode, base: string): string {
  return mode === 'branch' ? `a new branch off ${base} in its checkout` : 'a new worktree'
}

// ---- The send menu (▷ on a row or a card) ----
// One click sends the task with the send forms' usual choices: to a bot's Home Chat as a handoff,
// or to a project with the coding agent chosen there last (Claude Code at first), in a new
// worktree or on a new branch off a base branch in its checkout, as the menu's Work in says (it
// starts at what was chosen last for the task's project); the task moves to In Progress. The forms
// in the details stay for anything else.

/** Sends without opening the task: says so in the notice bar, then what came of it. */
async function sendFromMenu(task: Task, to: string, work: () => Promise<string>): Promise<void> {
  state.notice = { text: `Sending "${task.title}" to ${to}…`, error: false }
  render()
  try {
    state.notice = { text: await work(), error: false }
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  await load()
  render(true)
  if (document.activeElement === document.body) focusTask(task.id)
}

function menuSendToBot(task: Task, offer: BotOffer, bot: string): Promise<void> {
  return sendFromMenu(task, bot, async () => {
    const form = { bot, type: 'handoff' as const, chat: 'home' as const, note: '', notes: offer.last?.notes ?? true, state: defaultSendStatus(state.statuses)?.id ?? '' }
    const { task: sent, handoff } = await request('tasks.send', botSendInput(task.id, form, SIDEBAR ? 'panel' : 'board'))
    return sentToBot(sent, handoff)
  })
}

function menuSendToProject(task: Task, project: string, mode: ProjectMode | undefined, base: string): Promise<void> {
  return sendFromMenu(task, project, async () => {
    const offer = await request('tasks.projectOffer', { id: task.id, project })
    if (offer.error || offer.access) throw new Error(offer.error ?? offer.access ?? '')
    const last = offer.last
    const form = { agent: last?.agent ?? 'claude', note: '', notes: last?.notes ?? true, state: defaultSendStatus(state.statuses)?.id ?? '', open: last?.open ?? false, project, mode, base }
    const { task: sent, workspace } = await request('tasks.sendToProject', projectSendInput(task.id, form, SIDEBAR ? 'panel' : 'board'))
    return sentToProject(sent, workspace)
  })
}

/** Puts the keyboard back on a task's row or card (as drawn after the last render). */
function focusTask(id: string): void {
  taskEl(id)?.focus({ preventScroll: true })
}

async function openToProject(task: Task): Promise<void> {
  state.send = null
  state.toProject = { taskId: task.id, offer: null, agent: 'claude', note: '', notes: true, state: initialThen(null, state.statuses), open: false, mode: 'worktree', base: '', busy: false, error: null }
  render(true)
  try {
    const offer = await request('tasks.projectOffer', { id: task.id })
    if (state.toProject?.taskId !== task.id) return
    const last = offer.last
    state.toProject = { ...state.toProject, offer, agent: last?.agent ?? 'claude', notes: last?.notes ?? true, state: initialThen(last, state.statuses), open: last?.open ?? false, mode: offer.place?.mode ?? 'worktree', base: offer.place?.base ?? '', error: offer.error ?? offer.access }
  } catch (error) {
    if (state.toProject?.taskId === task.id) state.toProject = { ...state.toProject, error: message(error) }
  }
  render(true)
}

async function sendToProject(): Promise<void> {
  const form = state.toProject
  if (!form || form.busy || !form.offer?.project) return
  form.busy = true
  form.error = null
  render(true)
  try {
    const { task, workspace } = await request('tasks.sendToProject', projectSendInput(form.taskId, form, SIDEBAR ? 'panel' : 'board'))
    state.escArmed = false
    state.toProject = null
    state.notice = { text: sentToProject(task, workspace), error: false }
  } catch (error) {
    form.busy = false
    form.error = message(error)
  }
  await load()
  render(true)
}

// ---- Picking and merging ----

/** Cmd/Ctrl- or Shift-click picks a task (or puts it back), to merge several. */
function togglePick(task: Task): void {
  if (task.merged_into) return
  state.picked = state.picked.includes(task.id) ? state.picked.filter((id) => id !== task.id) : [...state.picked, task.id]
  render()
}

function dueKey(due: { due: string; due_time: string | null } | null): string {
  return due ? `day:${due.due}@${due.due_time ?? '-'}` : 'none'
}

/** Opens the merge confirm step for `ids`, keeping `keep` (default: the oldest). */
function openMerge(ids: string[], keep?: string): void {
  const tasks = ids.map((id) => state.tasks.find((t) => t.id === id)).filter((t): t is Task => t !== undefined)
  const keeper = tasks.find((t) => t.id === keep) ?? [...tasks].sort((a, b) => a.created_at.localeCompare(b.created_at))[0]
  if (!keeper) return
  state.send = null
  state.toProject = null
  state.merge = { ids: tasks.map((t) => t.id), keep: keeper.id, due: 'earliest', priority: 'highest', created: 'earliest', busy: false, error: null }
  render(true)
}

function mergeChoice(form: MergeForm): DueChoice {
  if (form.due === 'earliest' || form.due === 'keep' || form.due === 'none') return form.due
  const [, day, time] = /^day:([^@]+)@(.+)$/.exec(form.due) ?? []
  return day ? { due: day, due_time: time === '-' ? null : time } : 'earliest'
}

async function merge(): Promise<void> {
  const form = state.merge
  if (!form || form.busy) return
  const ids = form.ids.filter((id) => id !== form.keep)
  if (ids.length === 0) return
  form.busy = true
  form.error = null
  render(true)
  try {
    const { keeper, merged } = await request('tasks.merge', { keep: form.keep, ids, due: mergeChoice(form), priority: form.priority, created: form.created })
    state.merge = null
    state.picked = []
    state.selected = keeper.id
    state.notice = { text: `Merged ${merged.length} task${merged.length === 1 ? '' : 's'} into "${keeper.title}". The others are cancelled and point to it.`, error: false, undoMerge: true }
  } catch (error) {
    form.busy = false
    form.error = message(error)
  }
  await load()
  render(true)
}

async function undoMerge(): Promise<void> {
  try {
    const { keeper, restored } = await request('tasks.undoMerge')
    state.notice = { text: `Undid the merge: "${keeper.title}" and ${restored.length} other${restored.length === 1 ? '' : 's'} are as they were.`, error: false }
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  await load()
}

// ---- What is shown ----

function scoped(): Task[] {
  const needle = state.search.trim().toLowerCase()
  const time = nowTime()
  return [...state.tasks].sort(compareTasks).filter((task) => {
    if (state.project && (task.project ?? '') !== (state.project === '__none__' ? '' : state.project)) return false
    if (!matchesDue(task, state.filter, state.today, time, doneDay(task))) return false
    if (needle && !`${task.title}\n${task.notes}\n${task.tags.join(' ')}\n${task.project ?? ''}`.toLowerCase().includes(needle)) return false
    return true
  })
}

function bySection(list: Task[]): Record<string, Task[]> {
  const groups = groupByStatus(list, state.statuses)
  const mode = sortMode()
  const time = nowTime()
  for (const id of Object.keys(groups)) groups[id] = sortTasks(groups[id], mode, { today: state.today, time, statuses: state.statuses })
  return groups
}

function visibleSections(): StatusDef[] {
  return visibleStatuses(state.statuses, state.filter)
}

/** The tasks in the order they are shown, for J/K. */
function shownOrder(): Task[] {
  if (state.settings || state.aiTriage) return []
  const groups = bySection(scoped())
  return visibleSections().flatMap((def) => (state.view === 'list' && isGroupClosed(def) ? [] : (groups[def.id] ?? []).slice(0, state.limits[def.id] ?? FIRST)))
}

function selectedTask(): Task | null {
  return state.tasks.find((t) => t.id === state.selected) ?? null
}

function select(id: string | null): void {
  if (state.selected !== id) {
    state.send = null
    state.toProject = null
  }
  state.selected = id
  if (id) state.cursor = id
  render(true)
}

function isOrca(name: string | null): boolean {
  return name !== null && state.orca.some((p) => p.name === name)
}

// ---- Drawing ----

const root = document.getElementById('root') ?? document.body.appendChild(h('div', { id: 'root' }))
const els = buildFrame()

function buildFrame() {
  const stats = h('span', { class: 'stats' })
  const overdue = h('button', { class: 'btn sm overdue-toggle', title: 'Show only overdue tasks', onclick: () => setFilter(state.filter === 'overdue' ? 'all' : 'overdue') })
  const viewList = h('button', { onclick: () => setView('list'), title: 'List (V)', 'aria-label': 'List' }, icon('list'), h('span', { class: 'view-word' }, 'List'))
  const viewBoard = h('button', { onclick: () => setView('board'), title: 'Board (V)', 'aria-label': 'Board' }, icon('board'), h('span', { class: 'view-word' }, 'Board'))
  // The one AI action (since 1.0.0): a run, or the last run's review while rows of it wait.
  const aiButton = h('button', { class: 'btn sm triage-ai', onclick: (e: Event) => (e.stopPropagation(), aiPressed()) })
  const more = h(
    'button',
    {
      class: 'btn sm icon-only more-button',
      'aria-label': 'More: order, Statuses, shortcuts',
      'aria-haspopup': 'menu',
      title: SIDEBAR ? 'Order, group by project, Statuses and start reminders, keyboard shortcuts' : 'Order, Statuses and start reminders, keyboard shortcuts',
      onclick: (e: Event) => openTopMenu(e.currentTarget as HTMLElement)
    },
    icon('more', 14)
  )
  // The sidebar's Board button: opens the board where it was opened last (the floating workspace
  // to start with); ▾ beside it lists both places.
  const boardOpen = h('button', { class: 'btn sm split-main', 'data-board-open': '', onclick: () => void openBoardIn(state.place) }, icon('board', 13), 'Board')
  const boardPlaces = h(
    'button',
    { class: 'btn sm icon-only split-more', 'aria-label': 'Where to open the board', 'aria-haspopup': 'menu', title: 'Where to open the board', onclick: (e: Event) => openPlaceMenu(e.currentTarget as HTMLElement) },
    icon('chevron', 12)
  )
  const boardButton = h('div', { class: 'split', role: 'group', 'aria-label': 'Open the board' }, boardOpen, boardPlaces)
  const search = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search  /',
    'aria-label': 'Search tasks',
    oninput: (e: Event) => {
      state.search = (e.target as HTMLInputElement).value
      render()
    }
  })
  const filter = h(
    'select',
    { class: 'select', 'aria-label': 'Show', onchange: (e: Event) => setFilter((e.target as HTMLSelectElement).value as DueFilter) },
    DUE_FILTERS.map((f) => h('option', { value: f.id }, f.title))
  )
  const project = h('select', {
    class: 'select',
    'aria-label': 'Project',
    onchange: (e: Event) => {
      state.project = (e.target as HTMLSelectElement).value
      persist()
      render()
    }
  })
  const quick = h('input', {
    class: 'input',
    placeholder: SIDEBAR ? 'Add a task: Call Alice !high @fri' : 'Add a task: Call Alice !high @ops #chat @fri start:mon',
    title: 'Quick add: !high (priority), @project, #tag, @fri or due:fri@15:30 (due), start:mon (start day)',
    'aria-label': 'New task',
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        const input = e.target as HTMLInputElement
        void addTask(input.value).then((ok) => {
          if (ok) input.value = ''
        })
      }
    }
  })
  const quickAdd = h('div', { class: 'quick-add' }, icon('plus', 13), quick)
  const notice = h('div', { class: 'header-notice' })
  const main = h('div', { class: 'main' })
  const details = h('div', { class: 'details' })
  const body = h('div', { class: 'body' }, main, details)
  // The top area (since 1.0.0): the sidebar in two rows; the board in one row from about 1100 px
  // wide, else two (layout.ts), its title only on wide surfaces. What is rarely used (the order,
  // grouping by project, Statuses, the shortcuts) is in ⋯, and each has a key too (O, ?).
  const header = SIDEBAR
    ? h(
        'div',
        { class: 'header' },
        h('div', { class: 'header-row' }, quickAdd, boardButton),
        h('div', { class: 'header-row' }, filter, overdue, stats, h('span', { class: 'spacer' }), aiButton, more),
        notice
      )
    : h(
        'div',
        { class: 'header toolbar' },
        h('span', { class: 'title' }, 'Agent Tasks'),
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'View' }, viewList, viewBoard),
        quickAdd,
        aiButton,
        more,
        h('span', { class: 'row-break' }),
        h('label', { class: 'search' }, icon('search'), search),
        filter,
        project,
        overdue,
        h('span', { class: 'spacer' }),
        stats,
        notice
      )
  if (SIDEBAR) document.body.classList.add('sidebar')
  mountInto(root, h('div', { class: 'app' }, header, body))
  return { stats, overdue, viewList, viewBoard, aiButton, more, boardOpen, search, filter, project, quick, notice, main, details, body }
}

/** ⋯ in the top area: what is rarely used. The order (O) and grouping by project (the sidebar)
 *  stay open in the menu, so a change shows at once; Statuses and the shortcuts close it. */
function openTopMenu(anchor: HTMLElement): void {
  const fill = () => {
    const order = sortMode()
    const radio = (mode: SortMode, name: string, note: string) =>
      h(
        'button',
        { class: cx('menu-item', order === mode && 'current'), role: 'menuitemradio', 'aria-checked': String(order === mode), 'data-order': mode, onclick: (e: Event) => (e.stopPropagation(), setSort(mode), refill()) },
        h('span', { class: 'menu-mark' }, order === mode ? '●' : '○'),
        h('span', { class: 'menu-name' }, name, h('span', { class: 'hint' }, ` ${note}`)),
        mode === 'manual' ? kbd('o') : null
      )
    return [
      h('div', { class: 'menu-hint' }, `Order (${state.view === 'board' && !SIDEBAR ? 'the board' : 'the list'})`),
      radio('manual', 'Manual', 'as you drag them'),
      radio('smart', 'Smart', 'overdue and due first'),
      SIDEBAR
        ? h(
            'button',
            { class: 'menu-item', role: 'menuitemcheckbox', 'aria-checked': String(state.byProject), 'data-by-project': '', onclick: (e: Event) => (e.stopPropagation(), setByProject(!state.byProject), refill()) },
            h('span', { class: 'menu-mark' }, state.byProject ? '☑' : '☐'),
            h('span', { class: 'menu-name' }, 'Group by project')
          )
        : null,
      h('div', { class: 'menu-sep', role: 'separator' }),
      h('button', { class: cx('menu-item', state.settings && 'current'), role: 'menuitem', 'data-statuses': '', onclick: (e: Event) => (e.stopPropagation(), closeMenu?.(), toggleSettings()) }, icon('settings', 13), h('span', { class: 'menu-name' }, 'Statuses and start reminders…')),
      h('button', { class: cx('menu-item', state.help && 'current'), role: 'menuitem', 'data-shortcuts': '', onclick: (e: Event) => (e.stopPropagation(), closeMenu?.(), toggleHelp()) }, h('span', { class: 'menu-mark' }, '?'), h('span', { class: 'menu-name' }, 'Keyboard shortcuts'), kbd('?'))
    ].filter((x) => x !== null) as HTMLElement[]
  }
  const { menu, place } = openMenu(anchor, 'More', fill(), { className: 'more-menu' })
  function refill(): void {
    const focused = (document.activeElement as HTMLElement | null)?.dataset
    mountInto(menu, fill())
    place()
    const again = focused?.order ? menu.querySelector<HTMLElement>(`[data-order="${focused.order}"]`) : focused && 'byProject' in focused ? menu.querySelector<HTMLElement>('[data-by-project]') : null
    again?.focus()
  }
}

/** Statuses (and start reminders) in place of the tasks, or the tasks again. */
function toggleSettings(): void {
  state.settings = !state.settings
  render()
  if (state.settings) void setStartReminders()
}

function setByProject(on: boolean): void {
  state.byProject = on
  persist()
  render()
}

function setView(view: ViewMode): void {
  state.view = view
  persist()
  render()
}

function setFilter(filter: DueFilter): void {
  state.filter = filter
  persist()
  render()
}

/** The board's layout for its width (layout.ts), as attributes and CSS variables on the page;
 *  written only when the width changes. The sidebar keeps its own narrow layout. */
let lastLayout = ''
function applyLayout(width = document.documentElement.clientWidth): void {
  const root = document.documentElement
  const layout = boardLayout(width)
  const key = JSON.stringify(layout)
  if (key === lastLayout) return
  lastLayout = key
  root.dataset.details = layout.details
  root.toggleAttribute('data-one-row', layout.oneRow)
  root.toggleAttribute('data-title', layout.title)
  for (const [name, px] of [['--details-width', layout.detailsWidth], ['--column-min', layout.columnMin]] as const) {
    if (px) root.style.setProperty(name, `${px}px`)
    else root.style.removeProperty(name)
  }
}

/** What the floating workspace's folder holds, from any answer that says; the board shows the
 *  rename hint when there is an untitled board there. */
function setFloating(boards: FloatingBoards): void {
  const before = renameHintBox() !== null
  state.floating = boards
  if (before || renameHintBox() !== null) render()
}

/** Asks the worker what the floating workspace holds, for the board's rename hint. */
function lookAtFloating(): void {
  if (SIDEBAR || state.hintDismissed) return
  request('tasks.boardPlaces').then(({ floating }) => setFloating(floating), () => undefined)
}

/** Opens the board in a place, remembers it for the Board button, and says in the bar what Orca
 *  did, unless it simply opened the board in the main area. */
async function openBoardIn(place: BoardPlace): Promise<void> {
  if (state.place !== place) {
    state.place = place
    persist()
  }
  try {
    const answer = place === 'floating' ? await request('tasks.openBoardFloating') : await request('tasks.openBoard')
    if ('floating' in answer) setFloating(answer.floating)
    const text = 'message' in answer ? answer.message : answer.opened ? null : (answer.reason ?? 'Could not open the board.')
    state.notice = text ? { text, error: !answer.opened } : null
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  render()
}

/** ▾ beside the Board button: the two places, the recommended one first. */
function openPlaceMenu(anchor: HTMLElement): void {
  const item = (place: BoardPlace, name: string, note: string) =>
    h(
      'button',
      {
        class: cx('menu-item place-item', state.place === place && 'current'),
        role: 'menuitem',
        'data-place': place,
        onclick: (e: Event) => {
          e.stopPropagation()
          closeMenu?.()
          void openBoardIn(place)
        }
      },
      icon(place === 'floating' ? 'float' : 'board', 14),
      h('span', { class: 'menu-name' }, name),
      h('span', { class: 'menu-note' }, note)
    )
  const status = h('div', { class: 'menu-hint' })
  const floating = item('floating', 'Floating workspace (recommended)', "Shows Orca's floating workspace, full window")
  const main = item('main', 'Main area', 'A tab of the focused workspace')
  const { menu, place } = openMenu(anchor, 'Open the board in', [floating, status, main], { className: 'place-menu' })
  request('tasks.boardPlaces').then(
    ({ floating: boards }) => {
      if (!menu.isConnected) return
      status.textContent = floatingStatus(boards)
      place()
    },
    () => undefined
  )
}

/** The hint for a board tab Orca named untitled…: shown in the board until dismissed. */
function renameHintBox(): HTMLElement | null {
  const name = state.floating?.find(isUntitledBoard)
  if (SIDEBAR || state.hintDismissed || !name) return null
  return h(
    'div',
    { class: 'notice rename-hint', role: 'note' },
    h('span', { style: { flex: '1' } }, renameHint(name)),
    h(
      'button',
      {
        class: 'btn ghost sm icon-only',
        'aria-label': 'Dismiss the hint',
        onclick: () => {
          state.hintDismissed = true
          persist()
          render()
        }
      },
      icon('close')
    )
  )
}

/** Manual or smart order for the view shown; the other view keeps its own. */
function setSort(mode: SortMode): void {
  state.sort = { ...state.sort, [sortKey()]: mode }
  persist()
  render()
}

async function addTask(text: string): Promise<boolean> {
  if (text.trim() === '') return false
  const project = state.project && state.project !== '__none__' ? state.project : undefined
  try {
    const { task } = await request('tasks.add', { text, project, ...(state.filter === 'today' ? { view: 'today' as const } : {}) })
    state.selected = task.id
    // A start after the view's day leaves it without that due day: say where it went.
    const shown = matchesDue(task, state.filter, state.today, nowTime(), doneDay(task))
    const where = DUE_FILTERS.find((f) => f.id === state.filter)?.title ?? ''
    state.notice = shown ? null : { text: `Added "${task.title}"${task.start ? `, which ${startLabel(task, state.today) || `starts ${task.start}`}` : ''}. Show: ${where} hides it.`, error: false }
  } catch (error) {
    state.notice = { text: message(error), error: true }
    render()
    return false
  }
  await load()
  return true
}

/** The task being dragged to another status or place, by id. */
let dragging: string | null = null
/** Something is being dragged (a task or a status): redraws wait until it is dropped. */
let dragActive = false
/** A redraw asked for while dragging, done when the drag ends. */
let renderLater = false

function render(forceDetails = false): void {
  // Redrawing would take the dragged row or card, and the drop targets, out from under the pointer.
  if (dragActive) {
    renderLater = true
    return
  }
  renderLater = false
  const counts = viewCounts(state.tasks, state.today, nowTime())
  const withBot = counts.withBot ? ` · ${counts.withBot} with a bot` : ''
  // The bots' count only where the toolbar has room for it; the tooltip has it everywhere.
  mountInto(els.stats, `${counts.open} open${counts.high || !SIDEBAR ? ` · ${counts.high} high` : ''}`, withBot ? h('span', { class: 'stats-bot' }, withBot) : null)
  els.stats.title = `${counts.open} open · ${counts.high} high priority${withBot}`
  els.overdue.textContent = `${counts.overdue} overdue`
  els.overdue.className = cx('btn sm overdue-toggle', state.filter === 'overdue' && 'on')
  els.overdue.style.display = counts.overdue > 0 || state.filter === 'overdue' ? '' : 'none'
  els.viewList.className = cx(state.view === 'list' && 'on')
  els.viewBoard.className = cx(state.view === 'board' && 'on')
  els.more.classList.toggle('on', state.settings || state.help)
  renderAiButton()
  els.filter.value = state.filter
  if (SIDEBAR) els.boardOpen.title = state.place === 'floating' ? "Open the board in Orca's floating workspace (shows it full window)" : 'Open the board in the main area, as a tab of the focused workspace'
  renderProjectSelect()
  mountInto(
    els.notice,
    state.notice
      ? h(
          'div',
          { class: cx('notice', state.notice.error && 'error') },
          h('span', { style: { flex: '1' } }, state.notice.text),
          state.notice.undoMerge && state.canUndoMerge ? h('button', { class: 'btn sm', onclick: () => void undoMerge() }, 'Undo') : null,
          state.notice.step && state.notice.stepOf !== undefined && (state.notice.step === 'redo' ? state.aiTriage?.result?.review?.redo : state.aiTriage?.result?.review?.history)?.at(-1)?.label === state.notice.stepOf
            ? h('button', { class: 'btn sm', onclick: () => void stepReview(state.aiTriage as TriageView, state.notice?.step === 'redo' ? 'redo' : 'undo') }, state.notice.step === 'redo' ? 'Redo' : 'Undo', kbd(state.notice.step === 'redo' ? REDO_KEY : UNDO_KEY))
            : null,
          state.notice.listStep && !state.aiTriage
            ? h('button', { class: 'btn sm', onclick: () => void stepList(state.notice?.listStep === 'redo' ? 'redo' : 'undo', state.notice?.listStepOf) }, state.notice.listStep === 'redo' ? 'Redo' : 'Undo', kbd(state.notice.listStep === 'redo' ? REDO_KEY : UNDO_KEY))
            : null,
          h('button', { class: 'btn ghost sm icon-only', 'aria-label': 'Dismiss', onclick: () => ((state.notice = null), render()) }, icon('close'))
        )
      : null,
    state.picked.length > 0
      ? h(
          'div',
          { class: 'notice picked-bar' },
          h('span', { style: { flex: '1' } }, `${state.picked.length} picked${state.picked.length === 1 ? ': Cmd- or Shift-click another to merge them' : ''}`),
          h('button', { class: 'btn sm', disabled: state.picked.length < 2, title: 'Fold the picked tasks into one', onclick: () => openMerge(state.picked) }, icon('merge', 12), 'Merge…'),
          h('button', { class: 'btn ghost sm', onclick: () => ((state.picked = []), render()) }, 'Clear')
        )
      : null,
    renameHintBox(),
    state.help ? shortcutsBox() : null
  )
  // The row or card that has the keyboard (or a button on it) gets it back once redrawn; in the
  // Triage with AI review, the row its keys act on.
  const active = document.activeElement as HTMLElement | null
  const inMain = active && els.main.contains(active)
  const focusedTask = inMain ? ((active.closest('.ai-triage') && state.aiTriage?.focus) || (active.closest<HTMLElement>('[data-id]')?.dataset.id ?? null)) : null
  if (state.aiTriage && !state.settings) {
    // Leave the review alone while the person types in a row being edited; keep its scroll place.
    const typing = els.main.contains(document.activeElement) && ['INPUT', 'SELECT'].includes((document.activeElement as HTMLElement).tagName)
    if (!typing || !els.main.querySelector('.ai-triage')) {
      const top = els.main.scrollTop
      mountInto(els.main, renderTriageReview(state.aiTriage))
      els.main.scrollTop = top
    }
  } else if (state.settings) {
    // Leave the settings alone while the person types a name there.
    const typing = els.main.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === 'INPUT' && (document.activeElement as HTMLInputElement).type !== 'checkbox'
    if (!typing || !els.main.querySelector('.statuses')) mountInto(els.main, renderStatuses())
  } else if (!state.loaded) {
    mountInto(els.main, h('div', { class: 'blank' }, 'Loading tasks…'))
  } else if (state.tasks.length === 0) {
    mountInto(els.main, h('div', { class: 'blank' }, h('strong', null, 'No tasks yet'), 'Type one above. Agents add them with orca-tasks.'))
  } else {
    mountInto(els.main, state.view === 'list' || SIDEBAR ? renderList() : renderBoard())
  }
  if (SIDEBAR && !state.settings && !state.aiTriage) els.main.appendChild(forAgents())
  if (focusedTask && (!document.activeElement || document.activeElement === document.body)) focusTask(focusedTask)
  renderDetails(forceDetails)
  triage?.refill()
  viewHistory.note(shownView())
}

function renderProjectSelect(): void {
  const names = new Set<string>()
  for (const t of state.tasks) if (t.project) names.add(t.project)
  for (const p of state.orca) if (!p.hidden) names.add(p.name)
  const sorted = [...names].sort((a, b) => Number(isOrca(b)) - Number(isOrca(a)) || a.localeCompare(b))
  const key = JSON.stringify([sorted, state.project, state.orca.length])
  if (els.project.dataset.key === key) return
  els.project.dataset.key = key
  mountInto(
    els.project,
    h('option', { value: '' }, 'All projects'),
    sorted.map((name) => h('option', { value: name }, isOrca(name) ? `◆ ${name}` : `@${name}`)),
    h('option', { value: '__none__' }, 'No project')
  )
  els.project.value = state.project
}

function dueChip(task: Task): HTMLElement | null {
  if (!task.due) return null
  const overdue = isOverdue(task, state.today, nowTime())
  const today = !task.done_at && !overdue && task.due === state.today
  return h('span', { class: cx('chip', !task.done_at && overdue && 'overdue', today && 'today'), title: `Due ${task.due}${task.due_time ? ` ${task.due_time}` : ''}` }, icon('calendar', 12), dueLabel(task, state.today))
}

/** "starts Fri" while the start day is ahead (or today); nothing once it has passed. */
function startChip(task: Task): HTMLElement | null {
  const label = startLabel(task, state.today)
  if (!label) return null
  return h('span', { class: cx('chip start', task.start === state.today && 'today'), title: `Planned start ${dayTime(task.start as string, task.start_time)}` }, icon('hourglass', 12), label)
}

function chips(task: Task, compact = false): HTMLElement {
  const bot = state.bots[task.id]
  const handoff = activeHandoff(task)
  const list = checklistLabel(task.notes)
  const parts: (HTMLElement | null)[] = []
  if (task.priority !== 'none' && task.priority !== 'low' && !isClosed(task)) parts.push(h('span', { class: cx('chip plain', `prio-${task.priority}`) }, task.priority === 'urgent' ? '!! urgent' : task.priority === 'high' ? '! high' : 'medium'))
  if (task.held_at && !isClosed(task)) parts.push(h('span', { class: 'chip hold', title: task.waiting_on ?? 'On hold' }, icon('pause', 12), task.waiting_on ? `Waiting on ${task.waiting_on}` : 'On hold'))
  if (handoff) {
    const replied = botReplied(task, bot)
    parts.push(h('span', { class: cx('chip bot', replied && 'answered'), title: bot?.reply ?? '' }, icon('bot', 12), replied ? `${handoff.bot} answered` : `${handoff.bot}${bot && bot.state !== 'unknown' ? ` · ${bot.state}` : ''}`))
  }
  const workspace = lastWorkspace(task)
  if (workspace && !isClosed(task)) {
    const ws = state.workspaces[task.id]
    parts.push(h('span', { class: cx('chip bot', ws?.state === 'done' && 'answered'), title: `${workspace.agent} in ${sendPlaceWords(workspace)}` }, icon('branch', 12), `${workspace.agent}${ws ? ` · ${workspaceStatusWords(ws)}` : ''}`))
  }
  parts.push(startChip(task), dueChip(task))
  if (list) {
    const all = checklist(task.notes)
    parts.push(h('span', { class: cx('chip plain', all.done === all.total && 'done-list'), title: 'Checklist' }, icon('checklist', 12), list))
  } else if (task.notes.trim() && !compact) {
    parts.push(h('span', { class: 'chip plain', title: 'Has notes' }, icon('note', 12)))
  }
  if (task.project) {
    parts.push(
      h(
        'span',
        {
          class: cx('chip', isOrca(task.project) && 'project'),
          title: isOrca(task.project) ? `Open ${task.project} in Orca` : task.project,
          onclick: isOrca(task.project)
            ? (e: Event) => {
                e.stopPropagation()
                void act(() => request('tasks.openProject', { name: task.project ?? '' }))
              }
            : undefined
        },
        icon('folder', 12),
        task.project
      )
    )
  }
  if (!compact) for (const tag of task.tags) parts.push(h('span', { class: 'chip plain' }, `#${tag}`))
  return h('span', { class: 'chips' }, parts)
}

function tick(task: Task): HTMLElement {
  const closed = isClosed(task)
  return h(
    'button',
    {
      class: cx('tick', closed && 'on', closed && !task.done_at && 'cancelled'),
      'aria-label': closed ? `Reopen ${task.title}` : `Complete ${task.title}`,
      title: closed ? 'Reopen (X)' : 'Done (X)',
      onclick: (e: Event) => {
        e.stopPropagation()
        void setDone(task, !closed, true)
      }
    },
    task.done_at ? icon('check', 11) : closed ? icon('close', 11) : null
  )
}

function renderList(): HTMLElement {
  const groups = bySection(scoped())
  return h(
    'div',
    { class: 'list' },
    visibleSections().map((def) => {
      const id = def.id
      const list = groups[id] ?? []
      const closed = isGroupClosed(def)
      const limit = state.limits[id] ?? (def.closed ? Math.min(FIRST, 5) : FIRST)
      const head = h(
        'button',
        {
          class: 'group-head',
          'aria-expanded': String(!closed),
          onclick: () => {
            state.closed = { ...state.closed, [id]: !closed }
            persist()
            render()
          }
        },
        icon('chevron', 14),
        h('span', { class: cx('dot', `c-${def.color}`) }),
        def.name,
        h('span', { class: 'count' }, String(list.length))
      )
      // The whole group takes a dragged task; a closed one by its header, and opens after the drop.
      if (closed) return h('div', { class: 'group closed', 'data-drop-status': id }, head)
      const shown = list.slice(0, limit)
      const rest = list.length - shown.length
      const rows = state.byProject
        ? groupByProject(shown, state.orca).map((g) =>
            h(
              'div',
              { class: 'project-group' },
              h('div', { class: 'project-head' }, g.project === null ? 'No project' : g.orca ? `◆ ${g.project}` : `@${g.project}`, h('span', { class: 'count' }, String(g.total))),
              g.tasks.map((task) => row(task))
            )
          )
        : shown.map((task) => row(task))
      return h(
        'div',
        { class: 'group', 'data-drop-status': id },
        head,
        list.length === 0 ? h('div', { class: 'empty' }, emptyText(def)) : rows,
        rest > 0 ? h('button', { class: 'btn ghost sm more', onclick: () => ((state.limits[id] = limit + MORE), render()) }, `Show ${Math.min(rest, MORE)} more`) : null
      )
    })
  )
}

function emptyText(def: StatusDef): string {
  return { open: 'Nothing here.', hold: 'Nothing is waiting on someone else.', done: 'Nothing done here yet.', cancelled: 'Nothing cancelled.' }[def.kind]
}

function row(task: Task): HTMLElement {
  const el = h(
    'div',
    {
      class: cx('row', isClosed(task) && 'done', state.selected === task.id && 'selected', state.cursor === task.id && 'cursor', state.picked.includes(task.id) && 'picked', menuTask === task.id && 'menu-open'),
      tabindex: '0',
      role: 'button',
      'data-id': task.id,
      'aria-pressed': state.picked.length ? String(state.picked.includes(task.id)) : undefined,
      onclick: (e: MouseEvent) => (e.metaKey || e.ctrlKey || e.shiftKey ? togglePick(task) : select(task.id))
    },
    tick(task),
    statusButton(task),
    h('span', { class: 'row-title', title: `${task.title}\nDrag to another status, or to another place in this one` }, task.title),
    chips(task),
    quickActions(task, SIDEBAR ? QUICK_ROOM.sidebar : QUICK_ROOM.list)
  )
  dragTask(el, task)
  return el
}

/** The coloured dot on a row, a card or the open task: the triage menu (status, priority, start,
 *  due), to change them without dragging or opening the task. It pulses softly while the task is
 *  In Progress (the status of that name, or the one that started as In Progress), unless the
 *  person asks for less motion. */
function statusButton(task: Task): HTMLElement {
  const def = currentStatus(task, state.statuses)
  const working = !isClosed(task) && def.id === defaultSendStatus(state.statuses)?.id
  return h(
    'button',
    {
      class: 'status-button',
      title: `${def.name}: change the status, priority, start or due (T)`,
      'aria-label': `Status of ${task.title}: ${def.name}. Change it, or the priority, start or due`,
      'aria-haspopup': 'menu',
      onclick: (e: Event) => {
        e.stopPropagation()
        openTriage(task, e.currentTarget as HTMLElement)
      }
    },
    h('span', { class: cx('dot', `c-${def.color}`, working && 'pulse') })
  )
}

let closeMenu: (() => void) | null = null

/** The open triage menu: its task, the date row S or D armed, and how to redraw it in place. */
let triage: { id: string; armed: DateField | null; refill: () => void; pick: (field: DateField) => void } | null = null

/** A pointer is pressed in the triage menu (a date field it leaves redraws after the click). */
let pressing = false
window.addEventListener('pointerdown', (e) => (pressing = !!(e.target as Element | null)?.closest?.('.triage-menu')), true)
window.addEventListener('pointerup', () => setTimeout(() => (pressing = false), 0), true)

/** A button's tooltip with its key, as its chip shows it: in a narrow review the chips show on the
 *  focused row only, so the tooltip names the key. */
function withKey(title: string, key: string): string {
  return `${title} (${key.length === 1 ? key.toUpperCase() : key})`
}

/** A key shown beside a menu entry or a button, to learn it there: a letter in capitals, a named
 *  key (Esc, Enter) as written. */
function kbd(key: string): HTMLElement {
  return h('kbd', { class: 'key', 'aria-hidden': 'true' }, key.length === 1 ? key.toUpperCase() : key)
}

/**
 * The status menu, which is also the triage menu: the statuses, then the priority, the start day
 * and the due day, each with its key. A change keeps it open (redrawn from the task as saved), so
 * several can be made in a row; Esc, T or a click elsewhere closes it. `armed` marks the start or
 * due row for the next key (S or D pressed on the task).
 */
function openTriage(task: Task, anchor: HTMLElement, armed: DateField | null = null): void {
  const id = task.id
  const holder = h('div', { class: 'triage' }, triageContent(task, armed))
  const { menu, place } = openMenu(anchor, `Triage ${task.title}: status, priority, start and due`, [holder], {
    className: 'triage-menu',
    taskId: id,
    back: () => (anchor.isConnected ? anchor.focus() : focusTask(id)),
    onKey: (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return false
      const step = triageKey(e.key, self.armed, e.shiftKey)
      const found = step && state.tasks.find((t) => t.id === id)
      if (!step || !found) return false
      runTriage(found, step)
      return true
    },
    onClose: () => {
      if (triage === self) triage = null
    }
  })
  /** What the menu was last drawn from: nothing to redraw while it is the same. */
  let drawn: [Task, DateField | null, string, StatusDef[]] = [task, armed, state.today, state.statuses]
  const self = {
    id,
    armed,
    refill: () => {
      const found = state.tasks.find((t) => t.id === id)
      if (!found || !menu.isConnected) {
        closeMenu?.()
        return
      }
      if (drawn[0] === found && drawn[1] === self.armed && drawn[2] === state.today && drawn[3] === state.statuses) return
      // A date field in use (typed in, its calendar open) is left alone; the next redraw after it
      // shows the day it set.
      const active = document.activeElement as HTMLElement | null
      if (active?.classList.contains('menu-field') && menu.contains(active)) return
      const inside = !!active && menu.contains(active)
      drawn = [found, self.armed, state.today, state.statuses]
      holder.replaceChildren(...triageContent(found, self.armed))
      place()
      // The keyboard stays where it was in the menu; focus outside it is left alone.
      if (inside && active?.dataset.choice) holder.querySelector<HTMLElement>(`[data-choice="${CSS.escape(active.dataset.choice)}"]`)?.focus()
      if (inside && !menu.contains(document.activeElement)) (menu.querySelector<HTMLElement>('.menu-item.current') ?? menu).focus()
    },
    pick: (field: DateField) => openPicker(holder.querySelector<HTMLInputElement>(`input[data-field="${field}"]`))
  }
  triage = self
}

/** Focuses a date field and opens its calendar (P after S or D). */
function openPicker(input: HTMLInputElement | null): void {
  input?.focus()
  try {
    input?.showPicker()
  } catch {
    // A frame of another origin may not open the picker; the focused field takes typing.
  }
}

/** What a key in the menu does to `task`. A day, a clear or the picker uses up S or D; the menu is
 *  redrawn once (a change also redraws it as the task is shown again). */
function runTriage(task: Task, step: TriageStep): void {
  if (triage && (step.kind === 'arm' || step.kind === 'day' || step.kind === 'clear' || step.kind === 'pick')) triage.armed = step.kind === 'arm' ? step.field : null
  switch (step.kind) {
    case 'priority':
      void setPriority(task, step.priority)
      break
    case 'day': {
      const choice = dayChoices(state.today).find((c) => c.key === step.choice)
      if (choice) void setDay(task, step.field, choice.day)
      break
    }
    case 'clear':
      void setDay(task, step.field, null)
      break
    case 'status':
      statusKey(task, step.status)
      break
    case 'close':
      closeMenu?.()
      focusTask(task.id)
      return
  }
  triage?.refill()
  if (step.kind === 'pick') triage?.pick(step.field)
}

/** A triage key on a task with its menu closed: a priority at once; T, S or D opens the menu at
 *  its dot (on its row or card, else in its details), S and D with their row armed. */
function triageKeyOn(task: Task, step: TriageStep): void {
  if (step.kind === 'priority') {
    void setPriority(task, step.priority)
    return
  }
  const holder = taskEl(task.id)
  const details = state.selected === task.id ? els.details.querySelector<HTMLElement>('.status-button') : null
  const anchor = holder?.querySelector<HTMLElement>('.status-button') ?? details ?? holder ?? els.main
  openTriage(task, anchor, step.kind === 'arm' ? step.field : null)
}

/** The menu's entries for `task`, as it is. */
function triageContent(task: Task, armedField: DateField | null): HTMLElement[] {
  const current = currentStatus(task, state.statuses).id
  // X, P and C go to the first status of their kind (P and C as quick.ts's keyTarget finds it);
  // the key shows beside that one.
  const keys = new Map<string, string>([
    [firstOfKind(state.statuses, 'done').id, 'x'],
    ...(['hold', 'cancelled'] as const).flatMap((kind): [string, string][] => {
      const def = state.statuses.find((s) => s.kind === kind)
      return def ? [[def.id, kind === 'hold' ? 'p' : 'c']] : []
    })
  ])
  // Each choice acts on the task as saved when it is pressed, not as it was drawn.
  const stop = (action: (saved: Task) => void) => (e: Event) => {
    e.stopPropagation()
    action(state.tasks.find((t) => t.id === task.id) ?? task)
  }
  const statuses = state.statuses.map((def) => {
    const key = keys.get(def.id)
    return h(
      'button',
      {
        class: cx('menu-item', def.id === current && 'current'),
        role: 'menuitemradio',
        'aria-checked': String(def.id === current),
        'data-choice': `status:${def.id}`,
        onclick: stop((saved) => void moveTo(saved, def.id, true))
      },
      h('span', { class: cx('dot', `c-${def.color}`) }),
      h('span', { class: 'menu-name' }, def.name),
      def.id === current ? icon('check', 12) : null,
      key ? kbd(key) : null
    )
  })
  const priorities = PRIORITY_KEYS.map(({ key, priority, label }) =>
    h(
      'button',
      {
        class: cx('menu-item pill', task.priority === priority && 'current'),
        role: 'menuitemradio',
        'aria-checked': String(task.priority === priority),
        'aria-label': `Priority ${label}`,
        'data-choice': `priority:${priority}`,
        onclick: stop((saved) => void setPriority(saved, priority))
      },
      kbd(key),
      h('span', { class: `prio-${priority}` }, label)
    )
  )
  const days = dayChoices(state.today)
  const dates = (['start', 'due'] as const).map((field) => {
    const name = field === 'start' ? 'Start' : 'Due'
    const value = task[field] ?? null
    const time = field === 'start' ? task.start_time : task.due_time
    const armed = armedField === field
    const choices = days.map((c) => {
      const label = dayWithWeekday(c.day)
      const problem = dayProblem(field, c.day, task)
      return h(
        'button',
        {
          class: cx('menu-item pill', value === c.day && 'current'),
          role: 'menuitemradio',
          'aria-checked': String(value === c.day),
          'aria-label': `${name} ${label}`,
          title: problem ? `${c.words}: ${problem}` : `${name}: ${c.words}`,
          disabled: problem !== null,
          'data-choice': `${field}:${c.key}`,
          onclick: stop((saved) => void setDay(saved, field, c.day))
        },
        kbd(c.key),
        label
      )
    })
    const picker = h('input', {
      class: 'input menu-field',
      type: 'date',
      'aria-label': `${name}: pick a day`,
      title: `Pick a day (${FIELD_KEYS[field].toUpperCase()} then P)`,
      value: value ?? '',
      min: field === 'due' ? (task.start ?? undefined) : undefined,
      max: field === 'start' ? (task.due ?? undefined) : undefined,
      'data-field': field,
      'data-choice': `${field}:pick`,
      onchange: (e: Event) => {
        const day = (e.target as HTMLInputElement).value
        // A date typed digit by digit passes through years such as 0002, and a segment being
        // retyped reads as empty: only a real day is set (Clear or 0 clears).
        if (isDay(day)) void setDay(state.tasks.find((t) => t.id === task.id) ?? task, field, day)
      },
      // Redrawn once it is left (redraws skip a field in use): after the click that left it, when
      // a pointer left it, so the pressed entry is not replaced under the pointer.
      onblur: () => {
        const redraw = () => setTimeout(() => triage?.refill(), 0)
        if (pressing) window.addEventListener('pointerup', redraw, { once: true })
        else redraw()
      }
    })
    const clear = h(
      'button',
      {
        class: 'menu-item pill',
        role: 'menuitem',
        'aria-label': `Clear the ${field === 'start' ? 'start' : 'due day'}`,
        disabled: value === null,
        'data-choice': `${field}:clear`,
        onclick: stop((saved) => void setDay(saved, field, null))
      },
      kbd('0'),
      'Clear'
    )
    return h(
      'div',
      { class: cx('triage-row', armed && 'armed'), role: 'group', 'aria-label': name },
      h(
        'div',
        { class: 'menu-label' },
        kbd(FIELD_KEYS[field]),
        name,
        h('span', { class: 'triage-value' }, value ? dayTime(dayWithWeekday(value), time) : 'none'),
        armed ? h('span', { class: 'triage-armed' }, 'press a key') : null
      ),
      h('div', { class: 'pills' }, choices, picker, clear)
    )
  })
  return [
    h('div', { class: 'triage-task', title: task.title }, task.title),
    h('div', { class: 'menu-group', role: 'group', 'aria-label': 'Status' }, h('div', { class: 'menu-label' }, 'Status'), statuses),
    h('div', { class: 'triage-row', role: 'group', 'aria-label': 'Priority' }, h('div', { class: 'menu-label' }, 'Priority', h('span', { class: 'triage-value' }, task.priority === 'none' ? 'none' : task.priority)), h('div', { class: 'pills' }, priorities)),
    ...dates,
    h('div', { class: 'menu-hint' }, 'Stays open for the next change. Esc or T closes it.')
  ]
}

interface MenuOptions {
  /** A class beside `menu`, for a menu laid out differently. */
  className?: string
  /** Where the keyboard goes when Esc closes the menu (default: back to `anchor`). */
  back?: () => void
  /** Focus the menu itself at first, not its first item (its items are still coming). */
  focusMenu?: boolean
  /** Its own keys, before the arrows and Esc: true when the key was taken. */
  onKey?: (e: KeyboardEvent) => boolean
  /** Called once it is closed, however that happened. */
  onClose?: () => void
  /** The task it belongs to, when its anchor is not on that task's row or card (its details). */
  taskId?: string
}

/** The task whose row or card a menu is open on: marked `menu-open`, also once redrawn. */
let menuTask: string | null = null

/** A task's row or card, as drawn after the last render. */
function taskEl(id: string): HTMLElement | null {
  return els.main.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
}

/** The items the arrows move between: the menu's buttons that can be pressed. Not its date fields,
 *  where an arrow steps the day (Tab or S/D then P reach them). */
function menuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>('.menu-item:not(:disabled)'))
}

/** A menu under (or above) `anchor`: arrows move, Enter picks, Esc or a click elsewhere closes it.
 *  `place` lays it out again when its items change. */
function openMenu(anchor: HTMLElement, label: string, items: HTMLElement[], options: MenuOptions = {}): { menu: HTMLElement; place: () => void } {
  closeMenu?.()
  const menu = h('div', { class: cx('menu', options.className), role: 'menu', 'aria-label': label, tabindex: '-1' }, items)
  document.body.appendChild(menu)
  const r = anchor.getBoundingClientRect()
  const place = () => {
    // Measured at the left edge first, so the room left of the anchor does not narrow it.
    Object.assign(menu.style, { left: '0px', top: '0px', width: '', maxHeight: '' })
    const m = menu.getBoundingClientRect()
    menu.style.width = `${Math.ceil(m.width)}px`
    const roomBelow = window.innerHeight - r.bottom - 8
    const roomAbove = r.top - 8
    let left = Math.max(4, Math.min(r.left, window.innerWidth - m.width - 4))
    let top = m.height <= roomBelow ? r.bottom + 4 : Math.max(4, r.top - m.height - 4)
    if (m.height > roomBelow && m.height > roomAbove) {
      // Too tall for either side (the triage menu): beside the anchor where there is room, else on
      // the roomier side, scrolling inside; either way the row or card it belongs to stays in sight.
      const beside = r.right + m.width + 4 <= window.innerWidth ? r.right + 4 : r.left - m.width - 4 >= 0 ? r.left - m.width - 4 : null
      if (beside !== null) {
        left = beside
        top = Math.max(4, Math.min(r.top - 8, window.innerHeight - m.height - 4))
      } else {
        const room = Math.max(roomBelow, roomAbove)
        menu.style.maxHeight = `${room}px`
        top = roomBelow >= roomAbove ? r.bottom + 4 : r.top - 4 - room
      }
    }
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px` })
  }
  place()
  ;((options.focusMenu ? menu : (menu.querySelector('.menu-item.current') ?? menuItems(menu)[0] ?? menu)) as HTMLElement).focus()
  const away = (e: Event) => {
    // The thumb buttons are Back and Forward: Back closes the menu as one step of its own.
    if ((e as PointerEvent).button > 2) return
    if (!menu.contains(e.target as Node)) closeMenu?.()
  }
  const key = (e: KeyboardEvent) => {
    // A field in the menu (a date) keeps its own keys, except Esc.
    if (e.isComposing || (e.key !== 'Escape' && typingIn(document.activeElement))) return
    if (options.onKey?.(e)) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    const list = menuItems(menu)
    const at = list.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.stopPropagation()
      closeMenu?.()
      ;(options.back ?? (() => anchor.focus()))()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      const from = at === -1 && e.key === 'ArrowUp' ? 0 : at
      list[(from + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus()
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      e.stopPropagation()
      ;(e.key === 'Home' ? list[0] : list.at(-1))?.focus()
    }
  }
  setTimeout(() => window.addEventListener('pointerdown', away, true), 0)
  window.addEventListener('keydown', key, true)
  menuTask = options.taskId ?? anchor.closest<HTMLElement>('.row, .card')?.dataset.id ?? null
  if (menuTask) taskEl(menuTask)?.classList.add('menu-open')
  closeMenu = () => {
    menu.remove()
    if (menuTask) taskEl(menuTask)?.classList.remove('menu-open')
    menuTask = null
    window.removeEventListener('pointerdown', away, true)
    window.removeEventListener('keydown', key, true)
    closeMenu = null
    options.onClose?.()
  }
  return { menu, place }
}

/**
 * The quick actions at the right edge of a row or a card, shown on hover and on keyboard focus
 * (laid over it, so nothing moves): an icon for each status the task can move to, the most useful
 * first when they do not all fit (quick.ts), and "…" for the rest and the other actions. A click
 * there never opens the task.
 */
function quickActions(task: Task, room: number): HTMLElement {
  const current = currentStatus(task, state.statuses).id
  const inProgress = defaultSendStatus(state.statuses)?.id ?? null
  // ▷ (In Progress) opens the send menu for a task that can be sent; for a closed task or one a
  // bot has, it moves the task there as it always did.
  const send = inProgress !== null && opensSendMenu(task) ? inProgress : null
  const { shown, more } = quickStatuses(state.statuses, current, room, send)
  const stop = (e: Event) => e.stopPropagation()
  return h(
    'div',
    { class: 'quick', onclick: stop, ondblclick: stop },
    shown.map((def) =>
      def.id === send
        ? h(
            'button',
            {
              class: cx('quick-button send', `c-${def.color}`),
              title: 'Send to a bot or a project…',
              'aria-label': `Send ${task.title} to a bot or a project`,
              'aria-haspopup': 'menu',
              'data-status': def.id,
              'data-send': '',
              onclick: (e: Event) => {
                e.stopPropagation()
                openSendMenu(task, e.currentTarget as HTMLElement)
              }
            },
            icon('play', 14)
          )
        : h(
            'button',
            {
              class: cx('quick-button', `c-${def.color}`),
              title: def.name,
              'aria-label': `Move ${task.title} to ${def.name}`,
              'data-status': def.id,
              onclick: (e: Event) => {
                e.stopPropagation()
                void moveTo(task, def.id, true)
              }
            },
            icon(quickIcon(def, inProgress), 14)
          )
    ),
    h(
      'button',
      {
        class: 'quick-button more',
        title: 'More',
        'aria-label': `More for ${task.title}`,
        'aria-haspopup': 'menu',
        onclick: (e: Event) => {
          e.stopPropagation()
          openMoreMenu(task, e.currentTarget as HTMLElement, more)
        }
      },
      icon('more', 14)
    )
  )
}

/** "…" on a row or a card: the statuses its icons leave out, then open, send, merge. */
function openMoreMenu(task: Task, anchor: HTMLElement, more: readonly StatusDef[]): void {
  const item = (label: string, action: () => void, lead: Node | null = null) =>
    h(
      'button',
      {
        class: 'menu-item',
        role: 'menuitem',
        onclick: (e: Event) => {
          e.stopPropagation()
          closeMenu?.()
          action()
        }
      },
      lead,
      label
    )
  const open = !isClosed(task)
  const items = [
    item('Open', () => select(task.id)),
    ...more.map((def) => item(`Move to ${def.name}`, () => void moveTo(task, def.id, true), h('span', { class: cx('dot', `c-${def.color}`) }))),
    open
      ? item('Send to a bot…', () => {
          select(task.id)
          void openSend(task)
        })
      : null,
    open && task.project
      ? item('Send to the project…', () => {
          select(task.id)
          void openToProject(task)
        })
      : null,
    task.merged_into ? null : item('Merge…', () => openMerge([...new Set([task.id, ...state.picked])], task.id)),
    item(state.picked.includes(task.id) ? 'Unpick' : 'Pick for a merge', () => togglePick(task))
  ].filter((x): x is HTMLButtonElement => x !== null)
  openMenu(anchor, `More for ${task.title}`, items)
}

/** ▷ on a row or a card: the bots (the one Send would pick first, then the others) and the
 *  projects (the task's own first, then the others); one click sends. Work in chooses how a
 *  project works on it: a new worktree, or a new branch in its checkout, where each project is
 *  listed once per base branch it has (main, dev). The bots, the branches and what was chosen
 *  last come from the worker a moment after the menu opens. */
function openSendMenu(task: Task, anchor: HTMLElement): void {
  const then = defaultSendStatus(state.statuses)
  const label = (text: string) => h('div', { class: 'menu-label', 'aria-hidden': 'true' }, text)
  const hint = (text: string) => h('div', { class: 'menu-hint' }, text)
  const choice = (lead: 'bot' | 'branch', name: string, note: string, title: string, action: () => void, disabled = false, key = `${lead === 'bot' ? 'bot' : 'project'}:${name}`) =>
    h(
      'button',
      {
        class: 'menu-item',
        role: 'menuitem',
        title,
        disabled,
        'data-send-to': key,
        onclick: (e: Event) => {
          e.stopPropagation()
          closeMenu?.()
          focusTask(task.id)
          action()
        }
      },
      icon(lead, 14),
      h('span', { class: 'menu-name' }, name),
      note ? h('span', { class: 'menu-note' }, note) : null
    )
  const bots = h('div', { class: 'menu-group', role: 'group', 'aria-label': 'Bots' }, label('Bots'), hint('Asking Orca for its bots…'))
  const projects = projectChoices(state.orca, task.project)
  let places: Record<string, ProjectPlace> | null = null
  let mode: ProjectMode = 'worktree'
  let modeChosen = false
  const projectGroup = h('div', { class: 'menu-group', role: 'group', 'aria-label': 'Projects' })
  const how = (value: ProjectMode, name: string) =>
    h(
      'button',
      {
        class: cx('menu-item', mode === value && 'current'),
        role: 'menuitemradio',
        'aria-checked': String(mode === value),
        'data-send-mode': value,
        onclick: (e: Event) => {
          e.stopPropagation()
          mode = value
          modeChosen = true
          fillProjects()
          menu.querySelector<HTMLElement>(`[data-send-mode="${value}"]`)?.focus()
        }
      },
      h('span', { class: 'menu-mark' }, mode === value ? '●' : '○'),
      h('span', { class: 'menu-name' }, name)
    )
  const projectRows = (p: { name: string; own: boolean }): HTMLElement[] => {
    const own = p.own ? 'this project' : ''
    // Before the places come, Work in shows a new worktree without knowing what was chosen last:
    // a click then leaves the mode to the worker, which takes the one remembered.
    if (mode === 'worktree') return [choice('branch', p.name, own, `Start a coding agent on this task in a new workspace (a Git worktree) of ${p.name}`, () => void menuSendToProject(task, p.name, places || modeChosen ? 'worktree' : undefined, ''))]
    const place = places?.[p.name]
    if (!place) return [choice('branch', p.name, places ? 'not available' : 'reading its branches…', '', () => undefined, true)]
    if (place.unavailable) return [choice('branch', p.name, !place.checkout ? 'no checkout in Orca' : 'no main or dev', place.unavailable, () => undefined, true)]
    const bases = [place.base, ...place.bases.filter((b) => b !== place.base)]
    return bases.map((base) =>
      choice('branch', p.name, [own, `off ${base}`].filter(Boolean).join(' · '), `Start a coding agent on this task in ${p.name}'s checkout (${place.checkout}), on a new branch off ${base}`, () => void menuSendToProject(task, p.name, 'branch', base), false, `project:${p.name}@${base}`)
    )
  }
  const fillProjects = () => {
    if (projects.length === 0) return projectGroup.replaceChildren(label('Projects'), hint('No Git projects in Orca to start a workspace in.'))
    // Work in after the projects, so the arrows go from the bots straight to the projects.
    projectGroup.replaceChildren(label('Projects'), ...projects.flatMap(projectRows), hint('Work in'), how('worktree', 'A new worktree'), how('branch', 'A new branch in its checkout'))
  }
  fillProjects()
  const footer = then
    ? [
        h('div', { class: 'menu-sep', role: 'separator' }),
        h(
          'button',
          {
            class: 'menu-item',
            role: 'menuitem',
            'data-send-to': 'none',
            onclick: (e: Event) => {
              e.stopPropagation()
              closeMenu?.()
              focusTask(task.id)
              void moveTo(task, then.id)
            }
          },
          h('span', { class: cx('dot', `c-${then.color}`) }),
          h('span', { class: 'menu-name' }, `Only move to ${then.name}`)
        )
      ]
    : []
  const { menu, place } = openMenu(anchor, `Send ${task.title} to`, [bots, projectGroup, ...footer], { className: 'send-menu', back: () => focusTask(task.id), focusMenu: true })
  const fill = (...items: HTMLElement[]) => {
    if (!menu.isConnected) return
    bots.replaceChildren(label('Bots'), ...items)
    place()
    if (document.activeElement === menu) menuItems(menu)[0]?.focus()
  }
  if (projects.length > 0)
    request('tasks.projectPlaces', { id: task.id }).then(
      (answer) => {
        if (!menu.isConnected) return
        places = answer.places
        const own = projects.find((p) => p.own)
        if (!modeChosen && own) mode = places[own.name]?.mode ?? 'worktree'
        const focused = (document.activeElement as HTMLElement | null)?.dataset
        fillProjects()
        place()
        // The rows were drawn again: the keyboard stays where it was (a project's first row).
        const row = focused?.sendTo?.split('@')[0]
        const again = Array.from(menu.querySelectorAll<HTMLElement>('[data-send-mode], [data-send-to]')).find((el) => (focused?.sendMode ? el.dataset.sendMode === focused.sendMode : row?.startsWith('project:') && el.dataset.sendTo?.split('@')[0] === row))
        again?.focus()
      },
      () => {
        places = {}
        if (menu.isConnected) fillProjects()
      }
    )
  request('tasks.bots', { id: task.id }).then(
    (offer) => {
      const list = botChoices(offer)
      if (offer.error) fill(hint(offer.error))
      else if (list.length === 0) fill(hint('No bots on this computer. Make one in Orca first.'))
      else fill(...list.map((b) => choice('bot', b.name, b.note, b.paused ? `${b.name} is paused` : `Hand the task to ${b.name} in its Home Chat`, () => void menuSendToBot(task, offer, b.name), b.paused)))
    },
    (error: unknown) => fill(hint(message(error)))
  )
}

/** Lets a row or a card be dragged to a status (a list group or a board column) and to a place in
 *  it: before the row or card under the pointer, or at the end. */
function dragTask(el: HTMLElement, task: Task): void {
  let ghost: ReturnType<typeof ghostOf> | null = null
  let target: { status: string; before: string | null } | null = null
  const scroll = autoScroll(() => [els.main, ...Array.from(els.main.querySelectorAll<HTMLElement>('.column-body, .board'))])
  const clear = () => {
    els.main.querySelectorAll('.drop, .insert-before, .insert-after').forEach((x) => x.classList.remove('drop', 'insert-before', 'insert-after'))
  }
  const end = () => {
    scroll.stop()
    ghost?.remove()
    ghost = null
    clear()
    el.classList.remove('dragging')
    document.body.classList.remove('dragging-task')
    dragging = null
    dragActive = false
  }
  pointerDrag(el, {
    onStart: (x, y) => {
      closeMenu?.()
      dragging = task.id
      dragActive = true
      el.classList.add('dragging')
      document.body.classList.add('dragging-task')
      ghost = ghostOf(el, x, y)
    },
    onMove: (x, y) => {
      ghost?.move(x, y)
      scroll.at(x, y)
      clear()
      target = null
      const zone = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-drop-status]')
      if (!zone) return
      const status = zone.dataset.dropStatus as string
      const items = Array.from(zone.querySelectorAll<HTMLElement>('[data-id]')).filter((x2) => x2.dataset.id !== task.id)
      const at = insertionIndex(
        y,
        items.map((x2) => x2.getBoundingClientRect())
      )
      const before = items[at]?.dataset.id ?? null
      // Into a closed group, by its header: at the top.
      const closedGroup = zone.classList.contains('closed')
      const first = closedGroup ? (orderSection(state.tasks.filter((t) => currentStatus(t, state.statuses).id === status))[0]?.id ?? null) : null
      target = { status, before: closedGroup ? (first === task.id ? null : first) : before }
      zone.classList.add('drop')
      // In smart order a drop only changes the status, so no line shows where it would land.
      if (!closedGroup && sortMode() !== 'smart') {
        if (items[at]) items[at].classList.add('insert-before')
        else items.at(-1)?.classList.add('insert-after')
      }
    },
    onDrop: () => {
      const where = target
      end()
      if (where) void dropTask(task, where.status, where.before)
      else if (renderLater) render(true)
    },
    onCancel: () => {
      end()
      if (renderLater) render(true)
    }
  })
}

function renderBoard(): HTMLElement {
  const groups = bySection(scoped())
  return h(
    'div',
    { class: 'board' },
    visibleSections().map((def) => {
      const id = def.id
      const list = groups[id] ?? []
      const limit = state.limits[id] ?? FIRST
      return h(
        'div',
        { class: 'column', 'data-section': id, 'data-drop-status': id },
        h('div', { class: 'column-head' }, h('span', { class: cx('dot', `c-${def.color}`) }), h('span', { class: 'column-name', title: def.name }, def.name), h('span', { class: 'count' }, String(list.length))),
        h(
          'div',
          { class: 'column-body' },
          list.length === 0 ? h('div', { class: 'hint', style: { padding: '4px 2px' } }, emptyText(def)) : list.slice(0, limit).map((task) => card(task)),
          list.length > limit ? h('button', { class: 'btn ghost sm', onclick: () => ((state.limits[id] = limit + MORE), render()) }, `Show ${Math.min(list.length - limit, MORE)} more`) : null
        )
      )
    })
  )
}

function card(task: Task): HTMLElement {
  const el = h(
    'div',
    {
      class: cx('card', isClosed(task) && 'done', state.selected === task.id && 'selected', state.cursor === task.id && 'cursor', state.picked.includes(task.id) && 'picked', menuTask === task.id && 'menu-open'),
      tabindex: '0',
      'data-id': task.id,
      title: 'Drag to another column, or to another place in this one. Cmd- or Shift-click to pick it for a merge',
      onclick: (e: MouseEvent) => (e.metaKey || e.ctrlKey || e.shiftKey ? togglePick(task) : select(task.id))
    },
    h('div', { class: 'card-top' }, tick(task), h('span', { class: 'card-title' }, task.title), statusButton(task)),
    chips(task, true),
    quickActions(task, QUICK_ROOM.card)
  )
  dragTask(el, task)
  return el
}

/** The sidebar's notes for agents: the CLI, a few commands, and where the data is. */
function forAgents(): HTMLElement {
  const where = state.paths
  const cli = where?.cli ?? 'orca-tasks'
  return h(
    'details',
    { class: 'agents' },
    h('summary', null, 'For agents'),
    h('div', { class: 'hint' }, 'Agents read and write this list from the shell. Command:'),
    h('code', null, cli),
    h(
      'pre',
      null,
      [
        'orca-tasks list --view today --json',
        'orca-tasks add "Reply to Alice" --due fri@15:30 \\',
        '  --source chat:msg_1 --dedupe --json',
        'orca-tasks done <id> --json',
        'orca-tasks hold <id> --on "Bob\'s review"',
        'orca-tasks edit <id> --state "In Progress"',
        'orca-tasks statuses --json',
        'orca-tasks send <id> --to Orca --type question \\',
        '  --note "Check progress" --chat last'
      ].join('\n')
    ),
    where ? h('div', { class: 'hint' }, 'Data') : null,
    where ? h('code', null, where.data) : null,
    where ? h('div', { class: 'hint' }, 'Inbox (append one line per task: - [ ] text !high @project #tag due:YYYY-MM-DD)') : null,
    where ? h('code', null, where.inbox) : null
  )
}

// ---- Details ----

function renderDetails(force: boolean): void {
  if (state.merge) {
    els.body.className = 'body with-details'
    const key = `merge|${JSON.stringify(state.merge)}|${state.tasks.length}`
    if (!force && key === state.detailsKey) return
    state.detailsKey = key
    mountInto(els.details, mergeBox(state.merge))
    return
  }
  const task = selectedTask()
  els.body.className = cx('body', task && 'with-details')
  if (!task) {
    state.detailsKey = ''
    mountInto(els.details)
    return
  }
  const key = `${task.id}|${task.updated_at}|${JSON.stringify(state.bots[task.id] ?? null)}|${JSON.stringify(state.workspaces[task.id] ?? null)}|${JSON.stringify(state.send)}|${JSON.stringify(state.toProject)}|${JSON.stringify(state.merge)}|${state.tasks.length}`
  // Leave the pane alone while the person types in it, unless the task itself changed.
  const typing = els.details.contains(document.activeElement) && document.activeElement !== els.details
  if (!force && (key === state.detailsKey || (typing && state.detailsKey.startsWith(`${task.id}|${task.updated_at}|`)))) return
  state.detailsKey = key
  mountInto(els.details, details(task))
}

function details(task: Task): HTMLElement {
  const def = currentStatus(task, state.statuses)
  const title = h('textarea', {
    class: 'pane-title',
    rows: '1',
    'aria-label': 'Title',
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        ;(e.target as HTMLTextAreaElement).blur()
      }
    },
    onblur: (e: Event) => {
      const value = (e.target as HTMLTextAreaElement).value.replace(/\s+/g, ' ').trim()
      if (value && value !== task.title) void patch(task, { title: value })
    }
  })
  title.value = task.title
  requestAnimationFrame(() => {
    title.style.height = 'auto'
    title.style.height = `${title.scrollHeight}px`
  })
  return h(
    'div',
    { class: 'pane' },
    h(
      'div',
      { class: 'pane-head' },
      tick(task),
      title,
      h('button', { class: 'btn ghost sm icon-only', 'aria-label': 'Close details', title: 'Close (Esc)', onclick: () => select(null) }, icon('close'))
    ),
    h('div', { class: 'meta-line' }, statusButton(task), def.name, task.waiting_on ? `· waiting on ${task.waiting_on}` : null),
    fields(task),
    task.merged_into ? mergedNote(task) : null,
    notesBlock(task),
    botBlock(task),
    projectBlock(task),
    footer(task)
  )
}

function fields(task: Task): HTMLElement {
  const date = h('input', {
    class: 'input',
    type: 'date',
    'aria-label': 'Due day',
    value: task.due ?? '',
    min: task.start ?? undefined,
    onchange: (e: Event) => {
      const day = (e.target as HTMLInputElement).value
      // Only a real day (not year 0002 while it is typed); empty clears it.
      if (day === '' || isDay(day)) void patch(task, datePatch('due', day || null, task))
    }
  })
  const time = h('input', {
    class: 'input',
    type: 'time',
    'aria-label': 'Due time',
    value: task.due_time ?? '',
    disabled: !task.due,
    onchange: (e: Event) => void patch(task, { due_time: (e.target as HTMLInputElement).value || null })
  })
  const startDate = h('input', {
    class: 'input',
    type: 'date',
    'aria-label': 'Start day',
    value: task.start ?? '',
    max: task.due ?? undefined,
    onchange: (e: Event) => {
      const day = (e.target as HTMLInputElement).value
      if (day === '' || isDay(day)) void patch(task, datePatch('start', day || null, task))
    }
  })
  const startTime = h('input', {
    class: 'input',
    type: 'time',
    'aria-label': 'Start time',
    value: task.start_time ?? '',
    disabled: !task.start,
    onchange: (e: Event) => void patch(task, { start_time: (e.target as HTMLInputElement).value || null })
  })
  const status = h(
    'select',
    { class: 'select', 'aria-label': 'Status', onchange: (e: Event) => void moveTo(task, (e.target as HTMLSelectElement).value) },
    state.statuses.map((s) => h('option', { value: s.id }, `${s.name}${s.closed ? ' (closed)' : ''}`))
  )
  status.value = currentStatus(task, state.statuses).id
  const priority = h(
    'select',
    { class: 'select', 'aria-label': 'Priority', onchange: (e: Event) => void patch(task, { priority: (e.target as HTMLSelectElement).value as Priority }) },
    PRIORITIES.map((p) => h('option', { value: p }, p === 'none' ? 'No priority' : p[0].toUpperCase() + p.slice(1)))
  )
  priority.value = task.priority
  const names = new Set<string>(state.orca.filter((p) => !p.hidden).map((p) => p.name))
  for (const t of state.tasks) if (t.project) names.add(t.project)
  const project = h(
    'select',
    {
      class: 'select',
      'aria-label': 'Project',
      onchange: (e: Event) => {
        const value = (e.target as HTMLSelectElement).value
        void patch(task, { project: value === '' ? null : value })
      }
    },
    h('option', { value: '' }, 'No project'),
    [...names].sort((a, b) => Number(isOrca(b)) - Number(isOrca(a)) || a.localeCompare(b)).map((name) => h('option', { value: name }, isOrca(name) ? `◆ ${name}` : `@${name}`))
  )
  project.value = task.project ?? ''
  const tags = h('input', {
    class: 'input wide',
    'aria-label': 'Tags',
    placeholder: 'space separated',
    value: task.tags.map((t) => `#${t}`).join(' '),
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
    },
    onblur: (e: Event) => {
      const next = (e.target as HTMLInputElement).value
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#/, ''))
        .filter((t) => t !== '')
      if (next.join(' ') !== task.tags.join(' ')) void patch(task, { tags: next })
    }
  })
  const hold = isClosed(task)
    ? null
    : task.held_at
      ? h('input', {
          class: 'input wide',
          'aria-label': 'Waiting on',
          placeholder: 'Who or what it waits on',
          value: task.waiting_on ?? '',
          onkeydown: (e: KeyboardEvent) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          },
          onblur: (e: Event) => {
            const value = (e.target as HTMLInputElement).value.trim()
            if (value !== (task.waiting_on ?? '')) void patch(task, { waiting_on: value })
          }
        })
      : null
  return h(
    'div',
    { class: 'fields' },
    h('span', { class: 'label' }, 'Status'),
    h('div', { class: 'field' }, status),
    h('span', { class: 'label' }, 'Start'),
    h(
      'div',
      { class: 'field' },
      startDate,
      startTime,
      task.start ? h('button', { class: 'btn ghost sm icon-only', 'aria-label': 'Clear the start', title: 'Clear the start', onclick: () => void patch(task, datePatch('start', null, task)) }, icon('close', 12)) : null
    ),
    h('span', { class: 'label' }, 'Due'),
    h(
      'div',
      { class: 'field' },
      date,
      time,
      task.due ? h('button', { class: 'btn ghost sm icon-only', 'aria-label': 'Clear the due day', title: 'Clear the due day', onclick: () => void patch(task, datePatch('due', null, task)) }, icon('close', 12)) : null,
      isOverdue(task, state.today, nowTime()) ? h('span', { class: 'chip overdue' }, 'overdue') : null
    ),
    h('span', { class: 'label' }, 'Priority'),
    h('div', { class: 'field' }, priority),
    h('span', { class: 'label' }, 'Project'),
    h(
      'div',
      { class: 'field' },
      project,
      task.project && isOrca(task.project)
        ? h('button', { class: 'btn ghost sm icon-only', 'aria-label': `Open ${task.project} in Orca`, title: 'Open in Orca', onclick: () => void act(() => request('tasks.openProject', { name: task.project ?? '' })) }, icon('external'))
        : null
    ),
    h('span', { class: 'label' }, 'Tags'),
    h('div', { class: 'field' }, tags),
    hold ? h('span', { class: 'label' }, 'Waiting on') : null,
    hold ? h('div', { class: 'field' }, hold) : null
  )
}

function notesBlock(task: Task): HTMLElement {
  const list = checklist(task.notes)
  const notes = h('textarea', {
    class: 'textarea',
    'aria-label': 'Notes',
    placeholder: 'Notes. A line like "- [ ] a step" becomes a checklist item. Saved when you leave the field (Cmd/Ctrl+Enter, Esc).',
    onblur: (e: Event) => {
      const value = (e.target as HTMLTextAreaElement).value
      if (value !== task.notes) void patch(task, { notes: value })
    }
  })
  notes.value = task.notes
  return h(
    'div',
    { class: 'block' },
    list.total > 0
      ? h(
          'div',
          { class: 'block' },
          h('div', { class: 'section-label' }, icon('checklist', 12), `Checklist ${list.done}/${list.total}`),
          h('div', { class: 'progress' }, h('div', { style: { width: `${Math.round((list.done / list.total) * 100)}%` } })),
          list.items.map((item) =>
            h(
              'label',
              { class: cx('check-item', item.done && 'on') },
              h('input', { type: 'checkbox', checked: item.done, onchange: (e: Event) => void patch(task, { notes: setChecklistItem(task.notes, item.line, (e.target as HTMLInputElement).checked) }) }),
              h('span', null, item.text)
            )
          )
        )
      : null,
    h('div', { class: 'section-label' }, 'Notes'),
    notes
  )
}

function botBlock(task: Task): HTMLElement | null {
  const handoff = task.handoffs.at(-1) ?? null
  const active = activeHandoff(task)
  const status = state.bots[task.id]
  const form = state.send?.taskId === task.id ? state.send : null
  const when = (iso: string) => `${dayLabel(localDay(new Date(iso)), state.today)} ${localTime(new Date(iso))}`
  if (!handoff && isClosed(task)) return null
  const history = handoff
    ? h(
        'div',
        { class: 'block' },
        h('div', { class: 'meta-line' }, icon('bot', 12), `${handoff.bot} · ${handoff.type === 'handoff' ? '' : `${handoff.type} · `}${handoff.chat === 'new' ? 'new chat' : handoff.chat === 'home' ? 'Home Chat' : 'earlier chat'} · sent ${when(handoff.sent_at)}${handoff.returned_at ? ` · taken back ${when(handoff.returned_at)}` : ''}`),
        active && status ? h('div', { class: 'meta-line' }, `Chat: ${status.state}`, status.error ? h('span', { title: status.error }, '(could not read it)') : null) : null,
        active && status?.reply ? h('div', { class: 'reply' }, status.reply) : null,
        handoff.chat_id ? h('div', { class: 'meta-line' }, 'chat', h('code', null, handoff.chat_id)) : null,
        task.handoffs.length > 1 ? h('div', { class: 'meta-line' }, `Sent ${task.handoffs.length} times: ${task.handoffs.map((x) => x.bot).join(', ')}`) : null,
        active
          ? h(
              'div',
              { class: 'field' },
              handoff.chat_id ? h('button', { class: 'btn sm', onclick: () => void act(() => request('tasks.botStatus', { id: task.id })) }, icon('refresh', 12), 'Check the bot') : null,
              h('button', { class: 'btn ghost sm', onclick: () => void act(() => request('tasks.takeBack', { id: task.id }), 'Taken back from the bot.') }, 'Take back')
            )
          : null
      )
    : null
  const sendForm = form ? sendBox(task, form) : null
  return h(
    'div',
    { class: 'block' },
    h('div', { class: 'section-label' }, icon('bot', 12), 'Bot'),
    history,
    sendForm,
    !form && !isClosed(task) ? h('div', null, h('button', { class: 'btn sm', onclick: () => void openSend(task) }, icon('bot', 12), active ? 'Send again…' : 'Send to a bot…')) : null
  )
}

/** A merged task: where it went. */
function mergedNote(task: Task): HTMLElement {
  const keeper = state.tasks.find((t) => t.id === task.merged_into)
  return h(
    'div',
    { class: 'notice', style: { margin: '0' } },
    icon('merge', 12),
    h('span', { style: { flex: '1' } }, keeper ? `Merged into "${keeper.title}".` : `Merged into ${task.merged_into}.`),
    keeper ? h('button', { class: 'btn sm', onclick: () => select(keeper.id) }, 'Show it') : null
  )
}

function agentName(agent: ProjectAgent): string {
  return agent === 'codex' ? 'Codex' : 'Claude Code'
}

/** Sending the task to its project: a coding agent in a new workspace or on a new branch in its
 *  checkout, and what it is doing. */
function projectBlock(task: Task): HTMLElement | null {
  const sent = lastWorkspace(task)
  const form = state.toProject?.taskId === task.id ? state.toProject : null
  if (!sent && (isClosed(task) || !task.project)) return null
  const when = (iso: string) => `${dayLabel(localDay(new Date(iso)), state.today)} ${localTime(new Date(iso))}`
  const status = state.workspaces[task.id]
  const history = sent
    ? h(
        'div',
        { class: 'block' },
        h('div', { class: 'meta-line' }, icon('branch', 12), `${sent.mode === 'branch' ? `${sent.branch} off ${sent.base} in ${sent.workspace_name}` : sent.workspace_name} · ${sent.agent} · sent ${when(sent.sent_at)}`),
        !isClosed(task) ? h('div', { class: 'meta-line' }, `Agent: ${workspaceStatusWords(status)}`, status?.error ? h('span', { title: status.error }, '(could not read it)') : null) : null,
        (task.workspaces?.length ?? 0) > 1 ? h('div', { class: 'meta-line' }, `Sent to the project ${task.workspaces?.length} times`) : null,
        h(
          'div',
          { class: 'field' },
          status?.state !== 'gone' ? h('button', { class: 'btn sm', onclick: () => void act(() => request('tasks.openWorkspace', { id: task.id })) }, icon('external', 12), 'Open the workspace') : null,
          !isClosed(task) ? h('button', { class: 'btn ghost sm', onclick: () => void act(() => request('tasks.workspaceStatus', { id: task.id })) }, icon('refresh', 12), 'Check') : null
        )
      )
    : null
  return h(
    'div',
    { class: 'block' },
    h('div', { class: 'section-label' }, icon('branch', 12), 'Project workspace'),
    history,
    form ? projectBox(task, form) : null,
    !form && !isClosed(task) && task.project
      ? h('div', null, h('button', { class: 'btn sm', title: `Start a coding agent on this task in ${task.project}: in a new worktree, or on a new branch in its checkout`, onclick: () => void openToProject(task) }, icon('branch', 12), sent ? 'Send to the project again…' : 'Send to the project…'))
      : null
  )
}

function projectBox(task: Task, form: ProjectSendForm): HTMLElement {
  const offer = form.offer
  const change = (fields: Partial<ProjectSendForm>) => {
    Object.assign(form, fields)
    render(true)
  }
  const agent = h(
    'select',
    { class: 'select', 'aria-label': 'Agent', onchange: (e: Event) => change({ agent: (e.target as HTMLSelectElement).value as ProjectAgent }) },
    (offer?.agents ?? ['claude', 'codex']).map((a) => h('option', { value: a }, agentName(a)))
  )
  agent.value = form.agent
  const then = h(
    'select',
    { class: 'select', 'aria-label': 'Then', onchange: (e: Event) => change({ state: (e.target as HTMLSelectElement).value }) },
    [['', 'Leave the status as it is'], ...state.statuses.filter((s) => !s.closed).map((s): [string, string] => [s.id, s.kind === 'hold' ? `Move to ${s.name}, waiting on the agent` : `Move to ${s.name}`])].map(([v, text]) => h('option', { value: v }, text))
  )
  then.value = form.state
  const place = offer?.place ?? null
  const branchWhy = place?.unavailable ?? null
  const where = h(
    'select',
    { class: 'select', 'aria-label': 'Work in', onchange: (e: Event) => change({ mode: (e.target as HTMLSelectElement).value as ProjectMode }) },
    h('option', { value: 'worktree' }, 'A new worktree'),
    h('option', { value: 'branch', disabled: branchWhy !== null }, branchWhy ? `A new branch in its checkout (${branchWhy})` : 'A new branch in its checkout')
  )
  where.value = form.mode
  const base = h(
    'select',
    { class: 'select', 'aria-label': 'Base branch', onchange: (e: Event) => change({ base: (e.target as HTMLSelectElement).value }) },
    (place?.bases ?? []).map((b) => h('option', { value: b }, b))
  )
  base.value = form.base
  const inPlace = form.mode === 'branch' && place !== null
  const note = h('input', {
    class: 'input wide',
    'aria-label': 'Instruction for the agent',
    placeholder: 'Instruction above the task (optional): write a test first…',
    value: form.note,
    oninput: (e: Event) => {
      form.note = (e.target as HTMLInputElement).value
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') void sendToProject()
    }
  })
  const ready = offer && offer.project && !offer.error && !offer.access
  return h(
    'div',
    { class: 'bot-box' },
    !offer && !form.error ? h('div', { class: 'hint' }, 'Looking up the project…') : null,
    ready
      ? h(
          'div',
          { class: 'fields' },
          h('span', { class: 'label' }, 'Project'),
          h('div', { class: 'field' }, h('span', null, `◆ ${offer.project}`)),
          h('span', { class: 'label' }, 'Agent'),
          h('div', { class: 'field' }, agent),
          h('span', { class: 'label' }, 'Work in'),
          h('div', { class: 'field' }, where),
          inPlace ? h('span', { class: 'label' }, 'Base') : null,
          inPlace ? h('div', { class: 'field' }, base) : null,
          h('span', { class: 'label' }, 'Then'),
          h('div', { class: 'field' }, then)
        )
      : null,
    ready ? note : null,
    ready ? h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: form.notes, onchange: (e: Event) => change({ notes: (e.target as HTMLInputElement).checked }) }), 'Include the notes') : null,
    ready ? h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: form.open, onchange: (e: Event) => change({ open: (e.target as HTMLInputElement).checked }) }), 'Show the workspace in Orca') : null,
    ready
      ? h(
          'div',
          { class: 'hint' },
          inPlace
            ? `${agentName(form.agent)} starts in ${offer.project}'s checkout (${place.checkout}), told to check it has no uncommitted changes (and stop if it has), then start a new branch off ${form.base} and work there. Its first prompt is the task: the title, due, priority, tags, source${form.notes ? ', notes' : ''} and your instruction.${place.basesRead ? '' : ` Orca could not read ${offer.project}'s branches from here; the agent stops if ${form.base} is missing.`}`
            : `A new workspace (a Git worktree and branch of ${offer.project}) starts with ${agentName(form.agent)}, whose first prompt is the task: the title, due, priority, tags, source${form.notes ? ', notes' : ''} and your instruction.`
        )
      : null,
    form.error ? h('div', { class: 'notice error', style: { margin: '0' } }, form.error) : null,
    h(
      'div',
      { class: 'field' },
      h('button', { class: 'btn primary sm', disabled: form.busy || !ready, title: offer?.project ? `Send to ${offer.project}, in ${placeWords(form.mode, form.base)}` : undefined, onclick: () => void sendToProject() }, icon('branch', 12), form.busy ? 'Starting…' : `Send to ${offer?.project ?? 'the project'}`),
      h('button', { class: 'btn ghost sm', onclick: () => ((state.toProject = null), render(true)) }, 'Cancel')
    )
  )
}

/** The merge confirm step: which task to keep, and the due day, priority and created date it gets. */
function mergeBox(form: MergeForm): HTMLElement {
  const tasks = form.ids.map((id) => state.tasks.find((t) => t.id === id)).filter((t): t is Task => t !== undefined)
  const keeper = tasks.find((t) => t.id === form.keep) ?? tasks[0]
  const others = tasks.filter((t) => t.id !== keeper?.id)
  const change = (fields: Partial<MergeForm>) => {
    Object.assign(form, fields)
    render(true)
  }
  const select = (aria: string, value: string, options: [string, string][], onchange: (value: string) => void) => {
    const el = h('select', { class: 'select', 'aria-label': aria, onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value) }, options.map(([v, text]) => h('option', { value: v }, text)))
    el.value = value
    return el
  }
  const dueText = (due: { due: string; due_time: string | null } | null) => (due ? `${dayLabel(due.due, state.today)}${due.due_time ? ` ${due.due_time}` : ''}` : 'No due day')
  const defaults = keeper ? mergeDefaults(keeper, others) : null
  const dues = new Map<string, string>()
  for (const t of tasks) if (t.due) dues.set(dueKey({ due: t.due, due_time: t.due_time }), dueText({ due: t.due, due_time: t.due_time }))
  const addable = state.tasks
    .filter((t) => !form.ids.includes(t.id) && !t.merged_into)
    .sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)) || Number((b.project ?? '') === (keeper?.project ?? '')) - Number((a.project ?? '') === (keeper?.project ?? '')) || a.title.localeCompare(b.title))
  const add = h(
    'select',
    { class: 'select', 'aria-label': 'Add a task to merge', onchange: (e: Event) => {
        const id = (e.target as HTMLSelectElement).value
        if (id) change({ ids: [...form.ids, id] })
      } },
    h('option', { value: '' }, 'Add a task to merge…'),
    addable.slice(0, 200).map((t) => h('option', { value: t.id }, `${t.title}${t.project ? ` @${t.project}` : ''}${isClosed(t) ? ` (${t.state_name})` : ''}`))
  )
  add.value = ''
  return h(
    'div',
    { class: 'pane merge' },
    h('div', { class: 'pane-head' }, icon('merge', 14), h('strong', { style: { flex: '1' } }, `Merge ${tasks.length} tasks`), h('button', { class: 'btn ghost sm icon-only', 'aria-label': 'Close', onclick: () => ((state.merge = null), render(true)) }, icon('close'))),
    h('div', { class: 'hint' }, 'The kept task keeps its title and status, and gets the others\' notes (each under "Merged from …"), sources, tags and bot and workspace history. The others move to Cancelled and point to it.'),
    h(
      'div',
      { class: 'merge-list' },
      tasks.map((t) =>
        h(
          'label',
          { class: cx('check-line', t.id === keeper?.id && 'on') },
          h('input', { type: 'radio', name: 'merge-keep', checked: t.id === keeper?.id, onchange: () => change({ keep: t.id }) }),
          h('span', { style: { flex: '1' } }, t.title, h('span', { class: 'hint' }, ` ${t.id}${t.source ? ` · ${t.source}` : ''} · ${t.state_name}`)),
          tasks.length > 2 ? h('button', { class: 'btn ghost sm icon-only', 'aria-label': `Leave out ${t.title}`, onclick: (e: Event) => {
                e.preventDefault()
                const ids = form.ids.filter((id) => id !== t.id)
                change({ ids, keep: form.keep === t.id ? ids[0] : form.keep })
              } }, icon('close', 12)) : null
        )
      )
    ),
    add,
    h(
      'div',
      { class: 'fields' },
      h('span', { class: 'label' }, 'Due'),
      h('div', { class: 'field' }, select('Due', form.due, [['earliest', `Earliest: ${dueText(defaults?.due ?? earliestDue(tasks))}`], ['keep', `The kept task's: ${dueText(keeper?.due ? { due: keeper.due, due_time: keeper.due_time } : null)}`], ...[...dues.entries()], ['none', 'No due day']], (due) => change({ due }))),
      h('span', { class: 'label' }, 'Priority'),
      h('div', { class: 'field' }, select('Priority', form.priority, [['highest', `Highest: ${defaults?.priority ?? highestPriority(tasks)}`], ['keep', `The kept task's: ${keeper?.priority ?? 'none'}`], ...PRIORITIES.map((p): [string, string] => [p, p === 'none' ? 'No priority' : p[0].toUpperCase() + p.slice(1)])], (priority) => change({ priority: priority as PriorityChoice }))),
      h('span', { class: 'label' }, 'Created'),
      h('div', { class: 'field' }, select('Created', form.created, [['earliest', `Earliest: ${defaults ? dayLabel(localDay(new Date(defaults.created_at)), state.today) : ''}`], ['keep', "The kept task's"]], (created) => change({ created: created as CreatedChoice })))
    ),
    form.error ? h('div', { class: 'notice error', style: { margin: '0' } }, form.error) : null,
    h(
      'div',
      { class: 'field' },
      h('button', { class: 'btn primary sm', disabled: form.busy || others.length === 0, onclick: () => void merge() }, icon('merge', 12), form.busy ? 'Merging…' : `Merge into "${keeper?.title ?? ''}"`),
      h('button', { class: 'btn ghost sm', onclick: () => ((state.merge = null), render(true)) }, 'Cancel')
    )
  )
}

function sendBox(task: Task, form: SendForm): HTMLElement {
  const offer = form.offer
  const earlier = offer?.lastChat ?? lastChat(task)
  const label = (name: string) => (offer && name === offer.project ? `${name} (this project's bot)` : offer && name === offer.main ? `${name} (main bot)` : name)
  const select = (aria: string, value: string, options: [string, string, boolean?][], onchange: (value: string) => void) => {
    const el = h(
      'select',
      { class: 'select', 'aria-label': aria, onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value) },
      options.map(([v, text, disabled]) => h('option', { value: v, disabled: disabled === true }, text))
    )
    el.value = value
    return el
  }
  const change = (fields: Partial<SendForm>) => {
    Object.assign(form, fields)
    // A status message cannot start a new chat; "the chat it had before" needs one.
    form.chat = settleBotForm(form, Boolean(earlier)).chat
    render(true)
  }
  const botSelect = offer ? select('Bot', form.bot, offer.bots.map((b) => [b.name, label(b.name), b.paused]), (bot) => change({ bot })) : null
  const type = select(
    'Kind',
    form.type,
    [
      ['handoff', 'Handoff: the bot owns the job'],
      ['question', 'Question: just answer'],
      ['status', 'Status: for its information']
    ],
    (value) => change({ type: value as SendType })
  )
  const chats: [string, string][] = [
    ['home', "The bot's Home Chat"],
    ...(form.type === 'status' ? [] : [['new', 'A new chat of its own'] as [string, string]]),
    ...(earlier ? [['last', 'The chat it had before'] as [string, string]] : [])
  ]
  const chat = select('Chat', form.chat, chats, (value) => change({ chat: value === 'home' || value === 'last' ? value : 'new' }))
  const then = select(
    'Then',
    form.state,
    [['', 'Leave the status as it is'], ...state.statuses.filter((s) => !s.closed).map((s): [string, string] => [s.id, s.kind === 'hold' ? `Move to ${s.name}, waiting on ${form.bot || 'the bot'}` : `Move to ${s.name}`])],
    (value) => change({ state: value })
  )
  const note = h('input', {
    class: 'input wide',
    'aria-label': 'Instruction for the bot',
    placeholder: 'Instruction above the task (optional): check progress…',
    value: form.note,
    oninput: (e: Event) => {
      form.note = (e.target as HTMLInputElement).value
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') void send()
    }
  })
  const notes = h(
    'label',
    { class: 'check-line' },
    h('input', { type: 'checkbox', checked: form.notes, onchange: (e: Event) => change({ notes: (e.target as HTMLInputElement).checked }) }),
    'Include the notes'
  )
  const where = form.chat === 'new' ? 'in a new chat' : form.chat === 'home' ? 'in its Home Chat' : 'in the chat it had before'
  const what = form.type === 'question' ? 'is asked' : form.type === 'status' ? 'is told (no reply expected)' : 'gets the task'
  const after = form.state ? ` Then the task moves to ${statusOf(form.state)?.name ?? form.state}.` : ''
  const ready = offer && offer.bots.length > 0
  return h(
    'div',
    { class: 'bot-box' },
    !offer && !form.error ? h('div', { class: 'hint' }, 'Asking Orca for its bots…') : null,
    offer && offer.bots.length === 0 && !form.error ? h('div', { class: 'hint' }, 'No bots on this computer. Make one in Orca first.') : null,
    ready
      ? h(
          'div',
          { class: 'fields' },
          h('span', { class: 'label' }, 'Send to'),
          h('div', { class: 'field' }, botSelect),
          h('span', { class: 'label' }, 'As'),
          h('div', { class: 'field' }, type),
          h('span', { class: 'label' }, 'Chat'),
          h('div', { class: 'field' }, chat),
          h('span', { class: 'label' }, 'Then'),
          h('div', { class: 'field' }, then)
        )
      : null,
    ready ? note : null,
    ready ? notes : null,
    ready ? h('div', { class: 'hint' }, `${form.bot || 'The bot'} ${what} ${where}: the title, due, project, tags, source${form.notes ? ' and notes' : ''}.${after}`) : null,
    form.error ? h('div', { class: 'notice error', style: { margin: '0' } }, form.error) : null,
    h(
      'div',
      { class: 'field' },
      h('button', { class: 'btn primary sm', disabled: form.busy || !form.bot, onclick: () => void send() }, icon('bot', 12), form.busy ? 'Sending…' : form.bot ? `Send to ${form.bot}` : 'Send'),
      h(
        'button',
        {
          class: 'btn ghost sm',
          onclick: () => {
            state.send = null
            render(true)
          }
        },
        'Cancel'
      )
    )
  )
}

// ---- Statuses (settings) ----

/** Lets a status be dragged by its grip to another place in the order. */
function dragStatus(rowEl: HTMLElement, grip: HTMLElement, def: StatusDef, index: number): void {
  let ghost: ReturnType<typeof ghostOf> | null = null
  let to = index
  const clear = () => els.main.querySelectorAll('.insert-before, .insert-after').forEach((x) => x.classList.remove('insert-before', 'insert-after'))
  const end = () => {
    ghost?.remove()
    ghost = null
    clear()
    rowEl.classList.remove('dragging')
    document.body.classList.remove('dragging-task')
    dragActive = false
  }
  pointerDrag(grip, {
    canStart: () => true,
    onStart: (x, y) => {
      dragActive = true
      rowEl.classList.add('dragging')
      document.body.classList.add('dragging-task')
      ghost = ghostOf(rowEl, x, y)
    },
    onMove: (x, y) => {
      ghost?.move(x, y)
      clear()
      const rows = Array.from(els.main.querySelectorAll<HTMLElement>('.status-row'))
      const before = insertionIndex(
        y,
        rows.map((r) => r.getBoundingClientRect())
      )
      to = moveIndex(index, before)
      if (to === index) return
      if (rows[before]) rows[before].classList.add('insert-before')
      else rows.at(-1)?.classList.add('insert-after')
    },
    onDrop: () => {
      end()
      if (to !== index) {
        // Shown in the new order at once; the worker's answer confirms it.
        const list = state.statuses.filter((s) => s.id !== def.id)
        list.splice(to, 0, def)
        state.statuses = list
        render()
        void editStatuses({ op: 'move', id: def.id, index: to })
      } else if (renderLater) render()
    },
    onCancel: () => {
      end()
      if (renderLater) render()
    }
  })
}

function renderStatuses(): HTMLElement {
  const counts = groupByStatus(state.tasks, state.statuses)
  const kindSelect = (value: StatusKind, aria: string, onchange: (kind: StatusKind) => void) => {
    const el = h(
      'select',
      { class: 'select', 'aria-label': aria, onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value as StatusKind) },
      STATUS_KINDS.map((k) => h('option', { value: k }, KIND_LABELS[k]))
    )
    el.value = value
    return el
  }
  const colorSelect = (value: StatusColor, aria: string, onchange: (color: StatusColor) => void) => {
    const el = h(
      'select',
      { class: 'select', 'aria-label': aria, onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value as StatusColor) },
      STATUS_COLORS.map((c) => h('option', { value: c }, c[0].toUpperCase() + c.slice(1)))
    )
    el.value = value
    return el
  }
  const rows = state.statuses.map((def, index) => {
    const name = h('input', {
      class: 'input',
      'aria-label': `Name of ${def.name}`,
      value: def.name,
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') {
          ;(e.target as HTMLInputElement).value = def.name
          ;(e.target as HTMLInputElement).blur()
        }
      },
      onblur: (e: Event) => {
        const value = (e.target as HTMLInputElement).value.trim()
        if (value && value !== def.name) void editStatuses({ op: 'update', id: def.id, name: value })
      }
    })
    const n = (counts[def.id] ?? []).length
    const others = state.statuses.filter((s) => s.id !== def.id)
    const moveTo = others.find((s) => s.kind === def.kind) ?? firstOfKind(others, 'open')
    const grip = h('span', { class: 'grip', title: 'Drag to put this status somewhere else in the order' }, icon('grip', 14))
    const rowEl = h(
      'div',
      { class: 'status-row', 'data-status-row': def.id },
      grip,
      h('span', { class: cx('dot', `c-${def.color}`) }),
      name,
      colorSelect(def.color, `Colour of ${def.name}`, (color) => void editStatuses({ op: 'update', id: def.id, color })),
      kindSelect(def.kind, `Kind of ${def.name}`, (kind) => void editStatuses({ op: 'update', id: def.id, kind })),
      h(
        'span',
        { class: 'actions' },
        h('span', { class: 'count', title: 'Tasks in it' }, String(n)),
        h('button', { class: 'btn ghost sm icon-only', 'aria-label': `Move ${def.name} up`, title: 'Move up', disabled: index === 0, onclick: () => void editStatuses({ op: 'move', id: def.id, index: index - 1 }) }, icon('chevronUp')),
        h('button', { class: 'btn ghost sm icon-only', 'aria-label': `Move ${def.name} down`, title: 'Move down', disabled: index === state.statuses.length - 1, onclick: () => void editStatuses({ op: 'move', id: def.id, index: index + 1 }) }, icon('chevron')),
        h(
          'button',
          {
            class: 'btn ghost sm icon-only danger',
            'aria-label': `Delete ${def.name}`,
            title: n ? `Delete; its ${n} task${n === 1 ? '' : 's'} move to ${moveTo?.name ?? 'another status'}` : 'Delete',
            onclick: () => void editStatuses({ op: 'remove', id: def.id })
          },
          icon('trash', 13)
        )
      )
    )
    dragStatus(rowEl, grip, def, index)
    return rowEl
  })
  const form = state.newStatus
  const add = () => {
    const name = form.name.trim()
    if (!name) return
    const firstClosed = state.statuses.findIndex((s) => s.closed)
    const index = form.kind === 'done' || form.kind === 'cancelled' || firstClosed === -1 ? state.statuses.length : firstClosed
    state.newStatus = { ...form, name: '' }
    void editStatuses({ op: 'add', name, kind: form.kind, color: form.color, index })
  }
  const newName = h('input', {
    class: 'input',
    'aria-label': 'New status',
    placeholder: 'New status: Review, Blocked…',
    value: form.name,
    oninput: (e: Event) => {
      form.name = (e.target as HTMLInputElement).value
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') add()
    }
  })
  return h(
    'div',
    { class: 'statuses' },
    h('h2', null, 'Statuses'),
    h('div', { class: 'hint' }, 'The sidebar sections and the board columns, in this order. Open statuses are work to do (an on-hold one waits on someone else and is never overdue); closed ones are done or cancelled. Agents see the same list: orca-tasks statuses.'),
    h('div', null, rows),
    h(
      'div',
      { class: 'status-add' },
      newName,
      colorSelect(form.color, 'Colour of the new status', (color) => (form.color = color)),
      kindSelect(form.kind, 'Kind of the new status', (kind) => (form.kind = kind)),
      h('button', { class: 'btn sm', onclick: add }, icon('plus', 12), 'Add')
    ),
    h('div', { class: 'hint' }, 'Deleting a status moves its tasks to the first other status of the same kind (else the first open one). At least one open, one on-hold and one done status stay.'),
    h('h2', null, 'Reminders'),
    h(
      'label',
      { class: 'check-line' },
      h('input', {
        type: 'checkbox',
        'aria-label': 'Start reminders',
        checked: state.startReminders !== false,
        disabled: state.startReminders === null,
        onchange: (e: Event) => void setStartReminders((e.target as HTMLInputElement).checked)
      }),
      'Remind me when a task\'s start day comes ("Ready to start")'
    ),
    h('div', { class: 'hint' }, 'At its start time, or at the reminder time on its start day. Due reminders and the reminder time are in Orca\'s Settings → Plugins → Agent Tasks.'),
    h(
      'div',
      null,
      h(
        'button',
        {
          class: 'btn sm',
          onclick: () => {
            state.settings = false
            render()
          }
        },
        'Back to the tasks'
      )
    )
  )
}

function footer(task: Task): HTMLElement {
  const source = task.source
  const sourceEl = source
    ? /^https?:\/\//.test(source)
      ? h(
          'a',
          {
            class: 'link',
            href: source,
            onclick: (e: Event) => {
              e.preventDefault()
              void orca.shell?.openExternal(source)
            }
          },
          source.length > 80 ? `${source.slice(0, 79)}…` : source
        )
      : h('code', null, source)
    : null
  return h(
    'div',
    { class: 'block' },
    sourceEl ? h('div', { class: 'meta-line' }, icon('link', 12), 'Source', sourceEl) : null,
    h('div', { class: 'meta-line' }, 'id', h('code', null, task.id), `added ${dayLabel(localDay(new Date(task.created_at)), state.today)}`, doneDay(task) ? `· ${task.done_at ? 'done' : 'closed'} ${dayLabel(doneDay(task) as string, state.today)}` : null),
    h(
      'div',
      { class: 'field' },
      isClosed(task)
        ? null
        : task.held_at
          ? h('button', { class: 'btn sm', onclick: () => void patch(task, { waiting_on: null }) }, icon('play', 12), 'Take off hold')
          : h('button', { class: 'btn sm', onclick: () => void patch(task, { waiting_on: '' }) }, icon('pause', 12), 'Put on hold'),
      task.merged_into ? null : h('button', { class: 'btn sm', title: 'Fold another task into this one, or this one into another', onclick: () => openMerge([...new Set([task.id, ...state.picked])], task.id) }, icon('merge', 12), 'Merge…'),
      h('span', { class: 'spacer' }),
      h(
        'button',
        {
          class: 'btn ghost sm danger',
          onclick: () => {
            state.selected = null
            void act(() => request('tasks.delete', { id: task.id }), `Deleted "${task.title}".`)
          }
        },
        icon('trash', 12),
        'Delete'
      )
    )
  )
}

// ---- Keyboard ----
// The rules are in keys.ts; this applies them. Keys typed in a field are the field's, except Esc
// (leave it; a details field saves as it is left) and Cmd/Ctrl+Enter (save, or send a form).

function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

function keyTarget(el: HTMLElement | null): KeyTarget {
  if (!el || el === document.body || el === document.documentElement) return 'page'
  if (typingIn(el)) return 'field'
  if (el.dataset.id && els.main.contains(el)) return 'task'
  if (el.closest('button, a, summary, label')) return 'button'
  return 'page'
}

function fieldPlace(el: HTMLElement): FieldPlace {
  if (el === els.quick || el === els.search) return 'box'
  if (el.closest('.bot-box')) return 'form'
  if (els.details.contains(el)) return 'details'
  return 'other'
}

// ---- Triage with AI ----

/** The status Triage with AI suggests changes for: the first open one (To Do). */
function triageTarget(): StatusDef {
  return firstOfKind(state.statuses, 'open')
}

let stampCache: { tasks: Task[]; stamps: ReadonlyMap<string, string> } | null = null

/** Each task's updated_at by id, worked out once per task list. */
function taskStamps(): ReadonlyMap<string, string> {
  if (stampCache?.tasks !== state.tasks) stampCache = { tasks: state.tasks, stamps: stampsOf(state.tasks) }
  return stampCache.stamps
}

/** The last run's rows still waiting, while its review is not shown. */
function waitingCount(): number {
  const last = state.lastTriage
  return !state.aiTriage && last ? waitingRows(last, taskStamps()).length : 0
}

/** The Triage with AI button in the top area: "Review (N waiting)" while the last run has rows
 *  waiting (a count beside the icon in the sidebar), else a run. */
function renderAiButton(): void {
  const waiting = waitingCount()
  const def = triageTarget()
  const label = waiting ? `Review (${waiting} waiting)` : 'Triage with AI'
  els.aiButton.className = cx('btn sm triage-ai', SIDEBAR && 'icon-only', state.aiTriage && 'on', waiting > 0 && 'waiting')
  els.aiButton.title = waiting
    ? `Triage with AI: ${waiting} suggestion${waiting === 1 ? '' : 's'} of the last run still wait for you.`
    : `Triage with AI: ask Claude Code which open tasks look like duplicates, and what to set (priority, start, due, status) on the ${def.name} tasks. Nothing changes until you accept.`
  els.aiButton.setAttribute('aria-label', waiting ? `Triage with AI: review, ${waiting} waiting` : 'Triage with AI')
  mountInto(els.aiButton, icon('sparkles', 13), SIDEBAR ? (waiting ? h('span', { class: 'triage-count' }, String(waiting)) : null) : label)
}

/** The Triage with AI button: the review shown closes (as Close), a run going goes on; the last
 *  run's review comes back while rows of it wait; else a run starts. */
function aiPressed(): void {
  // A run going is stopped only by Cancel (or Esc): the button leaves it alone.
  if (state.aiTriage?.busy) return
  if (state.aiTriage) {
    closeTriage()
    render()
  } else if (waitingCount() && state.lastTriage) {
    keepReview(openReview(state.lastTriage), { open: true })
  } else void startTriage(triageTarget())
}

/** How long the panel waits: Claude Code's 3 minutes (and a little) per batch. */
function triageWaitMs(view: TriageView): number {
  // The run's own batches when the worker said (a run followed after coming back), and never
  // fewer than the tasks shown would need; one batch more for a run already going.
  return (Math.max(1, view.batches, Math.ceil(view.count / BATCH_SIZE)) + (view.joined ? 1 : 0)) * AGENT_WAIT_MS
}

/** A view of a run going in the worker. */
function busyView(status: string, started: number, batch = 0, batches?: number): TriageView {
  const count = state.tasks.filter((t) => t.state === status && !t.merged_into).length
  return { status, count, busy: true, batch, batches: batches || Math.ceil(count / BATCH_SIZE), started, error: null, errorCode: null, result: null, working: false }
}

/** Asks the worker to run Claude Code over the status's tasks and shows the review. */
async function startTriage(def: StatusDef): Promise<void> {
  if (state.aiTriage?.busy) return
  closeMenu?.()
  state.help = false
  state.settings = false
  await followTriage(busyView(def.id, Date.now()), false)
}

/**
 * Shows a run while it goes and then its review. `join`: the run was started before (this panel
 * came back while it went), so the worker answers it, or the run it kept if it ended meanwhile,
 * and never starts another. While it runs, a local clock shows the time taken; with more than one
 * batch, the worker is asked which one it is on every few seconds.
 */
async function followTriage(view: TriageView, join: boolean): Promise<void> {
  state.aiTriage = view
  render()
  let ticks = 0
  const clock = setInterval(() => {
    if (state.aiTriage !== view || !view.busy) return clearInterval(clock)
    ticks += 1
    if (view.batches > 1 && ticks % 5 === 0) {
      request('tasks.triageState').then(
        ({ running }) => (running ? Object.assign(view, { batch: running.batch }) : undefined),
        () => undefined
      )
    }
    updateTriageProgress(view)
  }, 1000)
  try {
    view.joined = join
    const result = join ? await request('tasks.awaitTriage', undefined, { timeoutMs: triageWaitMs(view) }) : await request('tasks.suggestTriage', { state: view.status }, { timeoutMs: triageWaitMs(view) })
    Object.assign(view, { busy: false, result: shown(result) })
  } catch (error) {
    const code = String((error as { code?: unknown })?.code ?? '')
    Object.assign(view, { busy: false, error: message(error), errorCode: code })
    // Cancelled (here, or on another surface following the same run): nothing to show.
    if (code === 'cancelled' && state.aiTriage === view) {
      state.aiTriage = null
      state.notice = { text: 'Triage with AI was cancelled. Nothing changed.', error: false }
      render()
    }
  }
  clearInterval(clock)
  // Closed (or cancelled) while it ran: nothing to show.
  if (state.aiTriage === view) render()
}

/** The run as the review shows it (its review open), kept as the last run. */
function shown(result: TriageResult): TriageResult {
  result.review = { ...reviewOf(result), open: true }
  state.lastTriage = result
  return result
}

/** Shows a kept run's review as the person left it. */
function openReview(result: TriageResult): TriageView {
  closeMenu?.()
  state.settings = false
  const view: TriageView = { status: result.status.id, count: result.considered, busy: false, batch: 0, batches: result.batches, started: Date.now(), error: null, errorCode: null, result: shown(result), working: false }
  state.aiTriage = view
  render()
  return view
}

/**
 * When the panel comes back (shown again, reloaded, or opened in another place): a run still going
 * in the worker shows its progress, then its review; a run kept with its review shown and rows
 * still waiting reopens as it was left. A closed review, or one with nothing waiting, does not.
 */
async function restoreTriage(): Promise<void> {
  let answer: { running: { state: string; batch: number; batches: number; started: string } | null; last: TriageResult | null }
  try {
    answer = await request('tasks.triageState')
  } catch {
    return
  }
  state.lastTriage = answer.last
  if (state.aiTriage) return render()
  const { running, last } = answer
  if (running) return followTriage(busyView(running.state || triageTarget().id, Date.parse(running.started) || Date.now(), running.batch, running.batches), true)
  if (last && reviewOf(last).open && waitingRows(last, taskStamps()).length > 0) return void openReview(last)
  render()
}

/**
 * Another surface (the sidebar, the board), the CLI or the worker changed the run going or the run
 * kept: the review shown takes the worker's decisions (a row being edited here stays so while it
 * waits), a run made after it replaces it, and the To Do header counts what waits.
 */
async function triageChanged(): Promise<void> {
  let answer: { running: unknown; last: TriageResult | null }
  try {
    answer = await request('tasks.triageState')
  } catch {
    return
  }
  const { last } = answer
  state.lastTriage = last
  const view = state.aiTriage
  // A run this panel followed and stopped waiting for (it took longer than the panel waits): once
  // the worker keeps it, it shows here.
  if (view?.joined && view.errorCode === 'timeout' && !answer.running && last && reviewOf(last).open) return void openReview(last)
  if (view?.result && last && view.result.run !== last.run) {
    // A run made after the one shown (on another surface or with the CLI) replaces it: accepting
    // from the one shown would take over that run's undo.
    if (reviewOf(last).open) return void openReview(last)
    state.aiTriage = null
    state.notice = { text: 'Triage with AI ran again elsewhere; its review replaced this one. The Triage with AI button shows it.', error: false }
  } else if (view?.result && last) {
    // The rows as decided anywhere; a row being edited here stays open while it still waits. The
    // review stays shown here even when another surface closed it.
    const review = reviewOf(last)
    for (const [id, row] of Object.entries(reviewIn(view).rows)) if (row === 'editing' && (review.rows[id] ?? 'pending') === 'pending') review.rows[id] = row
    view.result.review = { ...review, open: true }
    state.lastTriage = view.result
  }
  render()
}

/** The review of the view shown (its run's decisions). */
function reviewIn(view: TriageView): TriageReview {
  return (view.result as TriageResult).review as TriageReview
}

/** Changes the review shown and has the worker keep the change beside the run, for when the
 *  panel comes back and for the other surfaces. */
function keepReview(view: TriageView, patch: ReviewPatch): void {
  const result = view.result
  if (!result) return
  result.review = patchReview(reviewIn(view), patch)
  void request('tasks.triageReview', { run: result.run, patch }).catch(() => undefined)
}

/** Sets a row's state, keeps it, and redraws. */
function setRow(view: TriageView, id: string, row: TriageRowState): void {
  keepReview(view, { rows: { [id]: row } })
  render()
}

/** Skips a row (by its key), or restores a skipped one: an action of the review's history (⌘Z),
 *  named after `what`. */
function skipRow(view: TriageView, key: string, skip: boolean, what: string): void {
  keepReview(view, skipPatch(reviewIn(view), key, skip, `${skip ? 'Skip' : 'Restore'} on ${what}`))
  render()
}

/** The platform's undo chord, as the key hints write it. */
const UNDO_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z'
const REDO_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⇧⌘Z' : 'Ctrl+Shift+Z'

/** ⌘Z (`undo`) or ⇧⌘Z (`redo`) in the review: the worker takes back the last action of the
 *  run's history, or takes again what ⌘Z took back; the notice says which, with the other. */
async function stepReview(view: TriageView, step: 'undo' | 'redo'): Promise<void> {
  const result = view.result
  if (!result || view.working) return
  view.working = true
  render()
  try {
    if (step === 'undo') {
      const answer = await request('tasks.undoTriageStep', { run: result.run })
      if (answer.review) result.review = { ...answer.review, open: true }
      const n = answer.kept.length
      const kept = n ? ` ${n === 1 ? 'Its task' : `${n} of its tasks`} could not be put back (${answer.kept.map((k) => k.reason).join('; ')}).` : ''
      state.notice = { text: `Undid: ${answer.action.label}.${kept}`, error: n > 0, step: 'redo', stepOf: answer.action.label }
    } else {
      const answer = await request('tasks.redoTriageStep', { run: result.run, runDate: result.run_date })
      if (answer.review) result.review = { ...answer.review, open: true }
      // Taken again when any of it applied (it is back in the history); the rest says why not.
      const taken = answer.review?.history?.at(-1)?.label === answer.action.label
      const why = answer.skipped.length ? ` ${answer.skipped.length} could not be redone: ${answer.skipped.map((k) => k.reason).join('; ')}.` : ''
      state.notice = taken ? { text: `Redid: ${answer.action.label}.${why}`, error: why !== '', step: 'undo', stepOf: answer.action.label } : { text: `Could not redo ${answer.action.label}:${why.replace(/^ \d+ could not be redone:/, '')}`, error: true }
    }
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  view.working = false
  render()
}

function elapsed(view: TriageView): string {
  const seconds = Math.max(0, Math.floor((Date.now() - view.started) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function progressText(view: TriageView): string {
  return `${view.batches > 1 ? `Batch ${Math.max(1, view.batch)} of ${view.batches} · ` : ''}${elapsed(view)}`
}

/** Updates the running line in place (no redraw). */
function updateTriageProgress(view: TriageView): void {
  const el = els.main.querySelector('.ai-triage .progress-time')
  if (el && view.busy) el.textContent = progressText(view)
}

/** Closes the review: a run still going is stopped (the notice says nothing changed); a run's
 *  review is kept closed, so it does not come back by itself. */
function closeTriage(): void {
  const view = state.aiTriage
  if (view?.busy) {
    void request('tasks.cancelTriage').catch(() => undefined)
    state.notice = { text: 'Triage with AI was cancelled. Nothing changed.', error: false }
  } else if (view?.result) {
    keepReview(view, { open: false })
  }
  state.aiTriage = null
}

/** The changes a row applies: as edited, else as suggested. */
function rowChanges(view: TriageView, s: TriageSuggestion): TriageChanges {
  return reviewIn(view).edits[s.id] ?? s.changes
}

/** A row to apply: its changes, Done, or Delete. */
type ApplyRow = { s: TriageSuggestion } & ChangeAct

/** ⌘Z (`undo`) or ⇧⌘Z (`redo`) on the list: the worker takes back the last change made from the
 *  status menu or quick triage, or takes it again, while its task is as that change left it; the
 *  notice says what, with the other. */
async function stepList(way: 'undo' | 'redo', expect?: string): Promise<void> {
  try {
    const { label, reason } = await request('tasks.stepList', { way, expect })
    state.notice = !label
      ? { text: `Nothing to ${way} on the list.`, error: false }
      : reason
        ? { text: `Could not ${way} ${label}: ${reason}, so it is left as it is.`, error: true }
        : { text: `${way === 'undo' ? 'Undid' : 'Redid'}: ${label}.`, error: false, listStep: way === 'undo' ? 'redo' : 'undo', listStepOf: label }
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  await load()
}

/** What Accept all shown is called in the review's history (also with one row shown). */
function acceptAllLabel(count: number): string {
  return `Accept all shown (${count} task${count === 1 ? '' : 's'})`
}

/** What an apply of one row is called in the review's history (and the undo notice). */
function applyLabel(view: TriageView, row: ApplyRow): string {
  const verb = 'delete' in row
    ? 'Delete'
    : 'done' in row
      ? 'Done'
      : 'progress' in row
        ? 'In Progress'
      : row.changes.state && row.s.close?.state === row.changes.state
        ? `Mark ${row.s.close.name}`
        : reviewIn(view).edits[row.s.id]
          ? 'Accept as edited'
          : 'Accept'
  return `${verb} on "${row.s.title}"`
}

/** Sends accepted rows to the worker in one write; marks each accepted, done, deleted or refused
 *  (with why). Rows stay where they are. The apply is one action of the review's history (⌘Z),
 *  named `label` (by default after its one row). */
async function acceptTriage(view: TriageView, rows: readonly ApplyRow[], label = rows.length === 1 ? applyLabel(view, rows[0]) : acceptAllLabel(rows.length)): Promise<void> {
  if (rows.length === 0) return
  await applyItems(view, rows.map(({ s, ...act }) => changeItem(s, act, reviewIn(view))), label)
}

/** Sends items of the review (rows' changes, Done, Delete, or a duplicate group) to the worker in
 *  one write, as one action of the history named `label`; marks each row as the worker answers. */
async function applyItems(view: TriageView, items: readonly TriageItem[], label: string): Promise<void> {
  const result = view.result
  if (!result || items.length === 0 || view.working) return
  const review = reviewIn(view)
  view.working = true
  render()
  try {
    const answer = await request('tasks.applyTriage', { run: result.run, runDate: result.run_date, items: [...items], label })
    // As the worker marks the run's review and its history (one rule for both), on the review as
    // it is once answered (a Restore may have come meanwhile).
    result.review = patchReview(reviewIn(view), appliedPatch(review, answer, items, label))
    state.notice = answer.skipped.length ? { text: `${answer.skipped.length} suggestion${answer.skipped.length === 1 ? '' : 's'} could not be applied; see the rows marked.`, error: true } : null
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  view.working = false
  // The worker keeps the same marks; tasks.changed brings the tasks; the rows show at once.
  render()
}

/** Puts back what the last accepted triage changed; its rows wait again. */
async function undoTriage(view: TriageView | null): Promise<void> {
  if (view) view.working = true
  try {
    const { restored, kept } = await request('tasks.undoTriage')
    // As the worker marks the run's review (one rule for both).
    if (view?.result) view.result.review = patchReview(reviewIn(view), markRestored(reviewIn(view), restored.map((t) => t.id), view.result.merges))
    state.notice = { text: `Put back ${restored.length} task${restored.length === 1 ? '' : 's'} as they were before Triage with AI.${kept.length ? ` ${kept.length} changed since and stayed as they are.` : ''}`, error: false }
  } catch (error) {
    state.notice = { text: message(error), error: true }
  }
  if (view) view.working = false
  render()
}

/** What a row changes, as before → after. */
function changeLines(s: TriageSuggestion, changes: TriageChanges): HTMLElement[] {
  const name = (id: string) => state.statuses.find((d) => d.id === id)?.name ?? id
  return changeRows(s, changes, name).map(changeLine)
}

/** One before → after line of a row. */
function changeLine(r: Pick<ChangeRow, 'label' | 'before' | 'after'> & { note?: string | null }): HTMLElement {
  return h('div', { class: 'change' }, h('span', { class: 'change-label' }, r.label), h('span', { class: 'before' }, r.before), h('span', { class: 'arrow', 'aria-label': 'to' }, '→'), h('strong', { class: 'after' }, r.after), r.note ? h('span', { class: 'hint' }, r.note) : null)
}

/** A row's badge: what was done with it, else whether it is stale or was refused. */
function rowBadge(rowState: TriageRowState, stale: boolean, failed: string | undefined, words: Partial<Record<TriageRowState, [string, string]>>): HTMLElement | null {
  const [badgeClass, badgeText] = words[rowState] ?? (stale ? ['', 'Changed since'] : failed ? ['error', 'Not applied'] : ['', ''])
  return badgeText ? h('span', { class: cx('row-badge', badgeClass) }, badgeText) : null
}

/** What a row's open editor holds: its draft, kept in the view so a redraw (a key, another panel's
 *  change) does not lose it; at first the row's changes. */
function draftOf(view: TriageView, s: TriageSuggestion): TriageChanges {
  view.drafts ??= {}
  return (view.drafts[s.id] ??= { ...rowChanges(view, s) })
}

/** Opens a row's editor. */
function editRow(view: TriageView, id: string): void {
  view.armed = null
  setRow(view, id, 'editing')
}

/** Leaves a row's editor: its draft is dropped and the row waits as before. */
function cancelEdit(view: TriageView, id: string): void {
  if (view.drafts) delete view.drafts[id]
  if (view.pickDrafts) delete view.pickDrafts[id]
  view.armed = null
  setRow(view, id, 'pending')
}

/** Accepts a row's editor as it is. Everything cleared skips the row; a start after the due says
 *  so and the editor stays. */
function saveEdit(view: TriageView, s: TriageSuggestion): void {
  const next = Object.fromEntries(Object.entries(draftOf(view, s)).filter(([, v]) => v !== undefined && v !== '')) as TriageChanges
  view.armed = null
  if (Object.keys(next).length === 0) {
    delete view.drafts?.[s.id]
    actOn(view, s, () => skipRow(view, s.id, true, `"${s.title}"`))
    return
  }
  const problem = startProblem({ start: next.start ?? s.before.start, due: next.due ?? s.before.due })
  if (problem) {
    state.notice = { text: `${problem[0].toUpperCase()}${problem.slice(1)}.`, error: true }
    render()
    return
  }
  delete view.drafts?.[s.id]
  keepReview(view, { edits: { [s.id]: next }, rows: { [s.id]: 'pending' } })
  actOn(view, s, () => void acceptTriage(view, [{ s, changes: next }]))
}

/** A quick-triage key in a row's editor (triage.ts's grammar): the draft changes at once. */
function editStep(view: TriageView, s: TriageSuggestion, step: TriageStep): void {
  const draft = draftOf(view, s)
  switch (step.kind) {
    case 'priority':
      draft.priority = step.priority
      break
    case 'arm':
      view.armed = step.field
      break
    case 'day': {
      const choice = dayChoices(state.today).find((c) => c.key === step.choice)
      if (choice) draft[step.field] = choice.day
      view.armed = null
      break
    }
    case 'clear':
      delete draft[step.field]
      view.armed = null
      break
    case 'pick': {
      view.armed = null
      render()
      openPicker(els.main.querySelector<HTMLInputElement>(`.triage-row[data-id="${CSS.escape(s.id)}"] .triage-edit input[data-field="${step.field}"]`))
      return
    }
  }
  render()
}

/** The fields to change a row's suggestion before accepting it, each with its key. */
function triageEditor(view: TriageView, s: TriageSuggestion): HTMLElement {
  const draft = draftOf(view, s)
  const was = rowChanges(view, s)
  const armed = view.focus === s.id ? (view.armed ?? null) : null
  const set = (field: 'priority' | DateField, value: string) => {
    if (value) Object.assign(draft, { [field]: value })
    else delete draft[field]
  }
  const priority = h(
    'select',
    { class: 'select', 'aria-label': 'Priority', onchange: (e: Event) => set('priority', (e.target as HTMLSelectElement).value) },
    h('option', { value: '' }, 'Leave as it is'),
    PRIORITIES.map((p) => h('option', { value: p, selected: draft.priority === p }, priorityLabel(p)))
  )
  priority.value = draft.priority ?? ''
  const date = (field: DateField) =>
    h(
      'label',
      { class: cx(armed === field && 'armed') },
      kbd(FIELD_KEYS[field]),
      field === 'start' ? 'Start' : 'Due',
      h('input', {
        class: 'input',
        type: 'date',
        'aria-label': field === 'start' ? 'Start' : 'Due',
        'data-field': field,
        value: draft[field] ?? '',
        onchange: (e: Event) => {
          // A date typed digit by digit passes through days that are not real: only a real day
          // (or none) is kept.
          const day = (e.target as HTMLInputElement).value
          if (day === '' || isDay(day)) set(field, day)
        }
      })
    )
  const check = (on: boolean, label: string, toggle: (on: boolean) => void) =>
    h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: on, onchange: (e: Event) => toggle((e.target as HTMLInputElement).checked) }), label)
  return h(
    'div',
    { class: 'triage-edit' },
    h('label', null, kbd('1 2 3 4 0'), 'Priority', priority),
    date('start'),
    date('due'),
    was.state
      ? check(draft.state !== undefined, `Move to ${state.statuses.find((d) => d.id === was.state)?.name ?? was.state}`, (on) => {
          if (on) Object.assign(draft, { state: was.state, ...(was.waiting_on ? { waiting_on: was.waiting_on } : {}) })
          else (delete draft.state, delete draft.waiting_on)
        })
      : null,
    was.project ? check(draft.project !== undefined, `Project ${was.project}`, (on) => (on ? (draft.project = was.project) : delete draft.project)) : null,
    armed
      ? h(
          'div',
          { class: 'triage-days', role: 'note' },
          h('span', null, `${armed === 'start' ? 'Start' : 'Due'}:`),
          dayChoices(state.today).map((c) => h('span', { class: 'triage-day', title: c.words }, kbd(c.key), dayWithWeekday(c.day))),
          h('span', { class: 'triage-day' }, kbd('p'), 'pick a day'),
          h('span', { class: 'triage-day', title: 'No change to this day: it stays as it is' }, kbd('0'), 'as it is')
        )
      : null,
    h(
      'div',
      { class: 'triage-actions' },
      h('button', { class: 'btn primary sm', disabled: view.working, onclick: () => saveEdit(view, s) }, 'Accept as edited', kbd('Enter')),
      h('button', { class: 'btn ghost sm', onclick: () => cancelEdit(view, s.id) }, 'Cancel', kbd('Esc'))
    )
  )
}

/** Acts on a row (accept, skip, done, delete): when it has the review's focus, the focus first
 *  moves on to the next row still waiting. */
function actOn(view: TriageView, s: { id: string }, act: () => void): void {
  const ids = view.focus === s.id ? reviewIds(view) : null
  const next = ids ? afterAct(ids.order, ids.waiting, s.id) : null
  if (next) setReviewFocus(view, next)
  // The action redraws; the focused row then takes the keyboard (render) and comes into view.
  act()
  if (next) showTask(next)
}

/** The review's rows by id, in its order: all of them, those that can still be acted on (waiting,
 *  skipped or being edited, unchanged since the run), and those waiting. */
function reviewIds(view: TriageView): { order: string[]; open: string[]; waiting: string[] } {
  const rows = view.result ? reviewRows(view.result) : []
  const review = reviewIn(view)
  const stamps = taskStamps()
  const keys = (keep: (row: ReviewRow) => boolean) => rows.filter(keep).map((row) => row.key)
  return { order: keys(() => true), open: keys((row) => !isSettled(review.rows[row.key]) && rowApplies(row, stamps, review)), waiting: keys((row) => rowWaiting(row, review, stamps)) }
}

/** The review's row of `key` (a task id, or a duplicate group's key), if any. */
function rowAt(view: TriageView, key: string | null | undefined): ReviewRow | undefined {
  return key && view.result ? reviewRows(view.result).find((row) => row.key === key) : undefined
}

/** Gives the review's focus to the row of `id` without a redraw (a click on its button goes on):
 *  its ring moves, and a date row armed elsewhere is let go. */
function setReviewFocus(view: TriageView, id: string): void {
  if (view.focus === id) return
  view.focus = id
  view.armed = null
  for (const row of Array.from(els.main.querySelectorAll<HTMLElement>('.ai-triage .triage-row'))) {
    row.classList.toggle('focused', row.dataset.id === id)
    row.tabIndex = row.dataset.id === id ? 0 : -1
  }
}

/** One task in the review: its changes as before → after, the reason, and Accept / Edit / Skip /
 *  Done / Delete, each with its key. */
function triageRow(view: TriageView, s: TriageSuggestion, first: boolean): HTMLElement {
  const review = reviewIn(view)
  const rowState = review.rows[s.id] ?? 'pending'
  const changes = rowChanges(view, s)
  const done = isSettled(rowState)
  const confirming = view.confirmDelete === s.id && !done && stillApplies(s, taskStamps(), review)
  // Its task changed after the run (by hand, an agent, another panel): the suggestion is stale.
  const stale = !done && !stillApplies(s, taskStamps(), review)
  const editing = rowState === 'editing' && !stale
  const closeDef = s.close ? state.statuses.find((d) => d.id === s.close?.state) : null
  const failed = review.failed[s.id]
  const badge = rowBadge(rowState, stale, failed, { deleted: ['deleted', 'Deleted'], accepted: ['ok', '✓ Accepted'], done: ['ok', '✓ Done'], started: ['ok', '✓ In Progress'], skipped: ['', 'Skipped'] })
  const focused = view.focus ? view.focus === s.id : first
  return h(
    'li',
    {
      class: cx('triage-row', rowState, failed && 'failed', stale && 'stale', view.focus === s.id && 'focused'),
      'data-id': s.id,
      tabindex: focused ? '0' : '-1',
      'aria-label': s.title,
      onfocusin: () => setReviewFocus(view, s.id)
    },
    h('div', { class: 'suggestion-title' }, h('strong', null, s.title), h('span', { class: 'row-meta' }, badge, h('span', { class: 'confidence', title: 'How sure Claude Code is' }, `${Math.round(s.confidence * 100)}%`))),
    editing ? triageEditor(view, s) : h('div', { class: 'changes' }, changeLines(s, changes)),
    s.close && !done && !stale
      ? s.close.kind === 'done'
        ? h('div', { class: 'triage-flag' }, `Suggests ${s.close.name}: press Done below if you agree.`)
        : h('div', { class: 'triage-flag' }, `Suggests ${s.close.name}: only if you confirm.`, h('button', { class: 'btn sm', disabled: view.working || !closeDef, title: `Move it to ${s.close.name}`, onclick: () => void acceptTriage(view, [{ s, changes: { ...changes, state: s.close?.state as string } }]) }, `Mark ${s.close.name}`))
      : null,
    s.delete_reason && !done && !stale
      ? h('div', { class: 'triage-flag' }, `Looks safe to delete: ${s.delete_reason.replace(/\.$/, '')}. Delete below if you agree.`)
      : null,
    h('div', { class: 'suggestion-reason' }, s.reason),
    stale ? h('div', { class: 'hint' }, 'This task changed after the run, so the suggestion is left as it is. Run again to ask afresh.') : failed && !done ? h('div', { class: 'hint error-text' }, failed) : null,
    confirming
      ? h(
          'div',
          { class: 'triage-confirm', role: 'alertdialog', 'aria-label': `Delete ${s.title}?` },
          h('span', null, `Delete "${s.title}"? Undo last triage puts it back.`),
          h('button', { class: 'btn danger sm', disabled: view.working, onclick: () => confirmDelete(view, s) }, 'Delete task', kbd('Enter')),
          h('button', { class: 'btn ghost sm', onclick: () => askDelete(view, null) }, 'Keep it', kbd('Esc'))
        )
      : editing || done || stale
      ? null
      : h(
          'div',
          { class: 'triage-actions' },
          Object.keys(changes).length ? h('button', { title: withKey('Accept', 'a'), class: 'btn sm', disabled: view.working, onclick: () => actOn(view, s, () => void acceptTriage(view, [{ s, changes }])) }, 'Accept', kbd('a')) : null,
          h('button', { title: withKey('Edit', 'e'), class: 'btn ghost sm', disabled: view.working, onclick: () => editRow(view, s.id) }, 'Edit', kbd('e')),
          rowState === 'skipped'
            ? h('button', { title: withKey('Restore', 's'), class: 'btn ghost sm', disabled: view.working, onclick: () => skipRow(view, s.id, false, `"${s.title}"`) }, 'Restore', kbd('s'))
            : h('button', { title: withKey('Skip', 's'), class: 'btn ghost sm', disabled: view.working, onclick: () => actOn(view, s, () => skipRow(view, s.id, true, `"${s.title}"`)) }, 'Skip', kbd('s')),
          h('button', { class: 'btn ghost sm done-task', disabled: view.working, title: withKey('Mark the task done; Undo last triage reopens it', 'x'), onclick: () => actOn(view, s, () => void acceptTriage(view, [{ s, done: true }])) }, 'Done', kbd('x')),
          canStart(s) ? h('button', { class: 'btn ghost sm start-task', disabled: view.working, title: withKey('Move the task to In Progress; Undo last triage puts it back', 'i'), onclick: () => actOn(view, s, () => void acceptTriage(view, [{ s, progress: true }])) }, 'In Progress', kbd('i')) : null,
          h('button', { class: 'btn ghost sm delete-task', disabled: view.working, title: withKey('Delete the task: asks once; Undo last triage puts it back', '⌫'), onclick: () => askDelete(view, s.id) }, 'Delete', kbd('⌫'))
        )
  )
}

/** Whether a row offers In Progress: there is an In Progress status and its task is open and not
 *  in it already. */
function canStart(s: TriageSuggestion): boolean {
  const target = startStatus(state.statuses)
  const task = state.tasks.find((t) => t.id === s.id)
  return Boolean(target && task && !isClosed(task) && task.state !== target.id)
}

/** A row of the review shown asks "Delete …?" and still can be deleted (it waits, its tasks are
 *  unchanged). */
function confirmingRow(): boolean {
  const view = state.aiTriage
  const row = view ? rowAt(view, view.confirmDelete) : undefined
  return Boolean(view && row && !isSettled(reviewIn(view).rows[row.key]) && rowApplies(row, taskStamps(), reviewIn(view)))
}

/** Asks once, in the row, before deleting its task (`id`), or stops asking (null). */
function askDelete(view: TriageView, id: string | null): void {
  view.confirmDelete = id
  render()
  if (id) els.main.querySelector<HTMLElement>(`.triage-row[data-id="${CSS.escape(id)}"] .triage-confirm .btn.danger`)?.focus()
}

/** Yes to the row asking "Delete …?": its task is deleted. */
function confirmDelete(view: TriageView, s: TriageSuggestion): void {
  view.confirmDelete = null
  actOn(view, s, () => void acceptTriage(view, [{ s, delete: true }]))
}

/** Asks before the whole run's action (Accept all shown, Undo last triage), when it can be done. */
function askRun(view: TriageView, question: RunQuestion): void {
  if (view.working || (question === 'accept-all' ? shownRows(view).length === 0 : !state.canUndoTriage)) return
  view.asking = question
  render()
  els.main.querySelector<HTMLElement>('.ai-triage .run-question .btn.primary')?.focus()
}

/** Yes to the whole run's question. */
function answerRun(view: TriageView): void {
  // An apply or undo still going: the question waits for it (its button is disabled meanwhile).
  if (view.working) return
  const question = view.asking
  view.asking = null
  if (question === 'accept-all') {
    const rows = shownRows(view)
    void acceptTriage(view, rows, acceptAllLabel(rows.length))
  }
  else if (question === 'undo') void undoTriage(view)
  else render()
}

/** No to the whole run's question: nothing changes. */
function keepRun(view: TriageView): void {
  view.asking = null
  render()
}

/** What a key of the review does (review-keys.ts), on the focused row or the whole run. */
function reviewStep(view: TriageView, step: ReviewStep): void {
  const result = view.result
  if (!result) return
  const ids = reviewIds(view)
  switch (step.kind) {
    case 'move': {
      const to = moveFocus(ids.order, ids.open, ids.waiting, view.focus ?? null, step.to)
      if (!to) return
      // The line saying how to start goes once a row is focused: a redraw then, else the ring moves.
      if (view.focus) setReviewFocus(view, to)
      else ((view.focus = to), render())
      showTask(to)
      return
    }
    case 'confirm':
      if (view.asking) answerRun(view)
      else if (!view.working && confirmingRow()) {
        const asking = rowAt(view, view.confirmDelete)
        if (asking?.kind === 'merge') confirmMergeDelete(view, asking.m)
        else if (asking) confirmDelete(view, asking.s)
      }
      return
    case 'run':
      if (view.asking === step.question) answerRun(view)
      else askRun(view, step.question)
      return
  }
  // The rest act on the focused row while it can still be acted on; review-keys.ts sends the
  // editor's keys only while it is open, and the row's own keys only while it is not.
  const row = rowAt(view, view.focus)
  if (!row || view.working || !ids.open.includes(row.key)) return
  if (row.kind === 'merge') return mergeStep(view, row.m, step)
  const s = row.s
  switch (step.kind) {
    case 'accept': {
      const changes = rowChanges(view, s)
      if (Object.keys(changes).length > 0) actOn(view, s, () => void acceptTriage(view, [{ s, changes }]))
      return
    }
    case 'edit':
      return editRow(view, s.id)
    case 'skip':
      if (reviewIn(view).rows[s.id] === 'skipped') skipRow(view, s.id, false, `"${s.title}"`)
      else actOn(view, s, () => skipRow(view, s.id, true, `"${s.title}"`))
      return
    case 'done':
      return actOn(view, s, () => void acceptTriage(view, [{ s, done: true }]))
    case 'progress':
      if (canStart(s)) actOn(view, s, () => void acceptTriage(view, [{ s, progress: true }]))
      return
    case 'delete':
      return askDelete(view, s.id)
    case 'change':
      return editStep(view, s, step.step)
    case 'save':
      return saveEdit(view, s)
  }
}

/** Where the review is, for its keys: null while it does not take them (running, an error,
 *  Statuses shown, or the focus in the details beside it). */
function reviewScreen(): ReviewScreen | null {
  const view = state.aiTriage
  if (!view?.result || view.busy || state.settings || els.details.contains(document.activeElement)) return null
  const row = rowAt(view, view.focus)
  const editing = row !== undefined && reviewIn(view).rows[row.key] === 'editing' && rowApplies(row, taskStamps(), reviewIn(view))
  return { focused: row !== undefined, editing, armed: editing && row.kind === 'change' ? (view.armed ?? null) : null, confirming: confirmingRow(), asking: view.asking ?? null }
}

/** The rows Accept all shown takes: waiting (not being edited), with something to change. */
function shownRows(view: TriageView): { s: TriageSuggestion; changes: TriageChanges }[] {
  if (!view.result) return []
  const review = reviewIn(view)
  return view.result.suggestions
    .filter((s) => isWaiting(s, review, taskStamps(), false))
    .map((s) => ({ s, changes: rowChanges(view, s) }))
    .filter((r) => Object.keys(r.changes).length > 0)
}

/** The whole run's question, in place of nothing: Accept all shown or Undo last triage. */
function runQuestion(view: TriageView, shown: number): HTMLElement | null {
  if (!view.asking) return null
  const all = view.asking === 'accept-all'
  return h(
    'div',
    { class: 'triage-confirm run-question', role: 'alertdialog', 'aria-label': all ? 'Accept all shown?' : 'Undo last triage?' },
    h('span', null, all ? `Accept all ${shown} shown? Each task changes as its row says.` : 'Undo last triage? Every task it changed, merged, marked done or deleted goes back as it was.'),
    h('button', { class: 'btn primary sm', disabled: view.working, onclick: () => answerRun(view) }, all ? `Accept ${shown}` : 'Undo', kbd('Enter')),
    h('button', { class: 'btn ghost sm', onclick: () => keepRun(view) }, all ? 'Keep them waiting' : 'Keep the changes', kbd('Esc'))
  )
}

/** The review, in place of the list or board: running, why there is no answer, or each task's
 *  suggestion to accept, edit, skip, mark done or delete. Rows keep their place. */
function renderTriageReview(view: TriageView): HTMLElement {
  const def = state.statuses.find((d) => d.id === view.status) ?? triageTarget()
  const shown = shownRows(view)
  const scope = `${def.name}, and duplicates among the open tasks`
  // The title (its scope under it) and Close, then the run's actions on a row of their own
  // (board.css), so the head reads at any width, from the sidebar to the board.
  const tools = [
    view.result?.review?.history?.length
      ? h('button', { class: 'btn ghost sm', disabled: view.working, title: `Undo ${view.result.review.history.at(-1)?.label}`, onclick: () => void stepReview(view, 'undo') }, 'Undo', kbd(UNDO_KEY))
      : null,
    view.result?.review?.redo?.length
      ? h('button', { class: 'btn ghost sm', disabled: view.working, title: `Redo ${view.result.review.redo.at(-1)?.label}`, onclick: () => void stepReview(view, 'redo') }, 'Redo', kbd(REDO_KEY))
      : null,
    state.canUndoTriage ? h('button', { class: 'btn ghost sm', disabled: view.working, title: 'Put back what the last accepted triage changed', onclick: () => void undoTriage(view) }, 'Undo last triage', view.result ? kbd('u') : null) : null,
    view.busy ? null : h('button', { class: 'btn ghost sm', disabled: view.working, title: 'Ask Claude Code again', onclick: () => void startTriage(def) }, 'Run again')
  ].filter((x) => x !== null)
  const head = h(
    'div',
    { class: 'triage-head' },
    h('div', { class: 'triage-title' }, h('h2', null, icon('sparkles', 14), 'Triage with AI'), h('span', { class: 'hint triage-scope', title: scope }, scope)),
    h('button', { class: 'btn ghost sm', onclick: () => (closeTriage(), render()) }, view.busy ? 'Cancel' : 'Close', kbd('Esc')),
    tools.length ? h('div', { class: 'triage-tools' }, tools) : null
  )
  let body: HTMLElement
  if (view.busy) {
    const count = view.count
    body = h(
      'div',
      { class: 'triage-busy', role: 'status' },
      h('span', { class: 'spinner', 'aria-hidden': 'true' }),
      h('div', null, h('div', null, `Asking Claude Code which open tasks look like duplicates, and about the ${count} task${count === 1 ? '' : 's'} in ${def.name}…`), h('div', { class: 'hint progress-time' }, progressText(view))),
      h('button', { class: 'btn sm', onclick: () => (closeTriage(), render()) }, 'Cancel')
    )
  } else if (view.error) {
    const hint =
      view.errorCode === 'unavailable'
        ? 'Claude Code is not available on this computer. Install it (npm install -g @anthropic-ai/claude-code), run claude once in a terminal to sign in, then try again.'
        : view.errorCode === 'timeout'
          ? 'Claude Code did not answer in time. Try again; from a terminal, orca-tasks suggest-triage --limit 20 asks about fewer tasks at a time.'
          : 'Nothing changed. Try again.'
    body = h('div', { class: 'notice error triage-error', role: 'alert' }, h('div', { style: { flex: '1' } }, h('strong', null, view.errorCode === 'unavailable' ? 'Claude Code is not available' : view.errorCode === 'timeout' ? 'Claude Code took too long' : 'No suggestions'), h('div', null, view.error), h('div', { class: 'hint' }, hint)), h('button', { class: 'btn sm', onclick: () => void startTriage(def) }, 'Try again'))
  } else {
    const result = view.result as TriageResult
    const merges = result.merges ?? []
    const accepted = Object.values(reviewIn(view).rows).filter((r) => r === 'accepted').length
    const dupes = merges.length ? `${merges.length} duplicate group${merges.length === 1 ? '' : 's'} · ` : ''
    const changes = result.considered === 0 ? `No tasks in ${def.name}` : result.suggestions.length === 0 ? `No suggested changes for the ${result.considered} tasks in ${def.name}` : `${result.suggestions.length} suggestion${result.suggestions.length === 1 ? '' : 's'} for ${result.considered} ${def.name} tasks`
    const summary = `${dupes}${changes} · ${accepted} accepted. Nothing changes until you accept.`
    const rows = merges.length + result.suggestions.length
    body = h(
      'div',
      null,
      h('div', { class: 'triage-bar' }, h('span', { class: 'triage-summary' }, summary), h('button', { class: 'btn primary sm', title: 'Every change row still waiting; never a merge, a done or a delete', disabled: shown.length === 0 || view.working, onclick: () => void acceptTriage(view, shown, acceptAllLabel(shown.length)) }, `Accept all shown (${shown.length})`, kbd('⇧A'))),
      runQuestion(view, shown.length),
      rows && !view.focus ? h('div', { class: 'hint triage-keys' }, 'Keys: ↓ or J picks a row, then A accept (on a duplicate row, merge), E edit, S skip, X done, I In Progress, ⌫ delete. ? lists them all.') : null,
      merges.length
        ? [
            h('div', { class: 'triage-section' }, 'Duplicates', h('span', { class: 'hint' }, 'among the open tasks · Merge folds the others into the one kept')),
            h('ol', { class: 'triage-list merges' }, merges.map((m, i) => mergeRow(view, m, i === 0)))
          ]
        : null,
      merges.length && result.suggestions.length ? h('div', { class: 'triage-section' }, 'Changes', h('span', { class: 'hint' }, `${def.name} tasks · priority, start, due, status, project`)) : null,
      h('ol', { class: 'triage-list' }, result.suggestions.map((s, i) => triageRow(view, s, i === 0 && merges.length === 0))),
      result.warnings.length ? h('details', { class: 'hint triage-warnings' }, h('summary', null, `${result.warnings.length} part${result.warnings.length === 1 ? '' : 's'} of the answer dropped by the checks`), h('ul', null, result.warnings.map((w) => h('li', null, w)))) : null
    )
  }
  return h(
    'div',
    { class: 'ai-triage', role: 'region', 'aria-label': 'Triage with AI' },
    head,
    body,
    h('div', { class: 'hint' }, `Sent to Claude Code (run on this computer with no tools): every open task's id, title, notes, sources, tags, project, due day and status, for the duplicates; the run date and a calendar; each ${def.name} task's priority, start and created time; the other open tasks' title, priority, start and due; your project names. Accepted changes add a line to the task's notes; a merge folds the others into the task kept.`)
  )
}

// ---- Duplicate rows (since 1.0.0) ----

/** A task by id, from a map worked out once per task list. */
function taskById(id: string): Task | undefined {
  if (byIdCache?.tasks !== state.tasks) byIdCache = { tasks: state.tasks, byId: new Map(state.tasks.map((t) => [t.id, t])) }
  return byIdCache.byId.get(id)
}
let byIdCache: { tasks: Task[]; byId: ReadonlyMap<string, Task> } | null = null

/** A task's title, or its id once it is gone. */
function titleOf(id: string): string {
  return taskById(id)?.title ?? id
}

/** What a duplicate row is set up to do (its editor's draft while open). */
function pickOf(view: TriageView, m: MergeGroup): MergePick {
  return view.pickDrafts?.[m.key] ?? mergePick(m, reviewIn(view))
}

/** What the history calls a duplicate row's action. */
function mergeLabel(view: TriageView, m: MergeGroup, mode: MergeMode): string {
  const keep = `"${titleOf(mergePick(m, reviewIn(view)).keep)}"`
  return mode === 'delete' ? `Delete the copies of ${keep}` : mode === 'done' ? `Merge into ${keep} and mark it done` : `${reviewIn(view).picks?.[m.key] ? 'Merge as edited into' : 'Merge into'} ${keep}`
}

/** Applies a duplicate row: merges it, merges it and marks the kept task done, or deletes the
 *  others; one action of the history. */
function applyMerge(view: TriageView, m: MergeGroup, mode: MergeMode): void {
  actOn(view, { id: m.key }, () => void applyItems(view, [mergeItem(m, reviewIn(view), mode)], mergeLabel(view, m, mode)))
}

/** What a key does on a duplicate row (review-keys.ts's steps). */
function mergeStep(view: TriageView, m: MergeGroup, step: ReviewStep): void {
  switch (step.kind) {
    case 'accept':
      return applyMerge(view, m, 'merge')
    case 'edit':
      view.pickDrafts = { ...view.pickDrafts, [m.key]: { ...mergePick(m, reviewIn(view)) } }
      return setRow(view, m.key, 'editing')
    case 'skip':
      if (reviewIn(view).rows[m.key] === 'skipped') skipRow(view, m.key, false, mergeLabel(view, m, 'merge'))
      else actOn(view, { id: m.key }, () => skipRow(view, m.key, true, mergeLabel(view, m, 'merge')))
      return
    case 'done':
      return applyMerge(view, m, 'done')
    case 'delete':
      return askDelete(view, m.key)
    case 'save': {
      // Merges as set up in the editor.
      const pick = pickOf(view, m)
      delete view.pickDrafts?.[m.key]
      keepReview(view, { picks: { [m.key]: pick }, rows: { [m.key]: 'pending' } })
      return applyMerge(view, m, 'merge')
    }
  }
}

/** Yes to a duplicate row asking "Delete the copies?". */
function confirmMergeDelete(view: TriageView, m: MergeGroup): void {
  view.confirmDelete = null
  applyMerge(view, m, 'delete')
}

/** What a duplicate row would make of the kept task, as set up: the store's own merge, run on the
 *  tasks shown (nothing is written). Null when its tasks are not all there to merge. */
function mergePreview(m: MergeGroup, pick: MergePick): { keeper: Task; plan: MergePlan; earliest: string | null; highest: Priority } | null {
  const keeper = taskById(pick.keep)
  const others = m.ids.filter((id) => id !== pick.keep).map(taskById).filter((t): t is Task => t !== undefined)
  if (!keeper || others.length === 0) return null
  const defaults = mergeDefaults(keeper, others)
  try {
    const plan = mergeTasks(keeper, others, { due: pick.due, priority: pick.priority }, new Date(), state.statuses)
    return { keeper, plan, earliest: defaults.due?.due ?? null, highest: defaults.priority }
  } catch {
    return null
  }
}

/** A duplicate row: the task to keep, the ones folded in, what the kept task's due day and
 *  priority become, the reason, and Merge / Edit / Skip / Done / Delete, each with its key. */
function mergeRow(view: TriageView, m: MergeGroup, first: boolean): HTMLElement {
  const review = reviewIn(view)
  const rowState = review.rows[m.key] ?? 'pending'
  const done = isSettled(rowState)
  const stale = !done && !mergeApplies(m, taskStamps(), review)
  const editing = rowState === 'editing' && !stale
  const pick = pickOf(view, m)
  const preview = mergePreview(m, pick)
  const confirming = view.confirmDelete === m.key && !done && !stale
  const failed = review.failed[m.key]
  const focused = view.focus ? view.focus === m.key : first
  const others = m.ids.filter((id) => id !== pick.keep)
  const named = (id: string) => {
    const source = taskById(id)?.source
    return [`"${titleOf(id)}"`, source ? [' ', h('span', { class: 'hint', title: source }, source)] : null]
  }
  const setPick = (change: Partial<MergePick>) => {
    view.pickDrafts = { ...view.pickDrafts, [m.key]: { ...pick, ...change } }
    render()
  }
  const choice = <T extends string>(label: string, value: T, options: [T, string][], set: (v: T) => void) =>
    h('label', null, label, h('select', { class: 'select', 'aria-label': label, onchange: (e: Event) => set((e.target as HTMLSelectElement).value as T) }, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))))
  const keeper = preview?.keeper
  const lines = preview
    ? [
        preview.plan.keeper.due !== preview.keeper.due ? changeLine({ label: 'Due', before: shownDay(preview.keeper.due), after: shownDay(preview.plan.keeper.due) }) : null,
        preview.plan.keeper.priority !== preview.keeper.priority ? changeLine({ label: 'Priority', before: priorityLabel(preview.keeper.priority), after: priorityLabel(preview.plan.keeper.priority) }) : null
      ]
    : []
  const editor = () =>
    h(
      'div',
      { class: 'triage-edit merge-edit' },
      choice('Keep', pick.keep, m.ids.map((id) => [id, titleOf(id)]), (keep) => setPick({ keep })),
      choice('Due', pick.due, [['earliest', `Earliest: ${shownDay(preview?.earliest)}`], ['keep', `The kept task's: ${shownDay(keeper?.due)}`], ['none', 'None']], (due) => setPick({ due })),
      choice('Priority', pick.priority, [['highest', `Highest: ${priorityLabel(preview?.highest ?? 'none')}`], ['keep', `The kept task's: ${priorityLabel(keeper?.priority ?? 'none')}`]], (priority) => setPick({ priority })),
      h(
        'div',
        { class: 'triage-actions' },
        h('button', { class: 'btn primary sm', disabled: view.working, onclick: () => mergeStep(view, m, { kind: 'save' }) }, 'Merge as edited', kbd('Enter')),
        h('button', { class: 'btn ghost sm', onclick: () => cancelEdit(view, m.key) }, 'Cancel', kbd('Esc'))
      )
    )
  return h(
    'li',
    {
      class: cx('triage-row merge-row', rowState, failed && 'failed', stale && 'stale', view.focus === m.key && 'focused'),
      'data-id': m.key,
      tabindex: focused ? '0' : '-1',
      'aria-label': `Merge into ${titleOf(pick.keep)}`,
      onfocusin: () => setReviewFocus(view, m.key)
    },
    h(
      'div',
      { class: 'suggestion-title' },
      h('strong', null, `Merge into "${titleOf(pick.keep)}"`),
      h('span', { class: 'row-meta' }, rowBadge(rowState, stale, failed, { deleted: ['deleted', 'Copies deleted'], accepted: ['ok', '✓ Merged'], done: ['ok', '✓ Merged, done'], skipped: ['', 'Skipped'] }), h('span', { class: 'confidence', title: 'How sure Claude Code is' }, `${Math.round(m.confidence * 100)}%`))
    ),
    h('div', { class: 'merge-tasks' }, h('span', { class: 'change-label' }, 'Keep'), h('span', null, ...named(pick.keep)), others.flatMap((id) => [h('span', { class: 'change-label' }, 'Fold in'), h('span', null, ...named(id))])),
    editing ? editor() : h('div', { class: 'changes' }, lines),
    h('div', { class: 'suggestion-reason' }, m.reason),
    stale ? h('div', { class: 'hint' }, 'One of these tasks changed after the run, so nothing is merged. Run again to look afresh.') : failed && !done ? h('div', { class: 'hint error-text' }, failed) : null,
    confirming
      ? h(
          'div',
          { class: 'triage-confirm', role: 'alertdialog', 'aria-label': 'Delete the copies?' },
          h('span', null, `Delete ${others.map((id) => `"${titleOf(id)}"`).join(', ')} without merging? Undo last triage puts ${others.length === 1 ? 'it' : 'them'} back.`),
          h('button', { class: 'btn danger sm', disabled: view.working, onclick: () => confirmMergeDelete(view, m) }, others.length === 1 ? 'Delete the copy' : 'Delete the copies', kbd('Enter')),
          h('button', { class: 'btn ghost sm', onclick: () => askDelete(view, null) }, 'Keep them', kbd('Esc'))
        )
      : editing || done || stale
        ? null
        : h(
            'div',
            { class: 'triage-actions' },
            h('button', { class: 'btn sm', disabled: view.working, title: withKey('Fold the others into the task kept: notes, sources, tags and history; the others are cancelled and point to it', 'a'), onclick: () => mergeStep(view, m, { kind: 'accept' }) }, 'Merge', kbd('a')),
            h('button', { class: 'btn ghost sm', disabled: view.working, title: withKey('Choose the task to keep, its due day and priority', 'e'), onclick: () => mergeStep(view, m, { kind: 'edit' }) }, 'Edit', kbd('e')),
            rowState === 'skipped'
              ? h('button', { title: withKey('Restore', 's'), class: 'btn ghost sm', disabled: view.working, onclick: () => mergeStep(view, m, { kind: 'skip' }) }, 'Restore', kbd('s'))
              : h('button', { class: 'btn ghost sm', disabled: view.working, title: withKey('Not duplicates: skip, and do not suggest these again', 's'), onclick: () => mergeStep(view, m, { kind: 'skip' }) }, 'Skip', kbd('s')),
            h('button', { class: 'btn ghost sm done-task', disabled: view.working, title: withKey('Merge them, then mark the task kept done', 'x'), onclick: () => mergeStep(view, m, { kind: 'done' }) }, 'Done', kbd('x')),
            h('button', { class: 'btn ghost sm delete-task', disabled: view.working, title: withKey('Delete the other copies without merging: asks once; Undo last triage puts them back', '⌫'), onclick: () => askDelete(view, m.key) }, 'Delete', kbd('⌫'))
          )
  )
}

function toggleHelp(): void {
  state.help = !state.help
  render()
}

function shortcutsBox(): HTMLElement {
  return h(
    'div',
    { class: 'notice shortcuts', role: 'region', 'aria-label': 'Keyboard shortcuts' },
    h(
      'div',
      { style: { flex: '1' } },
      h('div', { class: 'section-label' }, 'Keyboard shortcuts'),
      h('dl', null, shortcutList(SIDEBAR).flatMap(([keys, what]) => [h('dt', null, keys), h('dd', null, what)])),
      h('div', { class: 'section-label' }, 'In the Triage with AI review'),
      h('dl', null, reviewShortcutList().flatMap(([keys, what]) => [h('dt', null, keys), h('dd', null, what)])),
      h('div', { class: 'hint' }, 'They work while the focus is in this panel, and not while you type in a field (except Esc and Cmd/Ctrl+Enter).')
    ),
    h('button', { class: 'btn ghost sm icon-only', 'aria-label': 'Close the shortcuts', onclick: () => toggleHelp() }, icon('close'))
  )
}

/** Focuses the row or card of the cursor's task and brings it into view. */
function showCursor(): void {
  if (state.cursor) showTask(state.cursor)
}

/** Focuses the row or card of `id` (in the review, its row) and brings it into view. */
function showTask(id: string): void {
  const el = taskEl(id)
  el?.focus({ preventScroll: true })
  el?.scrollIntoView({ block: 'nearest' })
}

function closeForms(): void {
  state.send = null
  state.toProject = null
  state.merge = null
  state.escArmed = false
  if (state.notice?.draft) state.notice = null
  render(true)
}

function hasDraft(): boolean {
  return Boolean(state.send?.note.trim() || state.toProject?.note.trim())
}

/** What is open, for the keys and the mouse's back button. */
function keyScreen(): KeyScreen {
  return {
    sidebar: SIDEBAR,
    menu: closeMenu !== null,
    help: state.help,
    form: state.merge ? 'merge' : state.send ? 'send' : state.toProject ? 'project' : null,
    draft: hasDraft(),
    armed: state.escArmed,
    details: selectedTask() !== null,
    triage: state.aiTriage !== null,
    confirming: confirmingRow(),
    review: reviewScreen(),
    settings: state.settings,
    picked: state.picked.length > 0
  }
}

// ---- Back and forward (the mouse's thumb buttons, Browser Back / Forward) ----

/** The views shown before and after this one, kept by the page (not the frame's history). */
const viewHistory = new ViewHistory()

function shownView(): View {
  return { view: state.view, filter: state.filter, project: state.project, selected: selectedTask()?.id ?? null }
}

/** Shows a view from the history: its list or board, filter and project, and its open task when
 *  that is still there. */
function showView(view: View): void {
  state.view = view.view === 'board' && !SIDEBAR ? 'board' : 'list'
  state.filter = DUE_FILTERS.some((f) => f.id === view.filter) ? (view.filter as DueFilter) : 'all'
  state.project = view.project
  state.settings = false
  persist()
  select(view.selected && state.tasks.some((t) => t.id === view.selected) ? view.selected : null)
}

/** Back: what Esc would close (the menu, the shortcuts, a form, the details, Statuses, the picked
 *  tasks), else the view before. */
function goBack(): void {
  const action = backAction(keyScreen(), viewHistory.canGoBack())
  if (action === 'close-details') viewHistory.closedTask()
  if (action === 'view-back') {
    const view = viewHistory.back()
    if (view) showView(view)
    return
  }
  if (action !== 'back') run(action)
}

/** Forward: the view (or the task) Back left. */
function goForward(): void {
  if (forwardAction(keyScreen(), viewHistory.canGoForward()) !== 'view-forward') return
  const view = viewHistory.forward()
  if (view) showView(view)
}

function run(action: KeyAction, step?: TriageStep, review?: ReviewStep): void {
  switch (action) {
    case 'close-menu':
      closeMenu?.()
      break
    case 'close-help':
      toggleHelp()
      break
    case 'warn-draft':
      state.escArmed = true
      state.notice = { text: 'The instruction you typed has not been sent. Press Esc (or the mouse back button) again to discard it and close the form, or Send.', error: false, draft: true }
      render()
      break
    case 'close-form':
      closeForms()
      break
    case 'close-details': {
      const id = state.selected
      select(null)
      state.cursor = id
      render()
      showCursor()
      break
    }
    case 'close-settings':
      state.settings = false
      render()
      break
    case 'close-triage':
      closeTriage()
      render()
      break
    case 'keep-task':
      if (state.aiTriage) askDelete(state.aiTriage, null)
      break
    case 'review-back': {
      // No to the run's question, else let go of the date row armed, else leave the editor.
      const view = state.aiTriage
      if (!view) break
      if (view.asking) keepRun(view)
      else if (view.armed) ((view.armed = null), render())
      else if (view.focus) cancelEdit(view, view.focus)
      break
    }
    case 'review':
      if (state.aiTriage && review) reviewStep(state.aiTriage, review)
      break
    case 'undo-step':
    case 'redo-step':
      if (state.aiTriage) void stepReview(state.aiTriage, action === 'undo-step' ? 'undo' : 'redo')
      else void stepList(action === 'undo-step' ? 'undo' : 'redo')
      break
    case 'clear-picked':
      state.picked = []
      render()
      break
    case 'next':
    case 'previous': {
      const order = shownOrder().map((t) => t.id)
      const to = moveCursor(order, state.cursor ?? state.selected, action === 'next' ? 1 : -1)
      if (!to) break
      // The open details follow, unless a form is open there (it would be lost).
      if (state.selected && !state.send && !state.toProject && !state.merge) select(to)
      else {
        state.cursor = to
        render()
      }
      showCursor()
      break
    }
    case 'open':
      if (state.cursor && state.tasks.some((t) => t.id === state.cursor)) select(state.cursor)
      break
    case 'toggle-done':
    case 'pending':
    case 'cancel': {
      const task = keyTask()
      if (task) statusKey(task, action === 'toggle-done' ? 'done' : action === 'pending' ? 'hold' : 'cancelled')
      break
    }
    case 'triage': {
      const task = keyTask()
      if (task && step) triageKeyOn(task, step)
      break
    }
    case 'quick-add':
      els.quick.focus()
      break
    case 'search':
      els.search.focus()
      break
    case 'toggle-view':
      setView(state.view === 'list' ? 'board' : 'list')
      break
    case 'toggle-order':
      setSort(sortMode() === 'manual' ? 'smart' : 'manual')
      state.notice = { text: `Order: ${sortMode() === 'manual' ? 'manual, as you drag them' : 'smart, overdue and due first'} (O switches back).`, error: false }
      render()
      break
    case 'help':
      toggleHelp()
      break
    case 'submit':
      if (state.send) void send()
      else if (state.toProject) void sendToProject()
      break
    case 'back':
      goBack()
      break
    case 'forward':
      goForward()
      break
    case 'view-back':
    case 'view-forward':
    case 'save':
    case 'none':
      break
  }
}

/** The task the keys act on: the one under the cursor, else the open one. */
function keyTask(): Task | null {
  // The Triage with AI review covers the list: the keys act only on the task open beside it.
  if (state.aiTriage) return selectedTask()
  return state.tasks.find((t) => t.id === state.cursor) ?? selectedTask()
}

// The mouse's back and forward buttons (button 3 and 4: an MX Master's thumb buttons), on the
// window, before anything else sees them. A press can come as pointer events, mouse events or
// auxclick, and a frame does not always get all of them (MouseNav takes one step per press from
// whichever arrive). Every event of those buttons is stopped, so the browser never takes them as
// "go back" in this frame (or in Orca's window). The list, the board, the details and the sidebar
// are all this one page, so these listeners cover every view.
const mouseNavigation = new MouseNav()
for (const type of MOUSE_NAV_EVENTS) {
  window.addEventListener(
    type,
    (e: MouseEvent) => {
      const { prevent, step } = mouseNavigation.event(type, e.button, e.timeStamp)
      noteNav(e, step ?? (prevent ? 'stopped' : 'none'))
      if (!prevent) return
      e.preventDefault()
      e.stopPropagation()
      if (!step) return
      // Leave a field first, as Esc does: a details field saves as it is left.
      const el = document.activeElement as HTMLElement | null
      if (keyTarget(el) === 'field') el?.blur()
      if (step === 'back') goBack()
      else goForward()
    },
    true
  )
}

// What a mouse really sends, for when its back button does nothing. Off unless asked for: the
// plugin setting "Log back and forward events" (NAV_LOG_SETTING), or `agentTasksDebugNav(true)` in
// the frame's console (or `?debug-nav`). Then every event that could be a back or forward gesture
// (core/nav-log.ts: buttons 3 and up, Cmd/Alt/Ctrl with [ ] Left Right, the Browser Back and
// Forward keys, a sideways wheel, the page's own navigation events) goes to the worker, which
// writes it to `orca plugin logs` as a `nav …` line: its type, button or key, modifiers and where
// it landed, never anything about tasks. The page sends at most 20 at once and 2 a second after
// that; the worker writes at most 60 a minute. The console switch also logs every mouse button
// and every key with Cmd, Ctrl or Alt to that console.
let navDebug = new URLSearchParams(location.search).has('debug-nav')
/** The plugin setting "Log back and forward events". */
let navSetting = false
try {
  navDebug ||= localStorage.getItem('agent-tasks-debug-nav') === '1'
} catch {
  // No storage: the toggle lasts until the page reloads.
}
;(globalThis as unknown as { agentTasksDebugNav: (on?: boolean) => boolean }).agentTasksDebugNav = (on = true) => {
  const was = navLogging()
  navDebug = on
  try {
    if (on) localStorage.setItem('agent-tasks-debug-nav', '1')
    else localStorage.removeItem('agent-tasks-debug-nav')
  } catch {
    // No storage.
  }
  if (!was && navLogging()) sendNavStart()
  return navDebug
}

/** Whether the page tells the worker about back and forward events. */
function navLogging(): boolean {
  return navDebug || navSetting
}

const navThrottle = new NavThrottle()
let navQueue: NavEntry[] = []
let navTimer: ReturnType<typeof setTimeout> | null = null
/** Off once the worker does not take `tasks.navLog` (an older worker during an update). */
let navForward = true

function sendNavLog(input: NavLogInput): void {
  if (!navForward || !navLogging()) return
  request('tasks.navLog', { ...input, ...(navDebug ? { debug: true } : {}) }).catch(() => {
    navForward = false
  })
}

/** What is shown, for a log line: `list`, `board` or `statuses`, with `+details` and `+menu`. */
function navView(): string {
  return `${state.settings ? 'statuses' : SIDEBAR ? 'list' : state.view}${state.selected ? '+details' : ''}${closeMenu ? '+menu' : ''}`
}

/** Where an event landed, by the kind of element only. */
function navTarget(target: EventTarget | null): string {
  const el = target instanceof Element ? target : null
  if (!el) return 'page'
  if (el.closest('.menu')) return 'menu'
  if (el.closest('input, textarea, select, [contenteditable]')) return 'field'
  if (el.closest('.card')) return 'card'
  if (el.closest('.row')) return 'row'
  if (el.closest('.details')) return 'details'
  if (el.closest('.header')) return 'header'
  return 'page'
}

/** Notes event `e` when it could be a back or forward gesture; returns its entry, so a key's
 *  listener can fill in what the page did with it. */
function noteNav(e: Event, taken: string, detail?: string): NavEntry | null {
  const mouse = e instanceof MouseEvent
  const key = e instanceof KeyboardEvent ? e : null
  const wheel = e instanceof WheelEvent ? e : null
  const raw = {
    type: e.type,
    ...(mouse ? { button: e.button, buttons: e.buttons } : {}),
    ...(key ? { key: key.key, code: key.code } : {}),
    ...(wheel ? { deltaX: wheel.deltaX, deltaY: wheel.deltaY } : {}),
    meta: mouse || key ? (e as MouseEvent).metaKey : false,
    ctrl: mouse || key ? (e as MouseEvent).ctrlKey : false,
    alt: mouse || key ? (e as MouseEvent).altKey : false,
    shift: mouse || key ? (e as MouseEvent).shiftKey : false
  }
  const worthy = navWorthy(raw)
  if (navDebug && (worthy || (mouse && !wheel) || (key && (key.metaKey || key.ctrlKey || key.altKey)))) console.debug('agent-tasks nav', { ...raw, taken })
  if (!worthy || !navLogging() || !navThrottle.allow(e.type, e.timeStamp)) return null
  const entry: NavEntry = {
    surface: SURFACE,
    view: navView(),
    type: e.type,
    ...(mouse && !wheel ? { button: e.button, buttons: e.buttons } : {}),
    ...(e instanceof PointerEvent ? { pointerType: e.pointerType } : {}),
    ...(key ? { key: key.key, code: key.code } : {}),
    ...(wheel ? { deltaX: wheel.deltaX, deltaY: wheel.deltaY } : {}),
    ...(detail ? { detail } : {}),
    mods: navMods(raw),
    target: navTarget(e.target),
    focus: document.hasFocus(),
    taken
  }
  navQueue.push(entry)
  navTimer ??= setTimeout(() => {
    navTimer = null
    const entries = navQueue
    const dropped = navThrottle.dropped
    navQueue = []
    navThrottle.dropped = 0
    sendNavLog({ entries, ...(dropped ? { dropped } : {}) })
  }, 250)
  return entry
}

/** The key event the window saw last, so the page's key listener can say what it did with it. */
let navKey: { event: KeyboardEvent; entry: NavEntry } | null = null

window.addEventListener(
  'keydown',
  (e) => {
    const entry = noteNav(e, 'none')
    navKey = entry ? { event: e, entry } : null
  },
  true
)
window.addEventListener('wheel', (e) => void noteNav(e, 'none'), { capture: true, passive: true })
for (const type of NAV_PAGE_EVENTS) window.addEventListener(type, (e) => void noteNav(e, 'none'), true)
const navigationApi = (window as unknown as { navigation?: EventTarget }).navigation
navigationApi?.addEventListener('navigate', (e) => void noteNav(e, 'none', String((e as unknown as { navigationType?: string }).navigationType ?? '')))

/** Once logging is on (at the start, or when it is switched on): that the listeners are attached,
 *  and in which views (all of them: the list, the board, the details, Statuses and the menus are
 *  this one page). */
function sendNavStart(): void {
  sendNavLog({
    start: {
      surface: SURFACE,
      views: SIDEBAR ? ['list', 'details', 'statuses', 'menus'] : ['list', 'board', 'details', 'statuses', 'menus'],
      events: [...MOUSE_NAV_EVENTS, 'keydown', 'wheel', ...NAV_PAGE_EVENTS, ...(navigationApi ? ['navigate'] : [])],
      top: window === window.top,
      focus: document.hasFocus(),
      hostApi: orca.api ? `${orca.api.major}.${orca.api.minor}` : '?',
      platform: navigator.platform || '?'
    }
  })
}

/** Reads the setting, and starts logging when it (or the console switch) turns logging on. */
async function readNavSetting(): Promise<void> {
  const was = navLogging()
  navSetting = (await orca.settings?.get(NAV_LOG_SETTING).catch(() => false)) === true
  if (!was && navLogging()) sendNavStart()
}
if (navDebug) sendNavStart()
void readNavSetting()
orca.settings?.onDidChange?.(() => void readNavSetting())

document.addEventListener('keydown', (e) => {
  if (e.isComposing) return
  const el = document.activeElement as HTMLElement | null
  const target = keyTarget(el)
  // A focused row or card is where the keys act.
  if (target === 'task' && el?.dataset.id) state.cursor = el.dataset.id
  else if (target === 'button') {
    const holder = el?.closest<HTMLElement>('[data-id]')
    if (holder?.dataset.id && els.main.contains(holder)) state.cursor = holder.dataset.id
  }
  if (e.key !== 'Escape') state.escArmed = false
  const { leave, action, step, review } = keyAction(
    { key: e.key, code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, target, field: target === 'field' && el ? fieldPlace(el) : undefined },
    keyScreen()
  )
  if (navKey?.event === e) navKey.entry.taken = action
  if (!leave && action === 'none') return
  e.preventDefault()
  // Leaving a details field saves it (its blur handler), before anything closes.
  if (leave) el?.blur()
  run(action, step, review)
})

// ---- Start ----

orca.plugin.on('tasks.changed', () => void load())
orca.plugin.on('tasks.triageChanged', () => void triageChanged())
// The board: its layout follows its width, and it learns what the floating workspace holds once
// what it was showing is back (a dismissed hint stays dismissed), and again when the person comes
// back to it and every half minute while the hint shows, so renaming the tab takes it away.
if (!SIDEBAR) {
  document.documentElement.classList.add('adaptive')
  applyLayout()
  new ResizeObserver((entries) => applyLayout(entries[0]?.contentRect.width)).observe(document.documentElement)
  window.addEventListener('focus', () => lookAtFloating())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && lookAtFloating())
  setInterval(() => renameHintBox() && lookAtFloating(), 30_000)
}
void restore().then(() => lookAtFloating())
if (SIDEBAR) {
  request('tasks.paths').then(
    (paths) => {
      state.paths = paths
      render()
    },
    () => undefined
  )
}
// Orca waits for an editor to ask for its document; the board does not use it.
void orca.document?.get().catch(() => undefined)
// Overdue and "due today" depend on the clock, not only on the list.
setInterval(() => render(), 60_000)
render()
// The tasks first: the triage review shown again reads them (which rows still apply).
void load().then(() => restoreTriage())
loadProjects()
