// What Tidy up with AI (AI triage until 1.0.0) shares between the worker, the CLI and the panel,
// with no Node imports so the panel's page can load it: the shape of a run, its suggestions and its
// duplicates, the review order, the rows a suggestion shows (before → after), the line accepting
// one adds to a task's notes, and the check of changes sent to apply. Running the agent and checking
// its answer are in ai-triage.ts.

import { dayWithWeekday, isDay } from './dates.ts'
import { PRIORITY_RANK } from './tasks.ts'
import { PRIORITIES, type Priority, type StatusDef } from './types.ts'

/** The changes a suggestion makes when accepted. Days are `YYYY-MM-DD`. */
export interface TriageChanges {
  priority?: Priority
  start?: string
  due?: string
  /** A status id: a hold status (with `waiting_on`) in a suggestion; a done or cancelled one only
   *  when the person confirmed the close flag. */
  state?: string
  waiting_on?: string
  project?: string
}

/** A task's fields a suggestion can change, as they were when it was made. */
export interface TriageBefore {
  priority: Priority
  start: string | null
  due: string | null
  state: string
  state_name: string
  waiting_on: string | null
  project: string | null
}

export interface TriageSuggestion {
  id: string
  title: string
  before: TriageBefore
  /** What accepting it sets. */
  changes: TriageChanges
  /** The words of the task's own title, notes or source the due day comes from. */
  due_from: string | null
  /** Done or cancelled: shown for the person to confirm, never applied with the rest. */
  close: { state: string; name: string; kind: 'done' | 'cancelled' } | null
  /** Why the task looks safe to delete (an empty test task, one its own text calls obsolete):
   *  shown for the person to press Delete, never done for them. Missing in runs kept by 0.9.1. */
  delete_reason?: string | null
  /** Open tasks it may duplicate: only in runs kept before 1.0.0, which found duplicates per
   *  task; since then they are the run's `merges`. */
  duplicates: string[]
  reason: string
  /** 0 to 1. */
  confidence: number
  /** The task's updated_at when it was read: a task changed since is not changed by accepting. */
  based_on: string
}

export interface TriageResult {
  /** Tells runs apart: accepting several suggestions of one run is undone in one step. */
  run: string
  /** The day the suggestions were made for (`YYYY-MM-DD`). */
  run_date: string
  status: { id: string; name: string }
  suggestions: TriageSuggestion[]
  /** What was dropped from the agent's answer, and why. */
  warnings: string[]
  /** How many tasks were triaged. */
  considered: number
  /** How many times the agent ran. */
  batches: number
  agent: string
  /** Groups of open tasks that look like one task, since 1.0.0 (missing in runs kept before:
   *  none). */
  merges?: TidyMerge[]
  /** Where the person is in reviewing it, kept beside the run so leaving the panel and coming
   *  back reopens it as it was. Missing in runs kept by 0.9.0: read as closed, nothing decided. */
  review?: TriageReview
}

/** A group of open tasks that look like one task (since 1.0.0): merging folds the others into
 *  the one to keep. Its row in the review is `key`. */
export interface TidyMerge {
  /** The row's key in the review (`merge:<the task to keep, as suggested>`); never a task id. */
  key: string
  /** Two or more task ids, the one to keep first. */
  ids: string[]
  keep: string
  /** One line: why they look like the same task. */
  reason: string
  /** 0 to 1. */
  confidence: number
  /** Each task's updated_at when it was read: a group with a task changed since is not merged. */
  based_on: Record<string, string>
}

/** How the person set a duplicate row up before merging (its editor): the task to keep, and the
 *  due day and priority the kept task gets (as `orca-tasks merge` takes them). */
export interface MergePick {
  keep: string
  due: 'earliest' | 'keep' | 'none'
  priority: 'highest' | 'keep'
}

/** What a duplicate row does: merge the group, merge it and mark the kept task done, or delete the
 *  others without merging. */
export type MergeMode = 'merge' | 'done' | 'delete'

