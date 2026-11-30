// Quick triage (triage.ts): the one-click days, the key grammar of the menu, what each change sends,
// and that a change made this way reaches the file, the CLI, the orders and the reminders as an edit
// in the details pane does (both send `tasks.update`, which the worker hands to TaskStore.update).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../cli.ts'
import { sortTasks } from '../core/order.ts'
import { reminderRound } from '../core/reminders.ts'
import { DEFAULT_STATUSES } from '../core/statuses.ts'
import { TaskStore } from '../core/store.ts'
import { datePatch, dayChoices, dayProblem, dayWithWeekday, PRIORITY_KEYS, triageKey } from './triage.ts'

const days = (referenceDay: string) => dayChoices(referenceDay).map((c) => [c.key, dayWithWeekday(c.day)])

test('each one-click day is written with its weekday', () => {
  assert.equal(dayWithWeekday('2026-12-01'), 'Tue 2026-12-01')
  assert.equal(dayWithWeekday('2027-01-01'), 'Fri 2027-01-01')
  assert.equal(dayWithWeekday('2028-02-29'), 'Tue 2028-02-29')
})

test('the one-click days across a month end', () => {
  assert.deepEqual(days('2026-11-29'), [
    ['1', 'Mon 2026-11-30'],
    ['2', 'Tue 2026-12-01'],
    ['3', 'Wed 2026-12-02'],
    ['m', 'Mon 2026-11-30'],
    ['w', 'Sun 2026-12-06']
  ], 'from a Sunday: the Monday after is the next day')
  assert.deepEqual(days('2026-11-30'), [
    ['1', 'Tue 2026-12-01'],
    ['2', 'Wed 2026-12-02'],
    ['3', 'Thu 2026-12-03'],
    ['m', 'Mon 2026-12-07'],
    ['w', 'Mon 2026-12-07']
  ], 'from a Monday: the Monday after is one week on')
  assert.deepEqual(days('2028-02-27').slice(0, 3), [
    ['1', 'Mon 2028-02-28'],
    ['2', 'Tue 2028-02-29'],
    ['3', 'Wed 2028-03-01']
  ], 'a leap year')
})

test('the one-click days across a year end', () => {
  assert.deepEqual(days('2026-12-30'), [
    ['1', 'Thu 2026-12-31'],
    ['2', 'Fri 2027-01-01'],
    ['3', 'Sat 2027-01-02'],
    ['m', 'Mon 2027-01-04'],
    ['w', 'Wed 2027-01-06']
  ])
  assert.deepEqual(days('2026-12-31').map(([, d]) => d), ['Fri 2027-01-01', 'Sat 2027-01-02', 'Sun 2027-01-03', 'Mon 2027-01-04', 'Thu 2027-01-07'])
})

test('the one-click days over a daylight-saving change stay whole days', () => {
  const tz = process.env.TZ
  try {
    for (const zone of ['America/New_York', 'Europe/Berlin', 'Australia/Sydney']) {
      process.env.TZ = zone
      assert.deepEqual(days('2026-10-31').map(([, d]) => d), ['Sun 2026-11-01', 'Mon 2026-11-02', 'Tue 2026-11-03', 'Mon 2026-11-02', 'Sat 2026-11-07'], zone)
      assert.deepEqual(days('2026-03-28').map(([, d]) => d), ['Sun 2026-03-29', 'Mon 2026-03-30', 'Tue 2026-03-31', 'Mon 2026-03-30', 'Sat 2026-04-04'], zone)
    }
  } finally {
    if (tz === undefined) delete process.env.TZ
    else process.env.TZ = tz
  }
})

test('the menu keys: priority, the date rows, statuses, close; other keys are left to the menu', () => {
  assert.deepEqual(PRIORITY_KEYS.map((p) => `${p.key}:${p.priority}`), ['1:urgent', '2:high', '3:medium', '4:low', '0:none'])
  for (const p of PRIORITY_KEYS) assert.deepEqual(triageKey(p.key, null), { kind: 'priority', priority: p.priority })
  assert.deepEqual(triageKey('s', null), { kind: 'arm', field: 'start' })
  assert.deepEqual(triageKey('S', null), { kind: 'arm', field: 'start' }, 'caps lock')
  assert.deepEqual(triageKey('d', null), { kind: 'arm', field: 'due' })
  assert.deepEqual(triageKey('x', null), { kind: 'status', status: 'done' })
  assert.deepEqual(triageKey('p', null), { kind: 'status', status: 'hold' })
  assert.deepEqual(triageKey('c', null), { kind: 'status', status: 'cancelled' })
  assert.deepEqual(triageKey('t', null), { kind: 'close' })
  assert.equal(triageKey('S', null, true), null, 'Shift+S is not S, as on the rest of the panel')
  assert.deepEqual(triageKey('1', null, true), { kind: 'priority', priority: 'urgent' }, 'a digit with Shift still counts')
  for (const key of ['j', 'k', 'm', 'w', '5', 'ArrowDown', 'ArrowLeft', 'Enter', ' ', 'Escape', 'Home']) assert.equal(triageKey(key, null), null, key)
})

test('the menu keys once S or D armed a date row', () => {
  for (const field of ['start', 'due'] as const) {
    for (const choice of ['1', '2', '3', 'm', 'w']) assert.deepEqual(triageKey(choice, field), { kind: 'day', field, choice }, `${field} ${choice}`)
    assert.deepEqual(triageKey('M', field), { kind: 'day', field, choice: 'm' })
    assert.deepEqual(triageKey('p', field), { kind: 'pick', field }, 'P picks a day, not Pending')
    assert.deepEqual(triageKey('0', field), { kind: 'clear', field }, '0 clears, not priority none')
    assert.deepEqual(triageKey('Escape', field), { kind: 'arm', field: null }, 'Esc disarms before it closes')
    assert.deepEqual(triageKey('4', field), { kind: 'priority', priority: 'low' }, '4 is not a day key')
    assert.deepEqual(triageKey('x', field), { kind: 'status', status: 'done' })
  }
  assert.deepEqual(triageKey('s', 'start'), { kind: 'arm', field: null }, 'S again disarms')
  assert.deepEqual(triageKey('d', 'start'), { kind: 'arm', field: 'due' }, 'D moves to the due row')
})

