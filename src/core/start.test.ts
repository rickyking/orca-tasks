// The planned start day (0.7.0): the field, the line format, the views, the orders and the start
// reminders. Plain node:test, as the other core tests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatLine, parseLine } from './line.ts'
import { mergeTasks } from './merge.ts'
import { compareSmart, smartGroup, sortTasks, type SortMode } from './order.ts'
import { dueNotice, readReminderState, reminderRound, startNotice, type ReminderOptions, type ReminderState } from './reminders.ts'
import { matchesDue, startLabel } from './sections.ts'
import { DEFAULT_STATUSES } from './statuses.ts'
import { TaskStore } from './store.ts'
import { filterTasks, inView, makeTask, normalizeTask, patchTask, startProblem, storedTask, TaskInputError, viewCounts } from './tasks.ts'
import type { NewTask, Task, TaskPatch } from './types.ts'

/** The run date of every case here: Monday 7 December 2026. */
const RUN_DATE = '2026-12-07'
const NOW = new Date(2026, 11, 7, 10, 0)

function task(id: string, fields: NewTask | Omit<NewTask, 'title'> = {}, patch: TaskPatch = {}, created = '2026-12-01T09:00:00.000Z'): Task {
  const made = makeTask({ title: id, ...fields }, id, new Date(created))
  return Object.keys(patch).length ? patchTask(made, patch, new Date(created)) : made
}

// ---- The field ----

test('start: a day and an optional time, never after the due', () => {
  const t = task('a', { start: '2026-12-09', start_time: '09:30', due: '2026-12-11' })
  assert.deepEqual([t.start, t.start_time], ['2026-12-09', '09:30'])
  assert.deepEqual([task('b').start, task('b').start_time], [null, null], 'none by default')
  assert.equal(task('c', { start: '2026-12-11', due: '2026-12-11' }).start, '2026-12-11', 'the due day itself is fine')
  assert.throws(() => task('d', { start: '2026-12-12', due: '2026-12-11' }), (e: Error) => e instanceof TaskInputError && /start day \(2026-12-12\) is after the due day \(2026-12-11\)/.test(e.message))
  assert.throws(() => task('e', { start: '2026-12-11', start_time: '16:00', due: '2026-12-11', due_time: '15:00' }), /after the due time/)
  assert.throws(() => task('f', { start: 'monday' }), /start must be YYYY-MM-DD/)
  assert.throws(() => task('g', { start_time: '09:00' }), /start_time needs a start day/)
})

test('start: patching sets, keeps and clears it; only a change to the start or the due is checked', () => {
  const t = task('a', { due: '2026-12-11' })
  const set = patchTask(t, { start: '2026-12-08', start_time: '10:00' }, NOW)
  assert.deepEqual([set.start, set.start_time], ['2026-12-08', '10:00'])
  const moved = patchTask(set, { start: '2026-12-09' }, NOW)
  assert.deepEqual([moved.start, moved.start_time], ['2026-12-09', '10:00'], 'another day keeps the time, as for the due')
  const cleared = patchTask(moved, { start: null }, NOW)
  assert.deepEqual([cleared.start, cleared.start_time], [null, null], 'no day, no time')
  assert.throws(() => patchTask(set, { due: '2026-12-07' }, NOW), /after the due day/, 'a due before the start is refused too')
  assert.throws(() => patchTask(t, { start_time: '09:00' }, NOW), /start_time needs a start day/)
  // A task that 0.6 or a script left with its start after its due still takes other edits.
  const left = { ...t, due: '2026-12-05', start: '2026-12-09', start_time: null }
  assert.equal(patchTask(left, { title: 'Renamed' }, NOW).title, 'Renamed')
  assert.equal(startProblem(left)?.includes('after the due day'), true)
})

test('start: a task read without it has none; a bad one is dropped; the file keeps it only where set', () => {
  const raw = { id: 't-old', title: 'Old', notes: '', created_at: '2026-11-20T00:00:00.000Z', updated_at: '2026-11-20T00:00:00.000Z', due: null, priority: 'none', project: null, tags: [], source: null, done_at: null }
  const read = normalizeTask(raw) as Task
  assert.deepEqual([read.start, read.start_time], [null, null])
  assert.deepEqual(Object.keys(storedTask(read)).includes('start'), false, 'written back without the fields')
  const bad = normalizeTask({ ...raw, start: '2026-02-30', start_time: '09:00' }) as Task
  assert.deepEqual([bad.start, bad.start_time], [null, null])
  const good = normalizeTask({ ...raw, start: '2026-12-09', start_time: 'soon' }) as Task
  assert.deepEqual([good.start, good.start_time], ['2026-12-09', null])
  assert.deepEqual(storedTask(good).start, '2026-12-09')
})

