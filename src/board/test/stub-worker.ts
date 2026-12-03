// A stand-in for the plugin's worker inside a plain browser page, for board.browser.test.ts: it
// defines `window.orca` with demo tasks and answers the board's requests with the same core code
// the worker uses (no files, no Orca). Every request is recorded in `window.__calls`.

import { floatingMessage, type FloatingBoards } from '../../core/board-place.ts'
import { applyMergeItem, mergeTasks } from '../../core/merge.ts'
import { dropOrder } from '../../core/sections.ts'
import { jsonProblem } from '../../core/send-input.ts'
import { applyStatusOp, DEFAULT_STATUSES, type StatusOp } from '../../core/statuses.ts'
import { emptyHistory, nextStep, putBack, readHistory, recorded, stepped, type ListHistory } from '../../core/list-history.ts'
import { currentStatus, keepTriageEntry, makeTask, patchTask, restateTask, restoreEntries } from '../../core/tasks.ts'
import { appliedPatch, emptyReview, markApplied, markRestored, mergeKey, patchReview, redoPatch, reviewOf, triageNote, undoEntries, undoPatch, withTriageNote, type MergeOutcome, type ReviewPatch, type TidyMerge, type TriageItem, type TriageResult, type TriageReview } from '../../core/triage-view.ts'
import type { LastTriage, StatusDef, Task, TaskPatch } from '../../core/types.ts'
import { DEMO_NOW, DEMO_PROJECTS, DEMO_TODAY, demoData } from './demo-data.ts'

// `?demo`: the made-up task list of demo-data.ts, for screenshots, with the clock stopped at
// DEMO_NOW so due chips and overdue times read the same on every run.
const DEMO = new URLSearchParams(location.search).has('demo')
if (DEMO) {
  const RealDate = Date
  const fixed = DEMO_NOW.getTime()
  class DemoDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(fixed)
      else super(...(args as [string]))
    }
    static now(): number {
      return fixed
    }
  }
  ;(globalThis as unknown as { Date: DateConstructor }).Date = DemoDate as unknown as DateConstructor
}

// Each page load starts from the defaults.
try {
  localStorage.clear()
} catch {
  // No storage: nothing to clear.
}

const now = new Date(2026, 10, 24, 10)
let statuses: StatusDef[] = DEFAULT_STATUSES.map((s) => ({ ...s }))
const make = (id: string, title: string, fields: Record<string, unknown> = {}, patch: TaskPatch = {}): Task =>
  patchTask(makeTask({ title, ...fields }, id, now, statuses), patch, now, [], statuses)
const demo = DEMO ? demoData(statuses) : null
const tasks: Task[] = demo ? demo.tasks : [
  make('t-alice', 'Reply to Alice', { due: '2026-11-24' }),
  make('t-memo', 'Send the board memo', { due: '2026-11-25', priority: 'high' }),
  make('t-plan', 'Review the Q4 plan', { due: '2026-11-26', project: 'planning' }),
  make('t-layers', 'Load the sample data', {}, { state: 'in-progress' }),
  make('t-pack', 'Finalize the release notes', {}, { waiting_on: 'Bob' }),
  make('t-notes', 'Standup notes', {}, { done_at: now.toISOString() })
]
/** The Orca projects outside the demo: two Git projects and a folder one (no workspaces there). */
const PROJECTS = [
  { name: 'planning', id: 'p-planning', kind: 'git', path: '/h/planning', hostId: 'local', hidden: false },
  { name: 'website', id: 'p-website', kind: 'git', path: '/h/website', hostId: 'local', hidden: false },
  { name: 'notes', id: 'p-notes', kind: 'folder', path: '/h/notes', hostId: 'local', hidden: false }
]
const calls: { name: string; input: unknown }[] = []
/** The last accepted triage, as the store keeps it: each task as it was. */
let lastTriage: LastTriage | null = null
/** The run kept, as triage-suggestions.json holds it (with the person's review). */
let triageFile: TriageResult | null = null
/** The run going, as the worker holds it: it outlives the page. `until` is when it answers. */
let triageRunning: { state: string; started: string; until: number } | null = null
let triageAbort: (() => void) | null = null
/** A stamp after the last one, so a change shows in `updated_at` (the demo clock stands still). */
let tick = 0
const stamp = () => new Date(now.getTime() + (tick += 1) * 1000)

