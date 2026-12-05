// Applying Triage with AI (called Tidy up with AI in 1.0.0) to the task list, and taking one action of it
// back (⌘Z): pure functions on the file, run by the store under its lock and by the browser
// tests' stand-in worker on its own tasks, so both apply exactly the same way.

import { mergeTasks, type MergePlan } from './merge.ts'
import type { OrcaProject } from './projects.ts'
import { normalizeStatuses } from './statuses.ts'
import { isClosed, keepTriageEntry, patchTask, restoreEntries, TaskInputError } from './tasks.ts'
import { changesProblem, itemTasks, startStatus, triageNote, withTriageNote, type MergeItem, type MergeOutcome, type TriageItem } from './triage-view.ts'
import type { LastTriage, Task, TaskFile } from './types.ts'

type Entry = LastTriage['entries'][number]

export interface ApplyResult {
  applied: Task[]
  done: Task[]
  /** Moved to In Progress (the review's In Progress). Since 1.2.2. */
  started: Task[]
  deleted: Task[]
  merges: (MergeOutcome & { keeper: Task })[]
  skipped: { id: string; reason: string }[]
}

/**
 * Applies items of the run `run` to `file`: each change as an edit would (patchTask), with a line
 * in the task's notes saying what it changed; a `done` item marks its task done as `orca-tasks
 * done` does; a `progress` item moves it to In Progress as its status menu would (no line in
 * its notes); a `delete` item deletes it as `orca-tasks rm` does; a `merge` item merges a
 * duplicate group as `orca-tasks merge` does (then marks the kept task done, or instead deletes
 * the others, as its mode says). A task that is gone, changed after the suggestion (`based_on`), or
 * whose change does not fit (a start after its due) is skipped with the reason; the rest apply.
 * What they were before goes into `file.last_triage`, for the undo: more of the same run add to it.
 * `changed` is false when nothing applied (nothing to write).
 */
export function applyTriageItems(file: TaskFile, run: string, items: readonly TriageItem[], runDate: string, now: () => Date, orca: readonly OrcaProject[]): ApplyResult & { changed: boolean } {
  const statuses = file.statuses ?? normalizeStatuses(undefined)
  const out: ApplyResult = { applied: [], done: [], started: [], deleted: [], merges: [], skipped: [] }
  const entries = file.last_triage?.run === run ? [...file.last_triage.entries] : []
  const skip = (id: string, reason: string) => out.skipped.push({ id, reason })
  for (const item of items) {
    if (item.merge) {
      const outcome = applyMergeItem(file, item.id, item.merge, entries, now())
      if ('reason' in outcome) skip(item.id, outcome.reason)
      else out.merges.push(outcome)
      continue
    }
    const task = file.tasks.find((t) => t.id === item.id)
    if (!task) {
      skip(item.id, 'it was deleted')
      continue
    }
    if (item.based_on && item.based_on !== task.updated_at) {
      skip(item.id, 'it changed after the suggestion was made; run Triage with AI again')
      continue
    }
    const index = file.tasks.indexOf(task)
    if (item.delete) {
      // As `orca-tasks rm` deletes it; undo puts it back at the same place.
      file.tasks.splice(index, 1)
      keepTriageEntry(entries, { id: task.id, at: '', before: task, deleted: true, index })
      out.deleted.push(task)
      continue
    }
    let next: Task
    if (item.done) {
      // As `orca-tasks done` marks an open task; a closed one (done or cancelled) is left as it is.
      // Undo puts it back in the status it had.
      if (isClosed(task)) {
        skip(item.id, 'it is closed already')
        continue
      }
      const when = now()
      next = patchTask(task, { done_at: when.toISOString() }, when, [], statuses)
      out.done.push(next)
    } else if (item.progress) {
      // As the status menu moves it: an open or held task to In Progress; undo puts it back.
      const target = startStatus(statuses)
      const problem = !target ? 'there is no In Progress status' : isClosed(task) ? 'it is closed already' : task.state === target.id ? `it is in ${target.name} already` : null
      if (problem || !target) {
        skip(item.id, problem ?? '')
        continue
      }
      const when = now()
      next = patchTask(task, { state: target.id }, when, [], statuses)
      out.started.push(next)
    } else {
      const problem = changesProblem(item.changes, statuses)
      if (problem) {
        skip(item.id, problem)
        continue
      }
      try {
        next = patchTask(task, { ...item.changes, notes: withTriageNote(task.notes, triageNote(item.changes, statuses, runDate)) }, now(), orca, statuses)
      } catch (error) {
        if (!(error instanceof TaskInputError)) throw error
        skip(item.id, error.message)
        continue
      }
      out.applied.push(next)
    }
    file.tasks[index] = next
    keepTriageEntry(entries, { id: task.id, at: next.updated_at, before: task })
  }
  const changed = out.applied.length + out.done.length + out.started.length + out.deleted.length + out.merges.length > 0
  if (changed) file.last_triage = { run, entries }
  return { ...out, changed }
}