/** The review's row key of a duplicate group. */
export function mergeKey(keep: string): string {
  return `merge:${keep}`
}

/** One row of the review: waiting for the person (the default), accepted, skipped, being edited,
 *  deleted, or marked done (its task moved to Done from the review). */
export type TriageRowState = 'pending' | 'accepted' | 'skipped' | 'editing' | 'deleted' | 'done'

/** The person's decisions on a run's suggestions. */
export interface TriageReview {
  /** The review is shown: it reopens when the panel comes back, while rows still wait. */
  open: boolean
  /** By task id; a task not named waits. */
  rows: Record<string, TriageRowState>
  /** The changes as the person edited them, by task id (else the suggestion's own). */
  edits: Record<string, TriageChanges>
  /** A duplicate row as the person set it up, by its key (else as suggested). Since 1.0.0. */
  picks?: Record<string, MergePick>
  /** Why applying a row was refused, by task id (the row waits again). */
  failed: Record<string, string>
  /** The actions taken in the review, the last one at the end, for ⌘Z to step back through. Missing in
   *  runs kept by 0.9.3 (which drops it when it writes): nothing to step back through. */
  history?: ReviewAction[]
  /** The actions ⌘Z took back, the last one at the end, for ⇧⌘Z to take again. */
  redo?: ReviewAction[]
}

/** One task to change in the file: a suggestion's changes, Done, or Delete; or (since 1.0.0) a
 *  duplicate group to merge, whose `id` is its row's key. */
export type TriageItem =
  | ({ id: string; based_on?: string | null; merge?: never } & (
      | { changes: TriageChanges; done?: never; delete?: never }
      | { done: true; changes?: never; delete?: never }
      | { delete: true; changes?: never; done?: never }
    ))
  | { id: string; merge: MergeItem; based_on?: never; changes?: never; done?: never; delete?: never }

/** One task's item: a suggestion's changes, Done, or Delete (not a duplicate group). */
export type TaskItem = Exclude<TriageItem, { merge: MergeItem }>

/** What ⌘Z puts back for `items` of a run, from its kept `entries`: each task's entries, and the
 *  items left as they are (by item id), with why. A duplicate group goes back whole or not at
 *  all: when one of its tasks changed or is back since, none of them is put back. */
export function undoEntries<E extends { id: string; at: string; deleted?: true }>(tasks: readonly { id: string; updated_at: string }[], entries: readonly E[], items: readonly TriageItem[]): { picked: E[]; kept: { id: string; reason: string }[] } {
  const kept: { id: string; reason: string }[] = []
  const picked: E[] = []
  for (const item of items) {
    const ids = itemTasks(item)
    const mine = entries.filter((e) => ids.includes(e.id))
    // Nothing to put back (undone already, by Undo last tidy-up or another run): left as it is.
    if (mine.length === 0) kept.push({ id: item.id, reason: 'its change was undone already' })
    else if (item.merge) {
      const stuck = mine.find((e) => !e.deleted && tasks.find((t) => t.id === e.id)?.updated_at !== e.at)
      const back = mine.find((e) => e.deleted && tasks.some((t) => t.id === e.id))
      if (stuck) kept.push({ id: item.id, reason: `${stuck.id} changed or was deleted since; merge or split them by hand` })
      else if (back) kept.push({ id: item.id, reason: `a task with the id ${back.id} is in the list again` })
      else picked.push(...mine)
    } else picked.push(...mine)
  }
  return { picked, kept }
}

/** A duplicate group to apply: the task to keep, the others, how, and each task's updated_at when
 *  read (a group with a task changed since is refused whole). */
export interface MergeItem {
  keep: string
  others: string[]
  mode: MergeMode
  due: MergePick['due']
  priority: MergePick['priority']
  based_on: Record<string, string>
}

/** The tasks an item changes: its task, or a duplicate group's tasks (the kept one first). */
export function itemTasks(item: TriageItem): string[] {
  return item.merge ? [item.merge.keep, ...item.merge.others] : [item.id]
}