// `?keep`: the worker outlives the page, as Orca's does when the panel is hidden or reloaded: the
// tasks, the run going and the run kept stay in the tab's session storage across page loads.
const KEEP = new URLSearchParams(location.search).has('keep')
const KEPT = 'agent-tasks-stub-worker'
function keep(): void {
  if (KEEP) sessionStorage.setItem(KEPT, JSON.stringify({ tasks, lastTriage, triageFile, triageRunning, tick, listHistory }))
}
/** The list's ⌘Z history, as the worker keeps it in list-history.json. */
let listHistory: ListHistory = emptyHistory()
if (KEEP) {
  const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null') as { tasks: Task[]; lastTriage: typeof lastTriage; triageFile: TriageResult | null; triageRunning: typeof triageRunning; tick: number; listHistory?: unknown } | null
  if (kept) {
    tasks.splice(0, tasks.length, ...kept.tasks)
    ;({ lastTriage, triageFile, triageRunning, tick } = kept)
    listHistory = readHistory(kept.listHistory)
  }
}

/** As the worker: a change named `undo` is kept for ⌘Z with the task before and after. */
function keepStep(undo: string | undefined, before: Task, after: Task): void {
  if (undo) listHistory = recorded(listHistory, { label: undo, before, after })
}

/** As the worker's tasks.stepList. */
function stepList(way: 'undo' | 'redo', expect?: string): { label: string | null; reason: string | null } {
  const next = nextStep(listHistory, way)
  if (!next) return { label: null, reason: null }
  if (expect !== undefined && expect !== next.step.label) return { label: expect, reason: 'other changes came after it' }
  const reason = putBack(tasks, next.copy, next.expect, next.fields)
  listHistory = stepped(listHistory, way, next.step, reason === null)
  keep()
  if (!reason) changed()
  return { label: next.step.label, reason }
}

/** Waits for the run going to answer (or to be cancelled), then keeps it with its review open. */
async function finishRun(): Promise<TriageResult> {
  const run = triageRunning as NonNullable<typeof triageRunning>
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, Math.max(0, run.until - Date.now()))
    triageAbort = () => {
      clearTimeout(timer)
      reject(Object.assign(new Error('Claude Code was stopped before it answered.'), { code: 'cancelled' }))
    }
  })
  triageAbort = null
  triageRunning = null
  keep()
  triageChanged()
  if (w.__triageMode === 'missing') {
    throw Object.assign(new Error('Claude Code (the claude command) was not found. Install Claude Code (npm install -g @anthropic-ai/claude-code), sign in once with `claude`, and try again.'), { code: 'unavailable' })
  }
  if (w.__triageMode === 'timeout') {
    throw Object.assign(new Error('Claude Code did not answer within 180 s. Try again (with fewer open tasks it is quicker).'), { code: 'timeout' })
  }
  const state = run.state
  triageFile = { run: `run-${tick}`, run_date: DEMO ? DEMO_TODAY : '2026-11-24', status: { id: state, name: statuses.find((x) => x.id === state)?.name ?? state }, suggestions: triageSuggestions(state) as TriageResult['suggestions'], merges: duplicateGroups(), warnings: DEMO ? [] : ['t-madeup: Unknown task id t-madeup: dropped.'], considered: tasks.filter((t) => t.state === state).length, batches: 1, agent: 'Claude Code', review: emptyReview(true) }
  keep()
  triageChanged()
  return triageFile as TriageResult
}

