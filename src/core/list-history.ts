// ⌘Z for the list and the board: the changes made from a task's status menu and quick triage
// (status, priority, start, due, Done and reopen), each with the task as it was before and after,
// so they can be taken back and taken again one at a time. The worker keeps this history in
// `list-history.json` beside the tasks, so the sidebar, the board and the floating workspace
// share it and it outlasts the panel. Pure, with no Node imports, so the page's test stand-in uses
// it too (list-history.test.ts).

import type { Task } from './types.ts'

/** The history's file in the tasks folder. */
export const LIST_HISTORY_FILE = 'list-history.json'

/** How many steps are kept each way; older ones drop off. */
export const KEEP_STEPS = 50

/** One change: what it was ("Priority high on "Pay the invoice""), and its task before and after. */
export interface ListStep {
  label: string
  before: Task
  after: Task
}

/** The steps ⌘Z can take back (the last at the end) and those ⇧⌘Z can take again. */
export interface ListHistory {
  undo: ListStep[]
  redo: ListStep[]
}

export function emptyHistory(): ListHistory {
  return { undo: [], redo: [] }
}

/** The history as read from its file: anything that is not a list of steps reads as none. */
export function readHistory(raw: unknown): ListHistory {
  const steps = (value: unknown): ListStep[] =>
    Array.isArray(value)
      ? value.filter((s): s is ListStep => !!s && typeof s === 'object' && typeof s.label === 'string' && isTask(s.before) && isTask(s.after) && s.before.id === s.after.id).slice(-KEEP_STEPS)
      : []
  const h = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return { undo: steps(h.undo), redo: steps(h.redo) }
}

function isTask(value: unknown): value is Task {
  return !!value && typeof value === 'object' && typeof (value as Task).id === 'string' && typeof (value as Task).updated_at === 'string'
}

/** The history with `step` added: the last of at most KEEP_STEPS, and nothing left to redo. A
 *  change that changed nothing (the same updated_at) adds nothing. */
export function recorded(history: ListHistory, step: ListStep): ListHistory {
  if (step.before.updated_at === step.after.updated_at) return history
  return { undo: [...history.undo, step].slice(-KEEP_STEPS), redo: [] }
}

/** What ⌘Z (`undo`) or ⇧⌘Z (`redo`) would take: the step, the copy of its task to put back, and
 *  the updated_at the task must still have (else it changed since and is left as it is). */
export function nextStep(history: ListHistory, way: 'undo' | 'redo'): { step: ListStep; copy: Task; expect: string; fields: string[] } | null {
  const step = history[way].at(-1)
  if (!step) return null
  const fields = changedFields(step.before, step.after)
  return way === 'undo' ? { step, copy: step.before, expect: step.after.updated_at, fields } : { step, copy: step.after, expect: step.before.updated_at, fields }
}

/** The fields a step changed (updated_at among them): only these are put back, so what changes
 *  a task without its updated_at (a drag's rank) stays. */
export function changedFields(before: Task, after: Task): string[] {
  const a = before as unknown as Record<string, unknown>
  const b = after as unknown as Record<string, unknown>
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
}

/** The history once `step`, the last of `way`, was taken (it moves to the other list) or, when
 *  its task had changed since, dropped. */
export function stepped(history: ListHistory, way: 'undo' | 'redo', step: ListStep, taken: boolean): ListHistory {
  const onto = (list: ListStep[]) => (taken ? [...list, step].slice(-KEEP_STEPS) : list)
  return way === 'undo' ? { undo: history.undo.slice(0, -1), redo: onto(history.redo) } : { undo: onto(history.undo), redo: history.redo.slice(0, -1) }
}

/** Puts the `fields` of `copy` back on its task in `tasks` when that task still has updated_at
 *  `expect` (a field `copy` lacks is removed); answers why not otherwise (null when put back). */
export function putBack(tasks: Task[], copy: Task, expect: string, fields: readonly string[]): string | null {
  const at = tasks.findIndex((t) => t.id === copy.id)
  if (at === -1) return 'it was deleted since'
  if (tasks[at].updated_at !== expect) return 'it changed since'
  const next = { ...tasks[at] } as unknown as Record<string, unknown>
  const from = copy as unknown as Record<string, unknown>
  for (const k of fields) {
    if (k in from) next[k] = from[k]
    else delete next[k]
  }
  tasks[at] = next as unknown as Task
  return null
}