/** One action taken in the review (Accept, Accept as edited, Mark Cancelled, Done, Delete, Skip,
 *  Restore, or Accept all shown as one), for ⌘Z: what it changed and the rows before and after. */
export interface ReviewAction {
  /** What it was, as the undo notice names it: `Done on "Pay the invoice"`. */
  label: string
  /** The tasks it changed in the file, as they were sent to apply; none for Skip and Restore. */
  items: TriageItem[]
  /** Each row it changed: before, and after. */
  rows: Record<string, { before: TriageRowState; after: TriageRowState }>
}

/** A change to a review: the fields given replace those of the rows named; `null` clears a row's
 *  edit or failure. `action` adds an action to the history (and drops what Redo had);
 *  `history` and `redo` replace those lists. */
export interface ReviewPatch {
  open?: boolean
  rows?: Record<string, TriageRowState>
  edits?: Record<string, TriageChanges | null>
  picks?: Record<string, MergePick | null>
  failed?: Record<string, string | null>
  action?: ReviewAction
  history?: ReviewAction[]
  redo?: ReviewAction[]
}

/** A review with nothing decided. */
export function emptyReview(open: boolean): TriageReview {
  return { open, rows: {}, edits: {}, picks: {}, failed: {}, history: [], redo: [] }
}

/** A run's review, also for a run kept by 0.9.0 (none). */
export function reviewOf(result: TriageResult): TriageReview {
  return { ...emptyReview(false), ...result.review }
}

/** The review with `patch` applied. */
export function patchReview(review: TriageReview, patch: ReviewPatch): TriageReview {
  const merge = <T>(into: Record<string, T>, from: Record<string, T | null> | undefined): Record<string, T> => {
    const out = { ...into }
    for (const [id, value] of Object.entries(from ?? {})) {
      if (value === null) delete out[id]
      else out[id] = value
    }
    return out
  }
  const history = patch.history ?? review.history ?? []
  return {
    open: patch.open ?? review.open,
    rows: merge(review.rows, patch.rows),
    edits: merge(review.edits, patch.edits),
    picks: merge(review.picks ?? {}, patch.picks),
    failed: merge(review.failed, patch.failed),
    history: patch.action ? [...history, patch.action] : history,
    redo: patch.action ? [] : (patch.redo ?? review.redo ?? [])
  }
}

/** The action an apply took, for the history: the items applied, done or deleted (not those
 *  refused), and their rows before and after; null when none was. */
export function appliedAction(label: string, review: TriageReview, items: readonly TriageItem[], marks: ReviewPatch): ReviewAction | null {
  const taken = items.filter((item) => marks.rows?.[item.id] !== undefined && isSettled(marks.rows[item.id]))
  if (taken.length === 0) return null
  return { label, items: taken, rows: Object.fromEntries(taken.map((item) => [item.id, { before: waitingState(review.rows[item.id]), after: marks.rows?.[item.id] as TriageRowState }])) }
}

/** The patch for an apply (markApplied) and, when it came from the review (`label`), the action it
 *  adds to the history: what the worker, the panel and the test stand-in all keep. */
export function appliedPatch(review: TriageReview, result: Parameters<typeof markApplied>[1], items: readonly TriageItem[], label?: string): ReviewPatch {
  const marks = markApplied(review, result)
  const action = label ? appliedAction(label, review, items, marks) : null
  return action ? { ...marks, action } : marks
}

/** The patch for a Skip (or a Restore, `skip` false) of the row `id`, as one action of the
 *  history named `label`. */
export function skipPatch(review: TriageReview, id: string, skip: boolean, label: string): ReviewPatch {
  const after: TriageRowState = skip ? 'skipped' : 'pending'
  return { rows: { [id]: after }, action: { label, items: [], rows: { [id]: { before: waitingState(review.rows[id]), after } } } }
}

/** The row state an action puts back: as it was, an editor closed (its edits stay). */
function waitingState(row: TriageRowState | undefined): TriageRowState {
  return !row || row === 'editing' ? 'pending' : row
}

