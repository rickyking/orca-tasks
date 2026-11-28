// The orders tasks can be listed in: the person's own (manual: dragged into place), the smart
// order (what to do first, from the due day, the start day and the priority), and plain orders
// by due day, start day or priority. Pure functions shared by the CLI, the sidebar and the board.
//
// The smart order, for open tasks on the run date (see the README):
//   1. overdue, the longest overdue first;
//   2. due on the run date, by time (none last), then priority;
//   3. tasks that can be worked on (no start day, or one on or before the run date): by priority,
//      then due day (none last), then start day (none last), then the manual order;
//   4. tasks that start later: by start day, then priority, then due day, then the manual order.
// On-hold tasks follow, the one waiting longest first; closed tasks last, newest first.

import { orderSection, sectionOf } from './sections.ts'
import { compareKind, comparePriority, compareTasks, isOverdue, startsLater, statusOf } from './tasks.ts'
import type { StatusDef, Task } from './types.ts'

export const SORTS = ['smart', 'manual', 'due', 'start', 'priority'] as const
export type SortMode = (typeof SORTS)[number]

/** The orders the sidebar and the board offer; the CLI has every one of SORTS. */
export const PANEL_SORTS: readonly { id: SortMode; title: string }[] = [
  { id: 'manual', title: 'Manual' },
  { id: 'smart', title: 'Smart' }
]

export interface OrderContext {
  /** The run date, `YYYY-MM-DD`. */
  today: string
  /** The local time, `HH:MM`: a task due on the run date at an earlier time is overdue. */
  time: string
}

/** Where each task is in the manual order of its status (the order the sidebar and the board show
 *  in Manual order): tasks never dragged first, then the dragged ones by rank. */
export function manualPlaces(tasks: readonly Task[], statuses: readonly StatusDef[]): Map<string, number> {
  const byStatus = new Map<string, Task[]>()
  for (const task of tasks) {
    const id = sectionOf(task, statuses)
    const section = byStatus.get(id)
    if (section) section.push(task)
    else byStatus.set(id, [task])
  }
  const places = new Map<string, number>()
  for (const section of byStatus.values()) orderSection(section).forEach((task, i) => places.set(task.id, i))
  return places
}

/** Earlier first, none last. Due and start keys are `YYYY-MM-DD HH:MM` text, which sorts as time. */
function byKey(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

/** A due without a time is due by the end of its day. */
function dueKey(task: Task): string | null {
  return task.due ? `${task.due} ${task.due_time ?? '24:00'}` : null
}

/** A start without a time begins at the start of its day. */
function startKey(task: Task): string | null {
  return task.start ? `${task.start} ${task.start_time ?? '00:00'}` : null
}

/** The manual order between two tasks of the same status, then the one added first. */
function byManual(a: Task, b: Task, places: ReadonlyMap<string, number>): number {
  const pa = places.get(a.id)
  const pb = places.get(b.id)
  if (a.state === b.state && pa !== undefined && pb !== undefined && pa !== pb) return pa - pb
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
}

/** Which of the four groups of the smart order an open task is in, 0 first. */
export function smartGroup(task: Task, ctx: OrderContext): 0 | 1 | 2 | 3 {
  if (isOverdue(task, ctx.today, ctx.time)) return 0
  if (task.due === ctx.today) return 1
  return startsLater(task, ctx.today) ? 3 : 2
}

/** The smart order between two tasks (see the top of this file). */
export function compareSmart(a: Task, b: Task, ctx: OrderContext, places: ReadonlyMap<string, number> = new Map()): number {
  const kind = compareKind(a, b)
  if (kind !== null) return kind
  if (statusOf(a) === 'hold') return (a.held_at ?? '').localeCompare(b.held_at ?? '') || comparePriority(a, b) || byManual(a, b, places)
  const ga = smartGroup(a, ctx)
  const gb = smartGroup(b, ctx)
  if (ga !== gb) return ga - gb
  if (ga === 2) return comparePriority(a, b) || byKey(dueKey(a), dueKey(b)) || byKey(startKey(a), startKey(b)) || byManual(a, b, places)
  if (ga === 3) return byKey(startKey(a), startKey(b)) || comparePriority(a, b) || byKey(dueKey(a), dueKey(b)) || byManual(a, b, places)
  // Overdue, or due on the run date: by due day and time (a day without a time last on its day).
  return byKey(dueKey(a), dueKey(b)) || comparePriority(a, b) || byManual(a, b, places)
}

/**
 * Tasks in an order:
 * - `smart`: see the top of this file;
 * - `manual`: by status, in the person's order of statuses, then each status's manual order;
 * - `due`: open, on hold, closed; by due day and time (none last), priority, age; what `list`
 *   has always printed;
 * - `start`: open, on hold, closed; by start day and time (none last), then as `due`;
 * - `priority`: open, on hold, closed; by priority, then as `due`.
 * `all` is every task (the manual order is worked out over whole statuses, not only the ones
 * listed); default `tasks`.
 */
export function sortTasks(tasks: readonly Task[], mode: SortMode, ctx: OrderContext & { statuses: readonly StatusDef[]; all?: readonly Task[] }): Task[] {
  const list = [...tasks]
  switch (mode) {
    case 'due':
      return list.sort(compareTasks)
    case 'start':
      return list.sort((a, b) => compareKind(a, b) ?? (byKey(startKey(a), startKey(b)) || compareTasks(a, b)))
    case 'priority':
      return list.sort((a, b) => compareKind(a, b) ?? (comparePriority(a, b) || compareTasks(a, b)))
    case 'manual': {
      const places = manualPlaces(ctx.all ?? tasks, ctx.statuses)
      const statusAt = new Map(ctx.statuses.map((s, i) => [s.id, i]))
      const at = (t: Task) => statusAt.get(sectionOf(t, ctx.statuses)) ?? ctx.statuses.length
      return list.sort((a, b) => at(a) - at(b) || (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0))
    }
    case 'smart': {
      const places = manualPlaces(ctx.all ?? tasks, ctx.statuses)
      return list.sort((a, b) => compareSmart(a, b, ctx, places))
    }
  }
}