/** Changes the review of the kept run, as the worker does (core/ai-triage.ts changeReview). */
/** The tasks and statuses, as the store's file for its shared helpers. */
const stubFile = () => ({ tasks, statuses }) as Parameters<typeof restoreEntries>[0]

/** What TaskStore.applyTriage does to the tasks, without the file. */
function applyItems(run: string, runDate: string, items: readonly TriageItem[]): { applied: Task[]; done: Task[]; deleted: Task[]; merges: (MergeOutcome & { keeper: Task })[]; skipped: { id: string; reason: string }[] } {
  const applied: Task[] = []
  const done: Task[] = []
  const deleted: Task[] = []
  const merges: (MergeOutcome & { keeper: Task })[] = []
  const skipped: { id: string; reason: string }[] = []
  const entries = lastTriage?.run === run ? [...lastTriage.entries] : []
  for (const item of items) {
    if (item.merge) {
      // The store's own code, on the stand-in's tasks.
      const outcome = applyMergeItem(stubFile(), item.id, item.merge, entries, stamp())
      if ('reason' in outcome) skipped.push({ id: item.id, reason: outcome.reason })
      else merges.push(outcome)
      continue
    }
    const at = tasks.findIndex((t) => t.id === item.id)
    const was = tasks[at]
    try {
      if (!was) throw new Error('it was deleted')
      if (item.based_on && item.based_on !== was.updated_at) throw new Error('it changed after the suggestion was made; run triage again')
      if (item.delete) {
        tasks.splice(at, 1)
        keepTriageEntry(entries, { id: was.id, at: '', before: was, deleted: true, index: at })
        deleted.push(was)
        continue
      }
      if (item.done) {
        // As the store: a closed task is refused; no line in the notes.
        if (currentStatus(was, statuses).kind !== 'open' && currentStatus(was, statuses).kind !== 'hold') throw new Error('it is closed already')
        const when = stamp()
        tasks[at] = patchTask(was, { done_at: when.toISOString() }, when, [], statuses)
        done.push(tasks[at])
      } else if (item.changes) {
        tasks[at] = patchTask(was, { ...item.changes, notes: withTriageNote(was.notes, triageNote(item.changes, statuses, runDate)) }, stamp(), [], statuses)
        applied.push(tasks[at])
      }
      keepTriageEntry(entries, { id: was.id, at: tasks[at].updated_at, before: was })
    } catch (error) {
      skipped.push({ id: item.id, reason: (error as Error).message })
    }
  }
  if (applied.length || done.length || deleted.length || merges.length) lastTriage = { run, entries }
  return { applied, done, deleted, merges, skipped }
}

function changeReview(run: string, patch: (review: TriageReview) => ReviewPatch): TriageReview | null {
  if (!triageFile || triageFile.run !== run) return null
  const review = reviewOf(triageFile)
  triageFile.review = patchReview(review, patch(review))
  keep()
  triageChanged()
  return triageFile.review
}

/** Tells the open page, as the worker's tasks.triageChanged does. */
function triageChanged(): void {
  setTimeout(() => (listeners.get('tasks.triageChanged') ?? []).forEach((fn) => fn({})), 0)
}

/** The duplicates Claude Code would find among the open tasks: made up here, in the shape the
 *  worker answers. Outside the demo only when a test asks (`window.__merges`). */
function duplicateGroups(): TidyMerge[] {
  const groups: [string[], string, number][] = DEMO
    ? [
        [['t-tls00001', 't-tlsdup01'], 'Both renew the same certificate; the alert email is the second copy.', 0.91],
        [['t-reply001', 't-replydu1'], 'Both answer Alice about the launch date, from mail and from chat.', 0.84]
      ]
    : w.__merges
      ? [[['t-memo', 't-plan'], 'Both are about sending the board the Q4 memo.', 0.88]]
      : []
  return groups
    .filter(([ids]) => ids.every((id) => tasks.some((t) => t.id === id)))
    .map(([ids, reason, confidence]) => ({ key: mergeKey(ids[0]), ids, keep: ids[0], reason, confidence, based_on: Object.fromEntries(ids.map((id) => [id, tasks.find((t) => t.id === id)?.updated_at ?? ''])) }))
}

