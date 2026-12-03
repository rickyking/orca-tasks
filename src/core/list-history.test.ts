// ⌘Z on the list (list-history.ts): what a change adds, undo and redo moving a step between the
// lists, a task changed since left as it is, and the history file read back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changedFields, emptyHistory, KEEP_STEPS, LIST_HISTORY_FILE, nextStep, putBack, readHistory, recorded, stepped, type ListStep } from './list-history.ts'
import { TaskStore } from './store.ts'
import type { Task } from './types.ts'

const at = (n: number) => `2026-12-01T10:00:0${n}.000Z`
const task = (id: string, n: number, more: Partial<Task> = {}) => ({ id, title: id, updated_at: at(n), priority: 'none', ...more }) as Task
const step = (id: string, from: number, to: number): ListStep => ({ label: `Priority high on "${id}"`, before: task(id, from), after: task(id, to, { priority: 'high' }) })

test('a change is one step; a new one drops what Redo had; a change that changed nothing adds none; at most KEEP_STEPS', () => {
  let h = recorded(emptyHistory(), step('a', 1, 2))
  h = recorded(h, step('b', 1, 2))
  assert.deepEqual(h.undo.map((s) => s.before.id), ['a', 'b'])
  h = stepped(h, 'undo', h.undo.at(-1) as ListStep, true)
  assert.deepEqual([h.undo.length, h.redo.length], [1, 1])
  h = recorded(h, step('c', 1, 2))
  assert.deepEqual(h.redo, [], 'Redo is gone once something else changes')
  assert.equal(recorded(h, step('d', 1, 1)), h, 'nothing changed: nothing kept')
  let many = emptyHistory()
  for (let i = 0; i < KEEP_STEPS + 5; i += 1) many = recorded(many, step(`t${i}`, 1, 2))
  assert.equal(many.undo.length, KEEP_STEPS)
  assert.equal(many.undo[0].before.id, 't5', 'the oldest drop off')
})

test('undo puts back the task as it was before, redo as it was after; a step whose task changed since is dropped', () => {
  let h = recorded(emptyHistory(), step('a', 1, 2))
  const tasks = [task('a', 2, { priority: 'high' })]
  const undo = nextStep(h, 'undo')
  assert.ok(undo)
  assert.deepEqual([undo.copy.priority, undo.expect], ['none', at(2)])
  assert.equal(putBack(tasks, undo.copy, undo.expect, undo.fields), null)
  assert.equal(tasks[0].priority, 'none')
  h = stepped(h, 'undo', h.undo.at(-1) as ListStep, true)
  const redo = nextStep(h, 'redo')
  assert.ok(redo)
  assert.equal(putBack(tasks, redo.copy, redo.expect, redo.fields), null)
  assert.equal(tasks[0].priority, 'high')
  h = stepped(h, 'redo', h.redo.at(-1) as ListStep, true)
  // Changed since (another surface, an agent): left as it is, and the step drops.
  tasks[0] = task('a', 3, { priority: 'low' })
  const stale = nextStep(h, 'undo')
  assert.ok(stale)
  assert.equal(putBack(tasks, stale.copy, stale.expect, stale.fields), 'it changed since')
  assert.equal(tasks[0].priority, 'low')
  h = stepped(h, 'undo', h.undo.at(-1) as ListStep, false)
  assert.deepEqual(h, emptyHistory(), 'dropped, not moved to Redo')
  assert.equal(putBack([], stale.copy, stale.expect, stale.fields), 'it was deleted since')
  assert.equal(nextStep(h, 'undo'), null)
})

test('the history file: read back as written; anything else reads as none', () => {
  const h = recorded(emptyHistory(), step('a', 1, 2))
  assert.deepEqual(readHistory(JSON.parse(JSON.stringify(h))), h)
  assert.deepEqual(readHistory(null), emptyHistory())
  assert.deepEqual(readHistory({ undo: [{ label: 'x' }, 'y'], redo: 3 }), emptyHistory())
})

test('the store: a copy goes back under its lock only while the task is as expected; the history file outlasts the store', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-list-history-'))
  try {
    let clock = new Date(2026, 11, 1, 10)
    const store = new TaskStore({ home, now: () => (clock = new Date(clock.getTime() + 1000)) })
    const { task: before } = await store.add({ title: 'Pay the hosting invoice' })
    const after = await store.update(before.id, { priority: 'high' })
    const fields = changedFields(before, after)
    assert.deepEqual(await store.putBackTask(before, before.updated_at, fields), { task: null, reason: 'it changed since' })
    const back = await store.putBackTask(before, after.updated_at, fields)
    assert.equal(back.reason, null)
    assert.deepEqual(await store.get(before.id), before, 'exactly as it was')
    assert.deepEqual(await store.readListHistory(), emptyHistory(), 'none before one is kept')
    const h = recorded(emptyHistory(), { label: 'Priority high on "Pay the hosting invoice"', before, after })
    await store.saveListHistory(h)
    assert.deepEqual(await new TaskStore({ home }).readListHistory(), h)
    assert.match(await readFile(join(home, LIST_HISTORY_FILE), 'utf8'), /Priority high/)
    await writeFile(join(home, LIST_HISTORY_FILE), 'not json', 'utf8')
    assert.deepEqual(await store.readListHistory(), emptyHistory())
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('only the fields a step changed go back: what changes a task without its updated_at (a drag\'s rank) stays', () => {
  const before = task('a', 1, { rank: 1 })
  const after = task('a', 2, { priority: 'high', rank: 1 })
  assert.deepEqual(changedFields(before, after).sort(), ['priority', 'updated_at'])
  const h = recorded(emptyHistory(), { label: 'Priority high on "a"', before, after })
  const tasks = [task('a', 2, { priority: 'high', rank: 5 })]
  const undo = nextStep(h, 'undo')
  assert.ok(undo)
  assert.equal(putBack(tasks, undo.copy, undo.expect, undo.fields), null)
  assert.deepEqual([tasks[0].priority, tasks[0].rank, tasks[0].updated_at], ['none', 5, at(1)])
  // A field the earlier copy lacks (a start set by the step) is removed again.
  const set = { label: 'Start on "b"', before: task('b', 1), after: task('b', 2, { start: '2026-12-07' }) }
  const list = [set.after]
  const back = nextStep(recorded(emptyHistory(), set), 'undo')
  assert.ok(back)
  putBack(list, back.copy, back.expect, back.fields)
  assert.equal('start' in list[0], false)
})