/** Takes back one action of the run `run` (⌘Z in the review): the tasks of `items` go back as they
 *  were before it, from `file.last_triage`, which keeps the run's other changes for Undo last
 *  triage. A duplicate group goes back whole or not at all. `kept` names items by their id (a
 *  group by its row's key), with why. `changed` is false when nothing went back. */
export function undoTriageItemsIn(file: TaskFile, run: string, items: readonly TriageItem[]): { restored: Task[]; kept: { id: string; reason: string }[]; changed: boolean } {
  const last = file.last_triage
  const entries = last?.run === run && Array.isArray(last.entries) ? last.entries : []
  const { picked, kept } = undoEntries(file.tasks, entries, items)
  if (picked.length === 0) return { restored: [], kept, changed: false }
  // A task changed more than once in the run goes back only to before its last change; its entry
  // then holds the changes before that one.
  const lastStep = (e: Entry) => (e.steps?.length ? (e.steps.at(-1) as Task) : null)
  const out = restoreEntries(file, picked.map((e) => (lastStep(e) ? { ...e, before: lastStep(e) as Task, steps: undefined } : e)))
  const rest = entries.flatMap((e): Entry[] => {
    const prev = picked.includes(e) ? lastStep(e) : null
    if (!picked.includes(e)) return [e]
    if (!prev) return []
    const steps = (e.steps as Task[]).slice(0, -1)
    return [{ id: e.id, at: prev.updated_at, before: e.before, ...(steps.length ? { steps } : {}) }]
  })
  file.last_triage = rest.length ? { run, entries: rest } : null
  return { restored: out.restored, kept: [...out.kept, ...kept], changed: true }
}

/** What ⌘Z puts back for `items` of a run, from its kept `entries`: each task's entries, and the
 *  items left as they are (by item id), with why. A duplicate group goes back whole or not at
 *  all: when one of its tasks changed or is back since, none of them is put back. */
function undoEntries(tasks: readonly Task[], entries: LastTriage['entries'], items: readonly TriageItem[]): { picked: LastTriage['entries']; kept: { id: string; reason: string }[] } {
  const kept: { id: string; reason: string }[] = []
  const picked: LastTriage['entries'] = []
  for (const item of items) {
    const ids = itemTasks(item)
    const mine = entries.filter((e) => ids.includes(e.id))
    // Nothing to put back (undone already, by Undo last triage or another run): left as it is.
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

/** One duplicate group of an apply (since 1.0.0), in `file`: merged (as `merge` does), merged and the kept task marked done, or the
 *  others deleted (as `rm` does). What each task was before goes into `entries`, for the undo.
 *  Refused whole (with why) when one of its tasks is gone, changed since the run, closed or merged
 *  already. */
function applyMergeItem(file: TaskFile, id: string, merge: MergeItem, entries: LastTriage['entries'], now: Date): (MergeOutcome & { keeper: Task }) | { reason: string } {
  const statuses = file.statuses ?? normalizeStatuses(undefined)
  const ids = [merge.keep, ...(Array.isArray(merge.others) ? merge.others : [])]
  const tasks: Task[] = []
  for (const taskId of ids) {
    const task = file.tasks.find((t) => t.id === taskId)
    if (!task) return { reason: `${taskId} was deleted` }
    if (merge.based_on?.[taskId] && merge.based_on[taskId] !== task.updated_at) return { reason: `"${task.title}" changed after the suggestion was made; run Triage with AI again` }
    if (task.merged_into) return { reason: `"${task.title}" was merged already` }
    if (isClosed(task)) return { reason: `"${task.title}" is closed already` }
    tasks.push(task)
  }
  const [keeper, ...others] = tasks
  if (others.length === 0) return { reason: 'a duplicate group needs two or more tasks' }
  if (merge.mode === 'delete') {
    for (const task of others) {
      const index = file.tasks.indexOf(task)
      file.tasks.splice(index, 1)
      keepTriageEntry(entries, { id: task.id, at: '', before: task, deleted: true, index })
    }
    return { id, row: 'deleted', keeper }
  }
  let plan: MergePlan
  try {
    plan = mergeTasks(keeper, others, { due: merge.due === 'keep' || merge.due === 'none' ? merge.due : 'earliest', priority: merge.priority === 'keep' ? 'keep' : 'highest' }, now, statuses)
  } catch (error) {
    if (!(error instanceof TaskInputError)) throw error
    return { reason: error.message }
  }
  const kept = merge.mode === 'done' ? patchTask(plan.keeper, { done_at: now.toISOString() }, now, [], statuses) : plan.keeper
  for (const next of [kept, ...plan.merged]) {
    const before = tasks.find((t) => t.id === next.id) as Task
    file.tasks[file.tasks.indexOf(before)] = next
    keepTriageEntry(entries, { id: next.id, at: next.updated_at, before })
  }
  return { id, row: merge.mode === 'done' ? 'done' : 'accepted', keeper: kept }
}