/** What Claude Code would suggest for the To Do tasks: made up here, in the shape the worker answers. */
function triageSuggestions(state: string) {
  const plan: Record<string, Record<string, unknown>> = DEMO
    ? {
        't-audit001': { changes: { priority: 'low', start: '2026-11-30' }, reason: 'Reading with no deadline; Mon 2026-11-30 has room.', confidence: 0.74 },
        't-guide001': { changes: { priority: 'medium', start: '2026-11-26', state: 'pending', waiting_on: 'the SSO screenshots' }, reason: 'The bot finished a draft; it waits on the SSO screenshots before review.', confidence: 0.66 },
        't-reply001': { changes: { start: '2026-11-25' }, reason: 'Overdue reply; start Wed 2026-11-25, the first free morning.', confidence: 0.88 },
        't-roadmap1': { changes: { start: '2026-11-25', due: '2026-11-26' }, due_from: 'Comments due before the Thursday call', reason: 'The notes ask for comments before the Thursday call (Thu 2026-11-26).', confidence: 0.81 },
        't-tls00001': { changes: { priority: 'high' }, reason: 'An expiring certificate takes the site down; due Mon 2026-11-30.', confidence: 0.9 },
        't-launch01': { changes: { priority: 'medium' }, reason: 'Starts after the December freeze; nothing presses before then.', confidence: 0.55 },
        't-scratch1': { changes: {}, delete_reason: 'An empty test task: its title is "test" and it has no notes.', reason: 'Not a real task.', confidence: 0.82 }
      }
    : {
        't-alice': { changes: { priority: 'high', start: '2026-11-24' }, reason: 'A reply someone waits on, due Tue 2026-11-24.', confidence: 0.9 },
        't-memo': { changes: { start: '2026-11-25' }, reason: 'Due Wed 2026-11-25.', confidence: 0.8 },
        't-plan': { changes: { priority: 'low' }, close: { state: 'cancelled', name: 'Cancelled', kind: 'cancelled' }, delete_reason: 'Another plan replaced it.', reason: 'The plan was replaced.', confidence: 0.6 }
      }
  return tasks
    .filter((t) => t.state === state && plan[t.id])
    .map((t) => {
      const p = plan[t.id]
      const def = currentStatus(t, statuses)
      return { id: t.id, title: t.title, before: { priority: t.priority, start: t.start ?? null, due: t.due, state: def.id, state_name: def.name, waiting_on: t.waiting_on, project: t.project }, changes: p.changes, due_from: p.due_from ?? null, close: p.close ?? null, delete_reason: p.delete_reason ?? null, duplicates: p.duplicates ?? [], reason: p.reason, confidence: p.confidence, based_on: t.updated_at }
    })
}
const listeners = new Map<string, ((payload: unknown) => void)[]>()
const uiState: Record<string, Record<string, unknown>> = {}
const reminders = { start: true }

function find(id: string): number {
  const at = tasks.findIndex((t) => t.id === id)
  if (at === -1) throw new Error(`no task ${id}`)
  return at
}

function changed(): void {
  setTimeout(() => (listeners.get('tasks.changed') ?? []).forEach((fn) => fn({ revision: 1, today: '2026-11-24' })), 0)
}

/** The floating workspace's board files as the tests set them (`window.__floating`, or
 *  `?floating=` with names joined by commas): none there unless they say. */
function floatingNow(): FloatingBoards {
  const named = new URLSearchParams(location.search).get('floating')
  return w.__floating !== undefined ? (w.__floating as FloatingBoards) : named ? named.split(',') : []
}