/** The patch taking back `action` (⌘Z): its rows as they were, except those whose task could not
 *  be put back (`kept`, changed since); it moves from the history to Redo, unless none of its
 *  tasks could be put back. */
export function undoPatch(review: TriageReview, action: ReviewAction, kept: readonly string[] = []): ReviewPatch {
  const rows = Object.fromEntries(Object.entries(action.rows).filter(([id]) => !kept.includes(id)).map(([id, r]) => [id, r.before]))
  // Redo takes again only what was put back.
  const back: ReviewAction = { ...action, items: action.items.filter((item) => !kept.includes(item.id)), rows: Object.fromEntries(Object.entries(action.rows).filter(([id]) => !kept.includes(id))) }
  const none = action.items.length > 0 && back.items.length === 0
  return { rows, history: (review.history ?? []).slice(0, -1), redo: none ? (review.redo ?? []) : [...(review.redo ?? []), back] }
}

/** The patch taking `action` again (⇧⌘Z) once its tasks are applied again (`marks`, from
 *  markApplied; none for Skip and Restore): it moves from Redo back to the history. */
export function redoPatch(review: TriageReview, action: ReviewAction, marks: ReviewPatch = {}): ReviewPatch {
  const rows = action.items.length ? (marks.rows ?? {}) : Object.fromEntries(Object.entries(action.rows).map(([id, r]) => [id, r.after]))
  // Taken again only when something of it applied (its tasks unchanged since): else it is dropped.
  const taken = action.items.length === 0 || action.items.some((item) => isSettled(marks.rows?.[item.id]))
  return { rows, failed: marks.failed, history: taken ? [...(review.history ?? []), action] : (review.history ?? []), redo: (review.redo ?? []).slice(0, -1) }
}

/** Whether a row is settled: its task was changed (accepted), marked done or deleted from the
 *  review. */
export function isSettled(row: TriageRowState | undefined): boolean {
  return row === 'accepted' || row === 'deleted' || row === 'done'
}

/** What an apply did to duplicate rows (by key): merged (accepted), merged and done, or the others
 *  deleted. */
export type MergeOutcome = { id: string; row: 'accepted' | 'done' | 'deleted' }

/** The patch for an apply: applied rows accepted, done ones done, deleted ones deleted (each
 *  loses its failure), refused ones waiting with why, unless already settled (a second press). */
export function markApplied(review: TriageReview, result: { applied: readonly { id: string }[]; done: readonly { id: string }[]; deleted: readonly { id: string }[]; merges?: readonly MergeOutcome[]; skipped?: readonly { id: string; reason: string }[] }): ReviewPatch {
  const rows: Record<string, TriageRowState> = {}
  const failed: Record<string, string | null> = {}
  for (const t of result.applied) [rows[t.id], failed[t.id]] = ['accepted', null]
  for (const t of result.done) [rows[t.id], failed[t.id]] = ['done', null]
  for (const t of result.deleted) [rows[t.id], failed[t.id]] = ['deleted', null]
  for (const m of result.merges ?? []) [rows[m.id], failed[m.id]] = [m.row, null]
  for (const k of result.skipped ?? []) if (!isSettled(review.rows[k.id])) [rows[k.id], failed[k.id]] = ['pending', k.reason]
  return { rows, failed }
}

/** The patch for tasks put back by Undo last triage: a settled row waits again (a skipped one
 *  stays skipped), and nothing is left to step back or forward through. */
export function markRestored(review: TriageReview, ids: readonly string[]): ReviewPatch {
  return { rows: Object.fromEntries(ids.filter((id) => isSettled(review.rows[id])).map((id) => [id, 'pending'])), history: [], redo: [] }
}

/** Each task's updated_at by id, to tell whether a suggestion still fits. */
export function stampsOf(tasks: readonly { id: string; updated_at: string }[]): ReadonlyMap<string, string> {
  return new Map(tasks.map((t) => [t.id, t.updated_at]))
}

