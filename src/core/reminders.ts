// Which reminders the worker sends, and what they say. Pure functions: the worker reads the task
// file and `reminders.json`, asks these, writes what they answer and shows the notifications.
//
// - Due: an open task (not on hold) comes due: at its due time, or at the reminder time on its due
//   day when it has none. Once per due (day and time): a new due reminds again.
// - Start (since 0.7.0): an open task (not on hold) reaches its start day: at its start time, or
//   at the reminder time on that day when it has none. Once per start day. None when due
//   reminders are on and its due reminder comes at the same moment or before: that one says it.
// - Off: a kind switched off sends nothing, but what comes meanwhile is still recorded, so
//   switching it on again sends nothing from before.
// - Late: a reminder more than 12 hours late (the computer slept, Orca was closed) is not sent,
//   only recorded. The first look ever (no reminders.json) records what already came due and
//   sends nothing.

import { dayTime, localDay, remindInstant } from './dates.ts'
import { isClosed } from './tasks.ts'
import type { Task } from './types.ts'

/** A reminder more than this late is dropped, not sent. */
const REMINDER_LATE_MS = 12 * 3_600_000

/** What `reminders.json` holds: what was reminded about, by task id. */
export interface ReminderState {
  /** Task id -> the due (`day` or `day@HH:MM`) it was reminded for. */
  sent: Record<string, string>
  /** Task id -> the start day it was reminded for. Since 0.7.0; read as none without it. */
  started: Record<string, string>
}

export interface ReminderOptions {
  /** `HH:MM`: when a task without a time is reminded about on its day. */
  morning: string
  /** Due reminders are on. */
  due: boolean
  /** Start reminders are on. */
  start: boolean
}

export interface ReminderRound {
  /** What to keep in reminders.json. */
  state: ReminderState
  /** Whether it differs from what was read (or there was none). */
  changed: boolean
  /** Tasks to remind about now. */
  due: Task[]
  start: Task[]
}

/** The state read from `reminders.json`, or null when it is missing or not one. */
export function readReminderState(raw: unknown): ReminderState | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (typeof value.sent !== 'object' || value.sent === null) return null
  const started = typeof value.started === 'object' && value.started !== null ? (value.started as Record<string, string>) : {}
  return { sent: value.sent as Record<string, string>, started }
}

function dueKey(task: Task): string {
  return dayTime(task.due as string, task.due_time, '@')
}

/** One look at the tasks at `at`: what to remind about, and what to record. */
export function reminderRound(tasks: readonly Task[], before: ReminderState | null, at: Date, options: ReminderOptions): ReminderRound {
  const firstLook = before === null
  const sent: Record<string, string> = { ...(before?.sent ?? {}) }
  const started: Record<string, string> = { ...(before?.started ?? {}) }
  const due: Task[] = []
  const start: Task[] = []
  const ids = new Set<string>()
  // Sent only when it is not too late to: never on the first look, nor 12 hours after its time.
  const inTime = (when: number) => !firstLook && at.getTime() - when <= REMINDER_LATE_MS
  for (const task of tasks) {
    ids.add(task.id)
    // A task without a start forgets its start reminder, so setting the same day again reminds.
    if (!task.start) delete started[task.id]
    if (isClosed(task) || task.held_at) continue
    // What comes while a kind is switched off is recorded and not sent, so switching it on again
    // brings no pile of reminders from the hours before.
    const dueAt = task.due ? remindInstant(task.due, task.due_time, options.morning).getTime() : null
    if (dueAt !== null && sent[task.id] !== dueKey(task) && dueAt <= at.getTime()) {
      sent[task.id] = dueKey(task)
      if (options.due && inTime(dueAt)) due.push(task)
    }
    if (task.start && started[task.id] !== task.start) {
      const when = remindInstant(task.start, task.start_time ?? null, options.morning).getTime()
      if (when <= at.getTime()) {
        started[task.id] = task.start
        // The due reminder says it when it comes at the same moment or before.
        const dueSaysIt = options.due && dueAt !== null && dueAt <= when
        if (options.start && inTime(when) && !dueSaysIt) start.push(task)
      }
    }
  }
  for (const id of Object.keys(sent)) if (!ids.has(id)) delete sent[id]
  for (const id of Object.keys(started)) if (!ids.has(id)) delete started[id]
  const state: ReminderState = { sent, started }
  const changed = firstLook || JSON.stringify(state) !== JSON.stringify(before)
  return { state, changed, due, start }
}

/** A day and time as a reminder says it: "Today 15:30", "Since 2026-11-20". */
function whenWords(day: string, time: string | null | undefined, today: string): string {
  return dayTime(day === today ? 'Today' : day < today ? `Since ${day}` : day, time)
}

export interface Notice {
  title: string
  body: string
}

/** One notification for `tasks`: the one task's own, or a list of up to four, each after its time. */
function notice(tasks: readonly Task[], one: (task: Task) => Notice, many: string, timeOf: (task: Task) => string | null | undefined): Notice | null {
  if (tasks.length === 0) return null
  if (tasks.length === 1) return one(tasks[0])
  const lines = tasks.slice(0, 4).map((t) => `${timeOf(t) ? `${timeOf(t)} ` : ''}${t.title}`)
  if (tasks.length > 4) lines.push(`and ${tasks.length - 4} more`)
  return { title: `${tasks.length} ${many}`, body: lines.join('\n') }
}

/** The notification for tasks that came due. */
export function dueNotice(tasks: readonly Task[], at: Date): Notice | null {
  const today = localDay(at)
  const one = (task: Task) => ({ title: `Due: ${task.title}`, body: `${task.due ? whenWords(task.due, task.due_time, today) : ''}${task.project ? ` · ${task.project}` : ''}` })
  return notice(tasks, one, 'tasks are due', (t) => t.due_time)
}

/** The notification for tasks whose start day came: "Ready to start: <title>". */
export function startNotice(tasks: readonly Task[], at: Date): Notice | null {
  const today = localDay(at)
  const one = (task: Task) => {
    const parts = [whenWords(task.start as string, task.start_time, today)]
    if (task.due) parts.push(`due ${dayTime(task.due, task.due_time)}`)
    if (task.project) parts.push(task.project)
    return { title: `Ready to start: ${task.title}`, body: parts.join(' · ') }
  }
  return notice(tasks, one, 'tasks are ready to start', (t) => t.start_time)
}