const handlers: Record<string, (input: never) => unknown> = {
  'tasks.list': () => ({ tasks: tasks.map((t) => ({ ...t })), revision: 1, today: DEMO ? DEMO_TODAY : '2026-11-24', bots: demo?.bots ?? {}, workspaces: demo?.workspaces ?? {}, statuses, canUndoTriage: lastTriage !== null }),
  'tasks.projects': () => ({ orca: DEMO ? DEMO_PROJECTS : PROJECTS, summary: [] }),
  'tasks.paths': () => ({ home: '/h', data: '/h/tasks.json', inbox: '/h/inbox.md', cli: '/h/bin/orca-tasks' }),
  'tasks.uiState': (input: { surface: string; set?: Record<string, unknown> }) => {
    if (input.set) uiState[input.surface] = input.set
    return { state: uiState[input.surface] ?? null }
  },
  'tasks.update': (input: { id: string; patch: TaskPatch; undo?: string }) => {
    const at = find(input.id)
    const before = tasks[at]
    tasks[at] = patchTask(tasks[at], input.patch, stamp(), [], statuses)
    keepStep(input.undo, before, tasks[at])
    keep()
    changed()
    return { task: tasks[at] }
  },
  'tasks.setDone': (input: { id: string; done: boolean; undo?: string }) => {
    const at = find(input.id)
    const before = tasks[at]
    // As the store: nothing to do (done already, or open already) writes nothing and keeps no step.
    const closed = currentStatus(before, statuses).kind === 'done' || currentStatus(before, statuses).kind === 'cancelled'
    if (input.done ? before.done_at : !closed) return { task: before }
    const when = stamp()
    tasks[at] = patchTask(tasks[at], { done_at: input.done ? when.toISOString() : null }, when, [], statuses)
    keepStep(input.undo, before, tasks[at])
    keep()
    changed()
    return { task: tasks[at] }
  },
  'tasks.stepList': (input: { way: 'undo' | 'redo'; expect?: string }) => stepList(input.way, input.expect),
  // What TaskStore.move does, without the file.
  'tasks.move': (input: { id: string; state: string | null; order: string[] }) => {
    const at = find(input.id)
    if (input.state && input.state !== tasks[at].state) tasks[at] = patchTask(tasks[at], { state: input.state }, now, [], statuses)
    const target = tasks[at].state
    input.order.forEach((id, i) => {
      const k = tasks.findIndex((t) => t.id === id)
      if (k !== -1 && tasks[k].state === target) tasks[k] = { ...tasks[k], rank: i + 1 }
    })
    changed()
    return { task: tasks[at] }
  },
  'tasks.statuses': (op: StatusOp) => {
    const change = applyStatusOp(statuses, op)
    statuses = change.statuses
    tasks.forEach((t, i) => (tasks[i] = restateTask(t, statuses, change.moves, now)))
    changed()
    return { statuses }
  },
  'tasks.bots': (input: { id: string }) => {
    const task = tasks[find(input.id)]
    const earlier = [...task.handoffs].reverse().find((x) => x.chat_id)?.chat_id ?? null
    if (DEMO) {
      const bot = (name: string, specialty: string) => ({ name, id: `b-${name}`, agent: 'claude', specialty, paused: false })
      const project = task.project === 'online-store' || task.project === 'docs-site' ? task.project : null
      const all = [bot('online-store', 'Keeps the online store running.'), bot('Orca', ''), bot('docs-site', 'Writes and checks the docs.')]
      return { bots: all, project, main: 'Orca', default: project ?? 'Orca', unreachable: [], error: null, lastChat: earlier, last: null }
    }
    return { bots: [{ name: 'Orca', id: 'b1', agent: 'claude', specialty: '', paused: false }], project: null, main: 'Orca', default: 'Orca', unreachable: [], error: null, lastChat: earlier, last: null }
  },
  // Records the send on the task, as the worker does once orca-tasks send has run.
  'tasks.send': (input: { id: string; bot: string; type: 'handoff' | 'question' | 'status'; chat: 'new' | 'home' | 'last'; state: string | null }) => {
    const at = find(input.id)
    const handoff = { bot: input.bot, bot_id: 'b1', type: input.type, chat: input.chat === 'last' ? ('existing' as const) : input.chat, chat_id: '0bb66c0f-54fa-442a-bc6a-7bba13627dc0', message_id: 'm', subject: tasks[at].title, sent_at: now.toISOString(), by: 'panel' as const, returned_at: null }
    tasks[at] = { ...tasks[at], handoffs: [...tasks[at].handoffs, handoff] }
    if (input.state) tasks[at] = patchTask(tasks[at], { state: input.state }, now, [], statuses)
    changed()
    return { task: tasks[at], handoff }
  },
  'tasks.projectOffer': (input: { id: string; project?: string }) => ({ project: input.project ?? 'planning', error: null, access: null, agents: ['claude', 'codex'], last: null }),
  // Records the workspace on the task, as the worker does once Orca has started it.
  'tasks.sendToProject': (input: { id: string; agent: 'claude' | 'codex'; state: string | null; project?: string }) => {
    const at = find(input.id)
    const project = input.project ?? tasks[at].project ?? 'planning'
    const workspace = { project, project_id: `p-${project}`, workspace_id: `w-${input.id}`, workspace_name: `${input.id}-ws`, terminal_id: null, agent: input.agent, sent_at: now.toISOString(), by: 'board' as const }
    tasks[at] = { ...tasks[at], workspaces: [...(tasks[at].workspaces ?? []), workspace] }
    if (input.state) tasks[at] = patchTask(tasks[at], { state: input.state }, now, [], statuses)
    changed()
    return { task: tasks[at], workspace }
  },
  'tasks.merge': (input: { keep: string; ids: string[]; priority?: string }) => {
    const plan = mergeTasks(tasks[find(input.keep)], input.ids.map((id) => tasks[find(id)]), { priority: input.priority as never }, now, statuses)
    for (const t of [plan.keeper, ...plan.merged]) tasks[find(t.id)] = t
    changed()
    return plan
  },
  // As the worker answers once Claude Code has triaged the status; `window.__triageMode` is
  // 'missing' (not installed), 'timeout', or 'slow' (until cancelled); `window.__triageDelay` ms.
  'tasks.suggestTriage': async (input: { state?: string | null }) => {
    if (!triageRunning) {
      triageRunning = { state: input.state ?? 'todo', started: new Date().toISOString(), until: Date.now() + (w.__triageMode === 'slow' ? 60_000 : Number(w.__triageDelay ?? 250)) }
      keep()
    }
    return finishRun()
  },
  // The run going (or the one kept), never a run of its own.
  'tasks.awaitTriage': async () => {
    if (triageRunning) return finishRun()
    if (!triageFile) throw new Error('Tidy up with AI: there is no run to show.')
    return triageFile
  },
  'tasks.triageState': () => ({ running: triageRunning ? { state: triageRunning.state, batch: 1, batches: 1, started: triageRunning.started } : null, last: triageFile }),
  'tasks.triageReview': (input: { run: string; patch: ReviewPatch }) => ({ review: changeReview(input.run, () => input.patch) }),
  'tasks.cancelTriage': () => {
    const running = triageRunning !== null
    triageAbort?.()
    triageAbort = null
    triageRunning = null
    keep()
    return { cancelled: running }
  },
  // What TaskStore.applyTriage does, without the file: each as an edit, a line in the notes; the
  // review's history as the worker keeps it.
  'tasks.applyTriage': (input: { run: string; runDate: string; items: TriageItem[]; label?: string }) => {
    const result = applyItems(input.run, input.runDate, input.items)
    changeReview(input.run, (review) => appliedPatch(review, result, input.items, input.label))
    keep()
    changed()
    return result
  },
  // As TaskStore.undoTriage, with the store's own restoring.
  'tasks.undoTriage': () => {
    if (!lastTriage) throw new Error('there is no AI triage to undo')
    const run = lastTriage.run
    const file = stubFile()
    const { restored, kept } = restoreEntries(file, lastTriage.entries)
    lastTriage = null
    changeReview(run, (review) => markRestored(review, restored.map((t) => t.id)))
    keep()
    changed()
    return { run, restored, kept }
  },
  // As the worker's ⌘Z and ⇧⌘Z: one action of the review's history.
  'tasks.undoTriageStep': (input: { run: string }) => {
    const action = triageFile?.run === input.run ? reviewOf(triageFile).history?.at(-1) : undefined
    if (!action) throw new Error('Nothing to undo in this review.')
    let restored: Task[] = []
    let kept: { id: string; reason: string }[] = []
    if (action.items.length) {
      // As TaskStore.undoTriageItems: a task with nothing to put back is kept as it is.
      const entries = lastTriage?.run === input.run ? lastTriage.entries : []
      const { picked, kept: left } = undoEntries(tasks, entries, action.items)
      ;({ restored, kept } = restoreEntries(stubFile(), picked))
      kept = [...kept, ...left]
      const rest = entries.filter((e) => !picked.includes(e))
      if (picked.length) lastTriage = rest.length ? { run: input.run, entries: rest } : null
    }
    const review = changeReview(input.run, (r) => undoPatch(r, action, kept.map((k) => k.id)))
    keep()
    changed()
    return { action, restored, kept, review }
  },
  'tasks.redoTriageStep': (input: { run: string; runDate: string }) => {
    const action = triageFile?.run === input.run ? reviewOf(triageFile).redo?.at(-1) : undefined
    if (!action) throw new Error('Nothing to redo in this review.')
    const result = action.items.length ? applyItems(input.run, input.runDate, action.items) : null
    const review = changeReview(input.run, (r) => redoPatch(r, action, result ? markApplied(r, result) : undefined))
    keep()
    changed()
    return { action, skipped: result?.skipped ?? [], review }
  },
  'tasks.reminders': (input: { start?: boolean }) => {
    if (typeof input.start === 'boolean') reminders.start = input.start
    return { start: reminders.start }
  },
  'tasks.openBoard': () => ({ opened: false, reason: 'test' }),
  // As the worker answers, with the real wording: `window.__floating` is the floating workspace's
  // board files (names, or null when unknown), `window.__floatingShown` whether Orca showed it.
  'tasks.openBoardFloating': () => {
    const floating = floatingNow()
    const opened = w.__floatingShown !== false
    return { opened, message: floatingMessage(opened, floating), floating }
  },
  'tasks.boardPlaces': () => ({ floating: floatingNow() }),
  'tasks.navLog': () => ({ logged: true })
}

const w = window as unknown as Record<string, unknown>
w.__calls = calls
w.__tasks = tasks
w.__dropOrder = dropOrder
w.orca = {
  plugin: {
    request: async (name: string, input?: unknown) => {
      // As Orca does: `plugin.request` takes only JSON (z.json()), and says so as "input: Invalid input".
      if (input !== undefined && jsonProblem(input)) throw Object.assign(new Error('input: Invalid input'), { code: 'invalid_params' })
      calls.push({ name, input })
      const handler = handlers[name]
      if (!handler) throw new Error(`no stub for ${name}`)
      // As Orca does: the worker gets a copy of the input and the page a copy of the answer, so
      // neither changes what the other holds.
      const copy = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))
      return copy(await handler(copy(input) as never))
    },
    on: (event: string, fn: (payload: unknown) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), fn])
      return { dispose: () => undefined }
    }
  },
  storage: undefined,
  shell: { openExternal: async () => ({ opened: true }) }
}