/** Whether a suggestion still fits its task: the task is there and unchanged since it was read. */
export function stillApplies(s: TriageSuggestion, stamps: ReadonlyMap<string, string>): boolean {
  return stamps.get(s.id) === s.based_on
}

/** Whether a row waits for the person: not accepted or skipped (nor, without `editing`, being
 *  edited), with something to accept, and its task unchanged since the run. */
export function isWaiting(s: TriageSuggestion, review: TriageReview, stamps: ReadonlyMap<string, string>, editing = true): boolean {
  const row = review.rows[s.id] ?? 'pending'
  const changes = review.edits[s.id] ?? s.changes
  return (row === 'pending' || (editing && row === 'editing')) && (Object.keys(changes).length > 0 || s.close !== null || Boolean(s.delete_reason)) && stillApplies(s, stamps)
}

/** Whether a duplicate group still fits: each of its tasks is there and unchanged since the run. */
export function mergeApplies(m: TidyMerge, stamps: ReadonlyMap<string, string>): boolean {
  return m.ids.every((id) => stamps.get(id) === m.based_on[id])
}

/** Whether a duplicate row waits for the person (as isWaiting). */
export function mergeWaiting(m: TidyMerge, review: TriageReview, stamps: ReadonlyMap<string, string>, editing = true): boolean {
  const row = review.rows[m.key] ?? 'pending'
  return (row === 'pending' || (editing && row === 'editing')) && mergeApplies(m, stamps)
}

/** How a duplicate row merges: as the person set it up, else as suggested (the earliest due day
 *  and the highest priority, as `orca-tasks merge` does by default). */
export function mergePick(m: TidyMerge, review: TriageReview): MergePick {
  return review.picks?.[m.key] ?? { keep: m.keep, due: 'earliest', priority: 'highest' }
}

/** The item applying a duplicate row in `mode`, as set up. */
export function mergeItem(m: TidyMerge, review: TriageReview, mode: MergeMode): TriageItem {
  const pick = mergePick(m, review)
  return { id: m.key, merge: { keep: pick.keep, others: m.ids.filter((id) => id !== pick.keep), mode, due: pick.due, priority: pick.priority, based_on: m.based_on } }
}

/** The rows of a run still waiting for the person: its suggestions, and (since 1.0.0) its
 *  duplicate groups. */
export function waitingRows(result: TriageResult, stamps: ReadonlyMap<string, string>): (TriageSuggestion | TidyMerge)[] {
  const review = reviewOf(result)
  return [...(result.merges ?? []).filter((m) => mergeWaiting(m, review, stamps)), ...result.suggestions.filter((s) => isWaiting(s, review, stamps))]
}

/** At most this many tasks go to the agent at once; more are triaged in batches. */
export const BATCH_SIZE = 40
/** The first words of the line accepting a suggestion adds to the task's notes. */
export const NOTE_PREFIX = 'AI tidy-up'
/** The same line's first words as written before 1.0.0: replaced the same way. */
const OLD_NOTE_PREFIX = 'AI triage'


/** The review order: by the start day it ends up with (none last), then the most pressing, then
 *  the title. Fixed once shown: accepting a suggestion does not move it. */
export function reviewOrder(suggestions: readonly TriageSuggestion[]): TriageSuggestion[] {
  const startOf = (s: TriageSuggestion) => s.changes.start ?? s.before.start ?? '9999-99-99'
  const priorityOf = (s: TriageSuggestion) => PRIORITY_RANK[s.changes.priority ?? s.before.priority]
  return [...suggestions].sort((a, b) => startOf(a).localeCompare(startOf(b)) || priorityOf(a) - priorityOf(b) || a.title.localeCompare(b.title))
}