test('start: the line format reads start:<day>[@time] and writes it back', () => {
  const parsed = parseLine('- [ ] Plan the offsite !high start:wed@9:30 due:fri', RUN_DATE)
  assert.deepEqual({ title: parsed?.title, start: parsed?.start, start_time: parsed?.start_time, due: parsed?.due }, { title: 'Plan the offsite', start: '2026-12-09', start_time: '09:30', due: '2026-12-11' })
  assert.equal(parseLine('Read start:soon', RUN_DATE)?.title, 'Read start:soon', 'not a day: part of the title')
  const t = task('a', { start: '2026-12-09', start_time: '09:30', due: '2026-12-11' })
  assert.equal(formatLine(t), '- [ ] a start:2026-12-09@09:30 due:2026-12-11')
})

test('start: views and filters; a future start with no due day is upcoming, not inbox', () => {
  const later = task('later', { start: '2026-12-09' })
  const begun = task('begun', { start: '2026-12-01' })
  const plain = task('plain')
  const dueLater = task('due-later', { start: '2026-12-08', due: '2026-12-10' })
  const dueToday = task('due-today', { start: '2026-12-07', due: RUN_DATE })
  const views = (t: Task) => (['today', 'upcoming', 'inbox'] as const).filter((v) => inView(t, v, RUN_DATE))
  assert.deepEqual([later, begun, plain, dueLater, dueToday].map(views), [['upcoming'], ['inbox'], ['inbox'], ['upcoming'], ['today']])
  assert.deepEqual([later, begun, plain].map((t) => [matchesDue(t, 'upcoming', RUN_DATE, '10:00', null), matchesDue(t, 'nodue', RUN_DATE, '10:00', null)]), [[true, false], [false, true], [false, true]], 'the panel filters agree')
  const all = [later, begun, plain, dueLater, dueToday]
  const ids = (filter: Parameters<typeof filterTasks>[1]) => filterTasks(all, filter, RUN_DATE).map((t) => t.id).sort()
  assert.deepEqual(ids({ started: false }), ['due-later', 'later'])
  assert.deepEqual(ids({ started: true }), ['begun', 'due-today', 'plain'])
  assert.deepEqual(ids({ startFrom: '2026-12-07' }), ['due-later', 'due-today', 'later'])
  assert.deepEqual(ids({ startFrom: '2026-12-08', startTo: '2026-12-08' }), ['due-later'])
  assert.equal(viewCounts(all, RUN_DATE).startToday, 1)
})

test('start: the chip says when it starts, and nothing once the day has passed', () => {
  const label = (fields: NewTask | Omit<NewTask, 'title'>, patch: TaskPatch = {}) => startLabel(task('x', fields, patch), RUN_DATE)
  assert.equal(label({ start: '2026-12-07' }), 'starts today')
  assert.equal(label({ start: '2026-12-08', start_time: '09:30' }), 'starts tomorrow 09:30')
  assert.equal(label({ start: '2026-12-10' }), 'starts Thu')
  assert.equal(label({ start: '2026-12-21' }), 'starts Dec 21')
  assert.equal(label({ start: '2026-12-01' }), '', 'passed')
  assert.equal(label({ start: '2026-12-09' }, { done_at: NOW.toISOString() }), '', 'closed')
})

// ---- The smart order ----

/** The README's worked example, on the run date; each added a minute after the one before. */
function readmeExample(): Task[] {
  const made = (i: number) => `2026-12-01T09:0${i}:00.000Z`
  return [
    task('Tidy the backlog', {}, {}, made(0)),
    task('Plan the offsite', { priority: 'urgent', start: '2026-12-09' }, {}, made(1)),
    task('Write the blog post', { priority: 'high', due: '2026-12-11' }, {}, made(2)),
    task('Send the invoice', { priority: 'low', due: '2026-12-03' }, {}, made(3)),
    task('Order a laptop', { priority: 'high', start: '2026-12-14' }, {}, made(4)),
    task('Call the dentist', { due: RUN_DATE, due_time: '16:00' }, {}, made(5)),
    task('Update the docs', { priority: 'high', start: '2026-12-01' }, {}, made(6)),
    task('Renew the domain', { priority: 'urgent', due: '2026-12-05' }, {}, made(7)),
    task('Fix the login bug', { priority: 'urgent' }, {}, made(8))
  ]
}