test('what a day choice sends: the day, keeping its time; clearing clears the time', () => {
  const task = { due: '2026-12-09', due_time: '15:00', start: '2026-12-07', start_time: '09:30' }
  assert.deepEqual(datePatch('due', '2026-12-10', task), { due: '2026-12-10', due_time: '15:00' })
  assert.deepEqual(datePatch('due', null, task), { due: null, due_time: null })
  assert.deepEqual(datePatch('start', '2026-12-08', task), { start: '2026-12-08', start_time: '09:30' })
  assert.deepEqual(datePatch('start', null, task), { start: null, start_time: null })
  assert.deepEqual(datePatch('start', '2026-12-08', { due: null, due_time: null }), { start: '2026-12-08', start_time: null }, 'a task read without start fields')
})

test('a day that would put the start after the due is refused, with the store\'s words', () => {
  const task = { due: '2026-12-09', due_time: null, start: '2026-12-07', start_time: null }
  assert.equal(dayProblem('start', '2026-12-09', task), null, 'the same day fits')
  assert.match(dayProblem('start', '2026-12-10', task) ?? '', /the start day \(2026-12-10\) is after the due day \(2026-12-09\)/)
  assert.match(dayProblem('due', '2026-12-06', task) ?? '', /after the due day \(2026-12-06\)/)
  assert.equal(dayProblem('due', '2026-12-06', { ...task, start: null }), null)
  assert.equal(dayProblem('start', '2027-01-04', { due: null, due_time: null }), null, 'no due: any start')
})

test('a triage change reaches the file, the CLI, every order and the start reminders at once', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-triage-'))
  const clock = new Date(2026, 11, 30, 10)
  const referenceDay = '2026-12-30'
  try {
    const store = new TaskStore({ home, now: () => clock })
    const a = (await store.add({ title: 'Draft the summary', due: '2027-01-08' })).task
    const b = (await store.add({ title: 'Check the backups' })).task
    const c = (await store.add({ title: 'Book the room', priority: 'high', due: '2027-01-05' })).task
    // What the menu sends for B: priority urgent (1), start the next day (S 1), due the Monday
    // after (D M); the worker's tasks.update hands each patch to TaskStore.update.
    const choice = (key: string) => dayChoices(referenceDay).find((x) => x.key === key)!.day
    let task = await store.update(b.id, { priority: 'urgent' })
    task = await store.update(b.id, datePatch('start', choice('1'), task))
    task = await store.update(b.id, datePatch('due', choice('m'), task))
    assert.deepEqual([task.priority, task.start, task.due], ['urgent', '2026-12-31', '2027-01-04'])

    const cli = async (...args: string[]) => {
      let stdout = ''
      const code = await run([...args, '--json'], { stdout: (text) => (stdout += text), stderr: () => undefined, env: { ORCA_TASKS_HOME: home }, now: () => clock })
      assert.equal(code, 0, args.join(' '))
      return JSON.parse(stdout) as { tasks: { title: string; priority: string; start: string | null; due: string | null }[]; task?: { priority: string; start: string | null; due: string | null } }
    }
    const titles = async (sort: string) => (await cli('list', '--sort', sort)).tasks.map((t) => t.title)
    const got = (await cli('get', b.id)).task!
    assert.deepEqual([got.priority, got.start, got.due], ['urgent', '2026-12-31', '2027-01-04'])
    assert.deepEqual(await titles('priority'), ['Check the backups', 'Book the room', 'Draft the summary'])
    assert.deepEqual(await titles('due'), ['Check the backups', 'Book the room', 'Draft the summary'])
    assert.deepEqual(await titles('start'), ['Check the backups', 'Book the room', 'Draft the summary'], 'with a start first, then by due')
    assert.deepEqual(await titles('smart'), ['Book the room', 'Draft the summary', 'Check the backups'], 'B starts later: after the work that can be done')
    assert.deepEqual(await titles('manual'), ['Check the backups', 'Book the room', 'Draft the summary'], 'none dragged into place: by due day, then priority')

    // The panel's own orders, over the same tasks as read back.
    const tasks = await store.list()
    const ctx = { today: referenceDay, time: '10:00', statuses: DEFAULT_STATUSES }
    assert.deepEqual(sortTasks(tasks, 'smart', ctx).map((t) => t.id), [c.id, a.id, b.id])
    assert.deepEqual(sortTasks(tasks, 'priority', ctx).map((t) => t.id), [b.id, c.id, a.id])

    // Start reminders: "Ready to start" on B's start day, at the reminder time.
    const options = { morning: '09:00', due: true, start: true }
    const first = reminderRound(tasks, null, clock, options)
    const next = reminderRound(tasks, first.state, new Date(2026, 11, 31, 9, 0), options)
    assert.deepEqual(next.start.map((t) => t.id), [b.id])
    // Clearing the start from the menu (S 0) takes it back: no reminder for it.
    const cleared = await store.update(b.id, datePatch('start', null, await store.get(b.id)))
    assert.equal(cleared.start, null)
    assert.deepEqual(reminderRound(await store.list(), first.state, new Date(2026, 11, 31, 9, 0), options).start, [])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
