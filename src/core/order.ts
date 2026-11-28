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

import { dueInstant, startInstant } from './dates.ts'
import { orderSection, sectionOf } from './sections.ts'
import { compareTasks, isOverdue, startsLater, statusOf } from './tasks.ts'
import type { Priority, StatusDef, Task } from './types.ts'

export const SORTS = ['smart', 'manual', 'due', 'start', 'priority'] as const
export type SortMode = (typeof SORTS)[number]

/** The orders the sidebar and the board offer; the CLI has every one of SORTS. */
export const PANEL_SORTS: readonly { id: SortMode; title: string }[] = [
  { id: 'manual', title: 'Manual' },
  { id: 'smart', title: 'Smart' }
]

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
const KIND_RANK = { open: 0, hold: 1, done: 2 }

export interface OrderContext {
  /** The run date, `YYYY-MM-DD`. */
  today: string
  /** The local time, `HH:MM`: a task due on the run date at an earlier time is overdue. */
  time: string
  /** Each task's place in the manual order of its status (0 first); from manualPlaces(). */
  manual?: ReadonlyMap<string, number>
}

/** Where each task is in the manual order of its status (the order the sidebar and the board show
 *  in Manual order): tasks never dragged first, then the dragged ones by rank. */
export function manualPlaces(tasks: readonly Task[], statuses: readonly StatusDef[]): Map<string, number> {
  const byStatus = new Map<string, Task[]>()
  for (const task of tasks) {
    const id = sectionOf(task, statuses)
    byStatus.set(id, [...(byStatus.get(id) ?? []), task])
  }
  const places = new Map<string, number>()
  for (const section of byStatus.values()) orderSection(section).forEach((task, i) => places.set(task.id, i))
  return places
}

/** Earlier first, none last. */
function byInstant(a: number | null, b: number | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a - b
}

function dueAt(task: Task): number | null {
  return task.due ? dueInstant(task.due, task.due_time).getTime() : null
}

function startAt(task: Task): number | null {
  return task.start ? startInstant(task.start, task.start_time ?? null).getTime() : null
}

function byPriority(a: Task, b: Task): number {
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
}

/** The manual order between two tasks of the same status, then the one added first. */
function byManual(a: Task, b: Task, ctx: OrderContext): number {
  const pa = ctx.manual?.get(a.id)
  const pb = ctx.manual?.get(b.id)
  if (a.state === b.state && pa !== undefined && pb !== undefined && pa !== pb) return pa - pb
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
}

/** Which of the four groups of the smart order an open task is in, 0 first. */
export function smartGroup(task: Task, ctx: OrderContext): 0 | 1 | 2 | 3 {
  if (isOverdue(task, ctx.today, ctx.time)) return 0
  if (task.due === ctx.today) return 1
  return startsLater(task, ctx.today) ? 3 : 2
}

function smartOpen(a: Task, b: Task, ctx: OrderContext): number {
  const ga = smartGroup(a, ctx)
  const gb = smartGroup(b, ctx)
  if (ga !== gb) return ga - gb
  switch (ga) {
    case 0:
    case 1:
      // A due day without a time is due by its end, so on the run date it comes after the times.
      return byInstant(dueAt(a), dueAt(b)) || byPriority(a, b) || byManual(a, b, ctx)
    case 2:
      return byPriority(a, b) || byInstant(dueAt(a), dueAt(b)) || byInstant(startAt(a), startAt(b)) || byManual(a, b, ctx)
    case 3:
      return byInstant(startAt(a), startAt(b)) || byPriority(a, b) || byInstant(dueAt(a), dueAt(b)) || byManual(a, b, ctx)
  }
}

/** Open first, then on hold, then closed; closed ones newest first whatever the order. */
function byKind(a: Task, b: Task): number | null {
  const ka = KIND_RANK[statusOf(a)]
  const kb = KIND_RANK[statusOf(b)]
  if (ka !== kb) return ka - kb
  if (ka === 2) return (b.closed_at ?? b.done_at ?? '').localeCompare(a.closed_at ?? a.done_at ?? '') || a.id.localeCompare(b.id)
  return null
}

/** The smart order between two tasks (see the top of this file). */
export function compareSmart(a: Task, b: Task, ctx: OrderContext): number {
  const kind = byKind(a, b)
  if (kind !== null) return kind
  if (statusOf(a) === 'hold') return (a.held_at ?? '').localeCompare(b.held_at ?? '') || byPriority(a, b) || byManual(a, b, ctx)
  return smartOpen(a, b, ctx)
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
      return list.sort((a, b) => byKind(a, b) ?? (byInstant(startAt(a), startAt(b)) || compareTasks(a, b)))
    case 'priority':
      return list.sort((a, b) => byKind(a, b) ?? (byPriority(a, b) || compareTasks(a, b)))
    case 'manual': {
      const places = manualPlaces(ctx.all ?? tasks, ctx.statuses)
      const statusAt = new Map(ctx.statuses.map((s, i) => [s.id, i]))
      const at = (t: Task) => statusAt.get(sectionOf(t, ctx.statuses)) ?? ctx.statuses.length
      return list.sort((a, b) => at(a) - at(b) || (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0))
    }
    case 'smart': {
      const full = { ...ctx, manual: ctx.manual ?? manualPlaces(ctx.all ?? tasks, ctx.statuses) }
      return list.sort((a, b) => compareSmart(a, b, full))
    }
  }
}