const SMART_CASES: { name: string; tasks: () => Task[]; expect: string[] }[] = [
  {
    name: "the README's worked example",
    tasks: readmeExample,
    expect: ['Send the invoice', 'Renew the domain', 'Call the dentist', 'Fix the login bug', 'Write the blog post', 'Update the docs', 'Tidy the backlog', 'Plan the offsite', 'Order a laptop']
  },
  {
    name: 'overdue: the oldest due first, whatever the priority; a time already past on the run date is overdue',
    tasks: () => [task('b', { due: '2026-12-06', priority: 'urgent' }), task('a', { due: '2026-12-02' }), task('c', { due: RUN_DATE, due_time: '09:00' })],
    expect: ['a', 'b', 'c']
  },
  {
    name: 'due on the run date: by time, a day without a time last, then priority',
    tasks: () => [task('no time', { due: RUN_DATE, priority: 'urgent' }), task('15:00', { due: RUN_DATE, due_time: '15:00' }), task('11:00 low', { due: RUN_DATE, due_time: '11:00', priority: 'low' }), task('11:00 high', { due: RUN_DATE, due_time: '11:00', priority: 'high' })],
    expect: ['11:00 high', '11:00 low', '15:00', 'no time']
  },
  {
    name: 'can be worked on: priority, then due day (none last), then start day (none last), then age',
    tasks: () => [
      task('medium', { priority: 'medium' }),
      task('high, no due', { priority: 'high' }),
      task('high, started earlier', { priority: 'high', start: '2026-11-30' }, {}, '2026-12-03T00:00:00.000Z'),
      task('high, due Thu', { priority: 'high', due: '2026-12-10' }),
      task('high, due Wed', { priority: 'high', due: '2026-12-09' }),
      task('high, started today', { priority: 'high', start: RUN_DATE })
    ],
    expect: ['high, due Wed', 'high, due Thu', 'high, started earlier', 'high, started today', 'high, no due', 'medium']
  },
  {
    name: 'starting later: by start day and time, then priority, after everything that can be worked on',
    tasks: () => [task('Fri', { start: '2026-12-11', priority: 'urgent' }), task('Tue 14:00', { start: '2026-12-08', start_time: '14:00' }), task('Tue', { start: '2026-12-08', priority: 'low' }), task('none', { priority: 'none' })],
    expect: ['none', 'Tue', 'Tue 14:00', 'Fri']
  },
  {
    name: 'on hold after open, the one waiting longest first; closed last, newest first',
    tasks: () => [
      task('closed earlier', {}, { done_at: '2026-12-02T10:00:00.000Z' }),
      task('held Fri', {}, { waiting_on: 'Bob' }, '2026-12-04T10:00:00.000Z'),
      task('held Tue', { priority: 'none' }, { waiting_on: 'Ann' }, '2026-12-01T10:00:00.000Z'),
      task('closed later', {}, { done_at: '2026-12-06T10:00:00.000Z' }),
      task('open', { priority: 'low' })
    ],
    expect: ['open', 'held Tue', 'held Fri', 'closed later', 'closed earlier']
  },
  {
    name: 'ties follow the manual order of the status: dragged into place before age',
    tasks: () => [task('first made'), { ...task('dragged first', {}, {}, '2026-12-05T00:00:00.000Z'), rank: 1 }, { ...task('dragged second', {}, {}, '2026-12-04T00:00:00.000Z'), rank: 2 }],
    expect: ['first made', 'dragged first', 'dragged second']
  }
]

for (const c of SMART_CASES) {
  test(`smart order: ${c.name}`, () => {
    const sorted = sortTasks(c.tasks(), 'smart', { today: RUN_DATE, time: '10:00', statuses: DEFAULT_STATUSES })
    assert.deepEqual(sorted.map((t) => t.id), c.expect)
    // The same whatever order the tasks come in.
    const reversed = sortTasks(c.tasks().reverse(), 'smart', { today: RUN_DATE, time: '10:00', statuses: DEFAULT_STATUSES })
    assert.deepEqual(reversed.map((t) => t.id), c.expect)
  })
}

