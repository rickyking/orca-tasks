// Which reminders the worker sends, and what they say. Pure functions: the worker reads the task
// file and `reminders.json`, asks these, writes what they answer and shows the notifications.
//
// - Due: an open task (not on hold) comes due: at its due time, or at the reminder time on its due
//   day when it has none. Once per due (day and time): a new due reminds again.
// - Start (since 0.7.0): an open task (not on hold) reaches its start day: at its start time, or
//   at the reminder time on that day when it has none. Once per start day. None when the task is
//   also due that day and due reminders are on: the due reminder says it.
// - Late: a reminder more than 12 hours late (the computer slept, Orca was closed) is not sent,
//   only recorded. The first look ever (no reminders.json) records what already came due and
//   sends nothing.

import { localDay, remindInstant } from './dates.ts'
import { isClosed } from './tasks.ts'
import type { Task } from './types.ts'

/** A reminder more than this late is dropped, not sent. */
export const REMINDER_LATE_MS = 12 * 3_600_000

/** What `reminders.json` holds: what was reminded about, by task id. */
export interface ReminderState {
  /** Task id -> the due (`day` or `day@HH:MM`) it was reminded for. */
  sent: Record<string, string>
  /** Task id -> the start day it was reminded for. Missing in files written before 0.7.0. */
  started?: Record<string, string>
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
  const started = typeof value.started === 'object' && value.started !== null ? (value.started as Record<string, string>) : undefined
  return { sent: value.sent as Record<string, string>, ...(started ? { started } : {}) }
}

function dueKey(task: Task): string {
  return `${task.due}${task.due_time ? `@${task.due_time}` : ''}`
}

/** One look at the tasks at `at`: what to remind about, and what to record. */
export function reminderRound(tasks: readonly Task[], before: ReminderState | null, at: Date, options: ReminderOptions): ReminderRound {
  const firstLook = before === null
  const sent: Record<string, string> = { ...(before?.sent ?? {}) }
  const started: Record<string, string> = { ...(before?.started ?? {}) }
  const due: Task[] = []
  const start: Task[] = []
  const ids = new Set<string>()
  const late = (when: number) => !firstLook && at.getTime() - when <= REMINDER_LATE_MS
  for (const task of tasks) {
    ids.add(task.id)
    if (isClosed(task) || task.held_at) continue
    if (options.due && task.due && sent[task.id] !== dueKey(task)) {
      const when = remindInstant(task.due, task.due_time, options.morning).getTime()
      if (when <= at.getTime()) {
        sent[task.id] = dueKey(task)
        if (late(when)) due.push(task)
      }
    }
    if (options.start && task.start && started[task.id] !== task.start) {
      const when = remindInstant(task.start, task.start_time ?? null, options.morning).getTime()
      if (when <= at.getTime()) {
        started[task.id] = task.start
        if (late(when) && !(options.due && task.due === task.start)) start.push(task)
      }
    }
  }
  for (const id of Object.keys(sent)) if (!ids.has(id)) delete sent[id]
  for (const id of Object.keys(started)) if (!ids.has(id)) delete started[id]
  const state: ReminderState = Object.keys(started).length > 0 || before?.started ? { sent, started } : { sent }
  const changed = firstLook || JSON.stringify(state) !== JSON.stringify(before)
  return { state, changed, due, start }
}

/** A day and time as a reminder says it: "Today 15:30", "Since 2026-11-20". */
function whenWords(day: string, time: string | null | undefined, today: string): string {
  const words = day === today ? 'Today' : day < today ? `Since ${day}` : day
  return `${words}${time ? ` ${time}` : ''}`
}

export interface Notice {
  title: string
  body: string
}

/** The notification for tasks that came due: one names the task, several make a list. */
export function dueNotice(tasks: readonly Task[], at: Date): Notice | null {
  const today = localDay(at)
  if (tasks.length === 0) return null
  if (tasks.length === 1) {
    const task = tasks[0]
    return { title: `Due: ${task.title}`, body: `${task.due ? whenWords(task.due, task.due_time, today) : ''}${task.project ? ` · ${task.project}` : ''}` }
  }
  const lines = tasks.slice(0, 4).map((t) => `${t.due_time ? `${t.due_time} ` : ''}${t.title}`)
  if (tasks.length > 4) lines.push(`and ${tasks.length - 4} more`)
  return { title: `${tasks.length} tasks are due`, body: lines.join('\n') }
}

/** The notification for tasks whose start day came: "Ready to start: <title>". */
export function startNotice(tasks: readonly Task[], at: Date): Notice | null {
  const today = localDay(at)
  if (tasks.length === 0) return null
  if (tasks.length === 1) {
    const task = tasks[0]
    const parts = [whenWords(task.start as string, task.start_time, today)]
    if (task.due) parts.push(`due ${task.due}${task.due_time ? ` ${task.due_time}` : ''}`)
    if (task.project) parts.push(task.project)
    return { title: `Ready to start: ${task.title}`, body: parts.join(' · ') }
  }
  const lines = tasks.slice(0, 4).map((t) => `${t.start_time ? `${t.start_time} ` : ''}${t.title}`)
  if (tasks.length > 4) lines.push(`and ${tasks.length - 4} more`)
  return { title: `${tasks.length} tasks are ready to start`, body: lines.join('\n') }
}
