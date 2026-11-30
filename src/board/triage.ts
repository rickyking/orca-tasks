// Quick triage: the status menu (a task's coloured dot, or T) also sets the priority, the start day
// and the due day, and stays open between changes. This file has its rules, pure so they are tested
// without a browser (triage.test.ts): the one-click days, the keys, and what each change sends.
//
// Keys, with the menu open or on a focused task:
//   1 2 3 4 0   priority urgent, high, medium, low, none
//   S, D        start or due: the next key picks the day (the menu marks the row)
//     1 2 3       that many days after the reference day
//     M           the Monday after it (the start of the following week)
//     W           seven days after it
//     P           the date picker
//     0           clear
//   X P C       Done, Pending, Cancelled (as on a focused task), in the menu
//   T           open the menu, or close it

import { addDays } from '../core/dates.ts'
import { startProblem } from '../core/tasks.ts'
import type { Priority, Task, TaskPatch } from '../core/types.ts'

export type DateField = 'start' | 'due'

/** The priority keys, in the order the menu shows them. */
export const PRIORITY_KEYS: readonly { key: string; priority: Priority; label: string }[] = [
  { key: '1', priority: 'urgent', label: 'Urgent' },
  { key: '2', priority: 'high', label: 'High' },
  { key: '3', priority: 'medium', label: 'Medium' },
  { key: '4', priority: 'low', label: 'Low' },
  { key: '0', priority: 'none', label: 'None' }
]

/** The key that arms each date row. */
export const FIELD_KEYS: Record<DateField, string> = { start: 's', due: 'd' }

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The weekday of a `YYYY-MM-DD` day, 0 for Sunday. */
function weekday(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d, 12).getDay()
}

/** A day written exactly, with its weekday: `Tue 2026-12-01`. */
export function dayWithWeekday(day: string): string {
  return `${WEEKDAY_NAMES[weekday(day)]} ${day}`
}

/** One of the one-click days. */
export interface DayChoice {
  /** The key that picks it once S or D is pressed. */
  key: string
  day: string
  /** What it is, in words, for its tooltip. */
  words: string
}

/** The one-click days from `referenceDay`: one, two and three days on, the Monday after it, and
 *  one week on. A Sunday's Monday is the next day and a Monday's is a week on; both stay listed,
 *  so each key always means the same thing. */
export function dayChoices(referenceDay: string): DayChoice[] {
  const toMonday = ((8 - weekday(referenceDay)) % 7) || 7
  return [
    { key: '1', day: addDays(referenceDay, 1), words: '1 day on' },
    { key: '2', day: addDays(referenceDay, 2), words: '2 days on' },
    { key: '3', day: addDays(referenceDay, 3), words: '3 days on' },
    { key: 'm', day: addDays(referenceDay, toMonday), words: 'the Monday after' },
    { key: 'w', day: addDays(referenceDay, 7), words: '1 week on' }
  ]
}

/** What a key does in the triage grammar, given the date row S or D armed (or null). */
export type TriageStep =
  | { kind: 'priority'; priority: Priority }
  /** Arm a date row (null: disarm). */
  | { kind: 'arm'; field: DateField | null }
  | { kind: 'day'; field: DateField; choice: string }
  | { kind: 'pick'; field: DateField }
  | { kind: 'clear'; field: DateField }
  | { kind: 'status'; status: 'done' | 'hold' | 'cancelled' }
  | { kind: 'close' }

/** What `key` does with the menu open; null for a key the menu leaves alone (arrows, Enter). */
export function triageKey(key: string, armed: DateField | null): TriageStep | null {
  const k = key.length === 1 ? key.toLowerCase() : key
  if (armed) {
    if (['1', '2', '3', 'm', 'w'].includes(k)) return { kind: 'day', field: armed, choice: k }
    if (k === 'p') return { kind: 'pick', field: armed }
    if (k === '0') return { kind: 'clear', field: armed }
    if (k === 'Escape') return { kind: 'arm', field: null }
  }
  if (k === FIELD_KEYS.start || k === FIELD_KEYS.due) {
    const field: DateField = k === FIELD_KEYS.start ? 'start' : 'due'
    return { kind: 'arm', field: armed === field ? null : field }
  }
  const priority = PRIORITY_KEYS.find((p) => p.key === k)
  if (priority) return { kind: 'priority', priority: priority.priority }
  if (k === 'x') return { kind: 'status', status: 'done' }
  if (k === 'p') return { kind: 'status', status: 'hold' }
  if (k === 'c') return { kind: 'status', status: 'cancelled' }
  if (k === 't') return { kind: 'close' }
  return null
}

type DateFields = Pick<Task, 'due' | 'due_time' | 'start' | 'start_time'>

/** The change setting `field` to `day` (null clears it) makes, as the details pane makes it: a day
 *  keeps the time it had, and clearing the day clears its time. */
export function datePatch(field: DateField, day: string | null, task: DateFields): TaskPatch {
  return field === 'due' ? { due: day, due_time: day ? task.due_time : null } : { start: day, start_time: day ? (task.start_time ?? null) : null }
}

/** Why `day` cannot be the task's `field` (the start after the due), or null when it fits. */
export function dayProblem(field: DateField, day: string, task: DateFields): string | null {
  return startProblem({ start: task.start ?? null, start_time: task.start_time ?? null, due: task.due, due_time: task.due_time, ...datePatch(field, day, task) })
}