/** The line accepting a suggestion adds to the task's notes, saying what it changed. */
export function triageNote(changes: TriageChanges, statuses: readonly StatusDef[], runDate: string): string {
  const parts: string[] = []
  if (changes.priority) parts.push(`priority ${changes.priority}`)
  if (changes.start) parts.push(`start ${dayWithWeekday(changes.start)}`)
  if (changes.due) parts.push(`due ${dayWithWeekday(changes.due)}`)
  if (changes.state) parts.push(`status ${statuses.find((s) => s.id === changes.state)?.name ?? changes.state}${changes.waiting_on ? ` (waiting on ${changes.waiting_on})` : ''}`)
  if (changes.project) parts.push(`project ${changes.project}`)
  return `${NOTE_PREFIX} ${dayWithWeekday(runDate)}: ${parts.join(', ')}`
}

/** The notes with the line: in place of an earlier such line at the end (also one written before
 *  1.0.0), else after the notes. */
export function withTriageNote(notes: string, note: string): string {
  const lines = notes.replace(/\s+$/, '').split('\n')
  if ([NOTE_PREFIX, OLD_NOTE_PREFIX].some((prefix) => lines.at(-1)?.startsWith(`${prefix} `))) lines.pop()
  const body = lines.join('\n').replace(/\s+$/, '')
  return body ? `${body}\n\n${note}` : note
}

/** Checks changes given to apply (by the panel or the CLI): known fields, exact days, known
 *  statuses. Answers the problem, or null. */
export function changesProblem(changes: unknown, statuses: readonly StatusDef[]): string | null {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return 'changes must be an object'
  const c = changes as Record<string, unknown>
  for (const key of Object.keys(c)) if (!['priority', 'start', 'due', 'state', 'waiting_on', 'project'].includes(key)) return `unknown field ${key}`
  if (c.priority !== undefined && !(PRIORITIES as readonly unknown[]).includes(c.priority)) return `priority must be one of ${PRIORITIES.join(', ')}`
  for (const key of ['start', 'due'] as const) if (c[key] !== undefined && (typeof c[key] !== 'string' || !isDay(c[key] as string))) return `${key} must be a day, YYYY-MM-DD`
  if (c.state !== undefined && (typeof c.state !== 'string' || !statuses.some((s) => s.id === c.state))) return `no status ${String(c.state)}`
  for (const key of ['waiting_on', 'project'] as const) if (c[key] !== undefined && (typeof c[key] !== 'string' || (c[key] as string).trim() === '')) return `${key} must be text`
  if (Object.keys(c).length === 0) return 'nothing to change'
  return null
}


/** A day as triage shows it, with its weekday (`Wed 2026-12-02`); a dash for none. */
export function shownDay(day: string | null | undefined): string {
  return day ? dayWithWeekday(day.slice(0, 10)) : '—'
}

/** A priority as triage shows it: `High`, `None`. */
export function priorityLabel(p: Priority): string {
  return p[0].toUpperCase() + p.slice(1)
}

/** One change a suggestion makes, as the review and the CLI show it. */
export interface ChangeRow {
  label: 'Priority' | 'Start' | 'Due' | 'Status' | 'Project'
  before: string
  after: string
  /** Where a due day comes from, or what a hold status waits on. */
  note: string | null
}

/** What `changes` does to the task `s` was made for, as before → after rows. */
export function changeRows(s: TriageSuggestion, changes: TriageChanges, statusName: (id: string) => string): ChangeRow[] {
  const rows: ChangeRow[] = []
  if (changes.priority) rows.push({ label: 'Priority', before: priorityLabel(s.before.priority), after: priorityLabel(changes.priority), note: null })
  if (changes.start) rows.push({ label: 'Start', before: shownDay(s.before.start), after: shownDay(changes.start), note: null })
  if (changes.due) rows.push({ label: 'Due', before: shownDay(s.before.due), after: shownDay(changes.due), note: changes.due === s.changes.due && s.due_from ? `from "${s.due_from}"` : null })
  if (changes.state) rows.push({ label: 'Status', before: s.before.state_name, after: statusName(changes.state), note: changes.waiting_on ? `waiting on ${changes.waiting_on}` : null })
  if (changes.project) rows.push({ label: 'Project', before: s.before.project ?? '—', after: changes.project, note: null })
  return rows
}