test("smart order: the README example's groups", () => {
  const ctx = { today: RUN_DATE, time: '10:00' }
  assert.deepEqual(
    readmeExample().map((t) => [t.id, smartGroup(t, ctx)]),
    [['Tidy the backlog', 2], ['Plan the offsite', 3], ['Write the blog post', 2], ['Send the invoice', 0], ['Order a laptop', 3], ['Call the dentist', 1], ['Update the docs', 2], ['Renew the domain', 0], ['Fix the login bug', 2]]
  )
  assert.equal(compareSmart(readmeExample()[3], readmeExample()[0], ctx) < 0, true)
})

const OTHER_CASES: { mode: SortMode; expect: string[] }[] = [
  { mode: 'due', expect: ['Send the invoice', 'Renew the domain', 'Call the dentist', 'Write the blog post', 'Plan the offsite', 'Fix the login bug', 'Order a laptop', 'Update the docs', 'Tidy the backlog'] },
  { mode: 'start', expect: ['Update the docs', 'Plan the offsite', 'Order a laptop', 'Send the invoice', 'Renew the domain', 'Call the dentist', 'Write the blog post', 'Fix the login bug', 'Tidy the backlog'] },
  { mode: 'priority', expect: ['Renew the domain', 'Plan the offsite', 'Fix the login bug', 'Write the blog post', 'Order a laptop', 'Update the docs', 'Send the invoice', 'Call the dentist', 'Tidy the backlog'] }
]

for (const c of OTHER_CASES) {
  test(`--sort ${c.mode}: the README example`, () => {
    assert.deepEqual(sortTasks(readmeExample(), c.mode, { today: RUN_DATE, time: '10:00', statuses: DEFAULT_STATUSES }).map((t) => t.id), c.expect)
  })
}

test('manual order: by status in the order of statuses, then as dragged; switching to smart and back changes nothing', () => {
  const tasks = [
    { ...task('todo ranked 2'), rank: 2 },
    task('in progress', {}, { state: 'in-progress' }),
    { ...task('todo ranked 1', { priority: 'low' }), rank: 1 },
    task('todo never dragged', { due: '2026-12-20' }),
    task('pending', {}, { waiting_on: 'Bob' })
  ]
  const ctx = { today: RUN_DATE, time: '10:00', statuses: DEFAULT_STATUSES }
  const manual = ['todo never dragged', 'todo ranked 1', 'todo ranked 2', 'in progress', 'pending']
  assert.deepEqual(sortTasks(tasks, 'manual', ctx).map((t) => t.id), manual)
  const smart = sortTasks(tasks, 'smart', ctx)
  assert.notEqual(smart.map((t) => t.id).join(), manual.join())
  assert.deepEqual(sortTasks(smart, 'manual', ctx).map((t) => t.id), manual, 'sorting never writes a rank')
  assert.deepEqual(tasks.map((t) => t.rank ?? null), [2, null, 1, null, null])
})

// ---- Start reminders ----

const MORNING: ReminderOptions = { morning: '09:00', due: true, start: true }
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
const seen: ReminderState = { sent: {}, started: {} }

const REMINDER_CASES: { name: string; tasks: () => Task[]; before?: ReminderState | null; at: Date; options?: Partial<ReminderOptions>; start: string[]; due?: string[] }[] = [
  { name: 'none before the reminder time on the start day', tasks: () => [task('a', { start: '2026-12-07' })], at: at(7, 8, 59), start: [] },
  { name: 'at the reminder time on the start day', tasks: () => [task('a', { start: '2026-12-07' })], at: at(7, 9), start: ['a'] },
  { name: 'at its start time when it has one', tasks: () => [task('a', { start: '2026-12-07', start_time: '13:30' })], at: at(7, 13, 29), start: [] },
  { name: 'at its start time, on time', tasks: () => [task('a', { start: '2026-12-07', start_time: '13:30' })], at: at(7, 13, 30), start: ['a'] },
  { name: 'at another reminder time', tasks: () => [task('a', { start: '2026-12-07' })], at: at(7, 8, 0), options: { morning: '08:00' }, start: ['a'] },
  { name: 'none for an on-hold task', tasks: () => [task('a', { start: '2026-12-07' }, { waiting_on: 'Bob' })], at: at(7, 9), start: [] },
  { name: 'none for a done task', tasks: () => [task('a', { start: '2026-12-07' }, { done_at: '2026-12-06T10:00:00.000Z' })], at: at(7, 9), start: [] },
  { name: 'none for a cancelled task', tasks: () => [task('a', { start: '2026-12-07' }, { state: 'cancelled' })], at: at(7, 9), start: [] },
  { name: 'once per start day', tasks: () => [task('a', { start: '2026-12-07' })], before: { sent: {}, started: { a: '2026-12-07' } }, at: at(7, 15), start: [] },
  { name: 'a later start day reminds again', tasks: () => [task('a', { start: '2026-12-07' })], before: { sent: {}, started: { a: '2026-12-04' } }, at: at(7, 9), start: ['a'] },
  { name: 'a different time on the same day does not', tasks: () => [task('a', { start: '2026-12-07', start_time: '11:00' })], before: { sent: {}, started: { a: '2026-12-07' } }, at: at(7, 11), start: [] },
  { name: 'Orca closed at the time: shown at the next look, up to 12 hours late', tasks: () => [task('a', { start: '2026-12-07' })], at: at(7, 21), start: ['a'] },
  { name: 'more than 12 hours late: missed', tasks: () => [task('a', { start: '2026-12-07' })], at: at(7, 21, 1), start: [] },
  { name: 'the first look ever sends nothing', tasks: () => [task('a', { start: '2026-12-07' })], before: null, at: at(7, 9), start: [] },
  { name: 'due later on its start day: the start reminder at the start, the due one later', tasks: () => [task('a', { start: '2026-12-07', start_time: '09:00', due: '2026-12-07', due_time: '17:00' })], at: at(7, 9), start: ['a'], due: [] },
  { name: 'due on its start day: the due reminder says it', tasks: () => [task('a', { start: '2026-12-07', due: '2026-12-07' })], at: at(7, 9), start: [], due: ['a'] },
  { name: 'due on its start day with due reminders off: the start reminder', tasks: () => [task('a', { start: '2026-12-07', due: '2026-12-07' })], at: at(7, 9), options: { due: false }, start: ['a'], due: [] },
  { name: 'start reminders off', tasks: () => [task('a', { start: '2026-12-07' })], at: at(7, 9), options: { start: false }, start: [] }
]

for (const c of REMINDER_CASES) {
  test(`start reminder: ${c.name}`, () => {
    const round = reminderRound(c.tasks(), c.before === undefined ? seen : c.before, c.at, { ...MORNING, ...c.options })
    assert.deepEqual(round.start.map((t) => t.id), c.start)
    if (c.due) assert.deepEqual(round.due.map((t) => t.id), c.due)
  })
}

test('start reminder: what is recorded, so a restart does not repeat it', () => {
  const tasks = [task('a', { start: '2026-12-07' }), task('b', { start: '2026-12-08' })]
  const first = reminderRound(tasks, seen, at(7, 9), MORNING)
  assert.deepEqual(first.state, { sent: {}, started: { a: '2026-12-07' } })
  assert.equal(first.changed, true)
  const again = reminderRound(tasks, readReminderState(JSON.parse(JSON.stringify(first.state))), at(7, 10), MORNING)
  assert.deepEqual([again.start, again.changed], [[], false])
  const late = reminderRound(tasks, seen, at(8, 20), MORNING)
  assert.deepEqual([late.start.map((t) => t.id), late.state.started], [['b'], { a: '2026-12-07', b: '2026-12-08' }], 'a missed one is recorded, not sent')
  const gone = reminderRound([tasks[1]], first.state, at(7, 10), MORNING)
  assert.deepEqual(gone.state.started, {}, 'a deleted task is forgotten')
  assert.deepEqual(readReminderState({ sent: { x: '2026-12-01' } }), { sent: { x: '2026-12-01' }, started: {} }, 'a 0.6 file reads with no start reminders')
  assert.equal(reminderRound([], readReminderState({ sent: {} }), at(7, 9), MORNING).changed, false, 'nothing to record: the file is left alone')
})

test('reminders switched off are recorded, not sent: switching them on brings nothing from before', () => {
  const tasks = [task('due', { due: '2026-12-07' }), task('starts', { start: '2026-12-07' })]
  const off = reminderRound(tasks, seen, at(7, 9), { ...MORNING, due: false, start: false })
  assert.deepEqual([off.due, off.start], [[], []])
  assert.deepEqual(off.state, { sent: { due: '2026-12-07' }, started: { starts: '2026-12-07' } })
  const on = reminderRound(tasks, off.state, at(7, 18), MORNING)
  assert.deepEqual([on.due, on.start, on.changed], [[], [], false])
})

test('start reminder: clearing the start forgets it, so the same day set again reminds', () => {
  const t = task('a', { start: '2026-12-07' })
  const first = reminderRound([t], seen, at(7, 9), MORNING)
  const cleared = reminderRound([patchTask(t, { start: null }, NOW)], first.state, at(7, 10), MORNING)
  assert.deepEqual(cleared.state.started, {})
  const again = reminderRound([t], cleared.state, at(7, 11), MORNING)
  assert.deepEqual(again.start.map((x) => x.id), ['a'])
})

test('start reminder: what the notification says', () => {
  assert.deepEqual(startNotice([task('Plan the offsite', { start: '2026-12-07', start_time: '09:30', due: '2026-12-11', project: 'ops' })], at(7, 9, 30)), { title: 'Ready to start: Plan the offsite', body: 'Today 09:30 · due 2026-12-11 · ops' })
  assert.deepEqual(startNotice([task('One', { start: '2026-12-07' }), task('Two', { start: '2026-12-07', start_time: '08:00' })], at(7, 9)), { title: '2 tasks are ready to start', body: 'One\n08:00 Two' })
  assert.equal(startNotice([], at(7, 9)), null)
  assert.deepEqual(dueNotice([task('Call', { due: '2026-12-07', due_time: '10:30' })], at(7, 10, 30)), { title: 'Due: Call', body: 'Today 10:30' })
})

// ---- The file ----

test('a 0.6.6 tasks.json loads unchanged, and is written back without start fields', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-start-'))
  try {
    const v066 = {
      format: 'orca-tasks', version: 1, schema: 3, revision: 7, updated_at: '2026-12-01T00:00:00.000Z',
      statuses: DEFAULT_STATUSES,
      tasks: [{ id: 't-v066task', title: 'A 0.6.6 task', notes: '', created_at: '2026-11-20T00:00:00.000Z', updated_at: '2026-11-20T00:00:00.000Z', due: '2026-12-10', due_time: null, priority: 'high', project: null, tags: [], source: null, done_at: null, status: 'open', waiting_on: null, held_at: null, state: 'todo', state_name: 'To Do', closed_at: null, handoffs: [], rank: 3 }]
    }
    await writeFile(join(home, 'tasks.json'), JSON.stringify(v066), 'utf8')
    const store = new TaskStore({ home, now: () => NOW })
    const [read] = (await store.read()).tasks
    assert.deepEqual({ ...read, start: undefined, start_time: undefined }, { ...v066.tasks[0], start: undefined, start_time: undefined })
    assert.deepEqual([read.start, read.start_time], [null, null])
    assert.equal(await store.migrate(), false, 'no migration step: the schema is the same')
    await store.add({ title: 'With a start', start: '2026-12-09', due: '2026-12-10' })
    const written = JSON.parse(await readFile(join(home, 'tasks.json'), 'utf8'))
    assert.deepEqual(written.tasks[0], v066.tasks[0], 'the 0.6.6 task is written as it was')
    assert.deepEqual([written.tasks[1].start, written.tasks[1].start_time, written.schema], ['2026-12-09', null, 3])
    await store.update(written.tasks[1].id, { start: null })
    assert.equal('start' in JSON.parse(await readFile(join(home, 'tasks.json'), 'utf8')).tasks[1], false, 'cleared: gone from the file')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('an inbox line whose start is after its due comes in without the start', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-start-'))
  try {
    const store = new TaskStore({ home, now: () => NOW })
    await writeFile(store.inboxPath, '- [ ] Fine start:tue due:fri\n- [ ] Backwards start:fri due:tue\n', 'utf8')
    const added = await store.takeInbox(store.inboxPath, 0)
    assert.deepEqual(added.map((t) => [t.title, t.start, t.due]), [['Fine', '2026-12-08', '2026-12-11'], ['Backwards', null, '2026-12-08']])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('merging keeps the keeper its start, unless the merged due comes before it', () => {
  const keeper = task('keep', { start: '2026-12-09', due: '2026-12-12' })
  const earlier = task('earlier', { due: '2026-12-08' })
  const later = task('later', { due: '2026-12-11' })
  assert.equal(mergeTasks(keeper, [later], {}, NOW, DEFAULT_STATUSES).keeper.start, '2026-12-09')
  const merged = mergeTasks(keeper, [earlier], {}, NOW, DEFAULT_STATUSES).keeper
  assert.deepEqual([merged.due, merged.start], ['2026-12-08', null])
})
