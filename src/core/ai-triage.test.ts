// Triage with AI (ai-triage.ts) with a stand-in for Claude Code: what the prompt holds, how the
// answer is checked, dates across a month end and a year end, batches, duplicates, apply (merges
// too) and undo. Nothing here runs the real agent.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskStore } from './store.ts'
import { DEFAULT_STATUSES } from './statuses.ts'
import { stubAgent } from './test/stub-agent.ts'
import { AGENT_ARGS, runAgent, SuggestError } from './suggest.ts'
import { changeItem, changeRows, dayLoad, emptyReview, markApplied, markRestored, mergeApplies, mergeItem, mergeKey, patchReview, stampsOf, quotedFrom, NOTE_PREFIX, parseTriage, progressStatus, readDay, readTriage, reviewOrder, saveTriage, suggestTriage, triageInputs, triageNote, triagePrompt, withTriageNote, workloadTasks, type MergeMode, type TriageItem, type TriageSuggestion } from './ai-triage.ts'
import type { Task } from './types.ts'

const statuses = DEFAULT_STATUSES.map((s) => ({ ...s }))
const PROJECTS = ['website', 'planning']

async function setup(now = new Date(2026, 11, 1, 10)) {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-triage-'))
  let clock = now
  const store = new TaskStore({ home, now: () => clock })
  const add = async (fields: Parameters<TaskStore['add']>[0]) => {
    clock = new Date(clock.getTime() + 1000)
    return (await store.add(fields)).task
  }
  const report = await add({ title: 'Write the quarterly report', notes: 'The board wants it by Friday 2026-12-04.', source: 'chat:42', tags: ['report'] })
  const invoice = await add({ title: 'Pay the hosting invoice', project: 'website' })
  const review = await add({ title: 'Review the onboarding doc', notes: 'Waiting on the draft from the design team.' })
  const cleanup = await add({ title: 'Tidy the spare bucket', notes: 'Already done last week.' })
  const busy = await add({ title: 'Refactor the importer', priority: 'high', start: '2026-12-02', state: 'In Progress' })
  const closed = await store.setDone((await add({ title: 'Closed one' })).id, true)
  const agent = await stubAgent(home)
  const seen = join(home, 'seen.json')
  const env = (answer: string, extra: Record<string, string> = {}) => ({ ...process.env, STUB_MODE: 'echo', STUB_ANSWER: answer, STUB_SEEN: seen, ...extra })
  return {
    home,
    store,
    report,
    invoice,
    review,
    cleanup,
    busy,
    closed,
    agent,
    seen,
    env,
    tick: (ms = 60_000) => (clock = new Date(clock.getTime() + ms)),
    stop: () => rm(home, { recursive: true, force: true })
  }
}

const ctx = (tasks: readonly Task[], runDate = '2026-12-01') => ({ runDate, statuses, projects: PROJECTS, tasks })

test('the prompt holds only the listed fields: To Do tasks in full, other open tasks as workload, the run date with its weekday, the projects', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const inputs = triageInputs(tasks, 'todo')
    assert.deepEqual(inputs.map((i) => i.id), [t.report.id, t.invoice.id, t.review.id, t.cleanup.id], 'only To Do, in created order')
    assert.deepEqual(Object.keys(inputs[0]).sort(), ['created', 'due', 'id', 'notes', 'priority', 'project', 'sent_to', 'sources', 'start', 'tags', 'title'])
    const workload = workloadTasks(tasks, 'todo')
    assert.deepEqual(workload, [{ title: 'Refactor the importer', priority: 'high', start: '2026-12-02', due: null }], 'other open tasks only, closed ones left out')
    const prompt = triagePrompt(inputs, { runDate: '2026-12-01', status: statuses[0], statuses, projects: PROJECTS, workload })
    assert.match(prompt, /The run date is Tue 2026-12-01/)
    assert.ok(prompt.includes(JSON.stringify(inputs)))
    assert.ok(prompt.includes(JSON.stringify(workload)))
    assert.ok(prompt.includes(JSON.stringify(PROJECTS)))
    assert.match(prompt, /"Pending"/)
    assert.match(prompt, /"Done" or "Cancelled"/)
    assert.match(prompt, /\{"day":"Wed 2026-12-02","starts":1,"due":0\}/, 'the planned load counts the work already planned')
    for (const absent of ['Closed one', t.home, 'updated_at', 'handoffs', t.busy.id, 'state_name']) assert.ok(!prompt.includes(absent), `no ${absent}`)
    assert.ok(!/\b(today|tomorrow)\b/i.test(prompt.split('Everything below')[0].replace(/never as a relative word like today, tomorrow or next week/, '')), 'the rules name days exactly')
  } finally {
    await t.stop()
  }
})

test('the calendar and the planned load run across a month end and a year end', () => {
  const prompt = triagePrompt([], { runDate: '2026-12-29', status: statuses[0], statuses, projects: [], workload: [] })
  assert.match(prompt, /Tue 2026-12-29, Wed 2026-12-30, Thu 2026-12-31, Fri 2027-01-01, Sat 2027-01-02/)
  assert.match(triagePrompt([], { runDate: '2026-11-29', status: statuses[0], statuses, projects: [], workload: [] }), /Mon 2026-11-30, Tue 2026-12-01/)
  assert.deepEqual(dayLoad([{ start: '2027-01-01', due: '2026-12-31' }, { start: '2026-12-28', due: null }], '2026-12-30'), [
    { day: 'Thu 2026-12-31', starts: 0, due: 1 },
    { day: 'Fri 2027-01-01', starts: 1, due: 0 }
  ])
})

test('readDay: exact dates, with or without the right weekday; relative words and wrong weekdays are not dates', () => {
  assert.equal(readDay('2027-01-04'), '2027-01-04')
  assert.equal(readDay('Mon 2027-01-04'), '2027-01-04')
  assert.equal(readDay('Monday, 2027-01-04'), '2027-01-04')
  assert.equal(readDay('Tue 2027-01-04'), false, 'weekday does not match')
  assert.equal(readDay('tomorrow'), false)
  assert.equal(readDay('2026-02-30'), false)
  assert.equal(readDay(20270104), false)
  assert.equal(readDay(null), null)
  assert.equal(readDay(''), null)
})

test('a good answer: priority, start, a due day quoted from the notes, Pending with what it waits on, a project, a close flag; duplicate_of (asked before 1.0.0) is left to the duplicates part', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const batch = triageInputs(tasks, 'todo')
    const answer = JSON.stringify({
      suggestions: [
        { id: t.report.id, priority: 'high', start: 'Wed 2026-12-02', due: '2026-12-04', due_from: 'by Friday 2026-12-04', reason: 'Due Fri 2026-12-04 per the notes', confidence: 0.9 },
        { id: t.invoice.id, priority: 'MEDIUM', start: '2026-12-03', project: 'Website', reason: 'Bill', confidence: '70%' },
        { id: t.review.id, status: 'pending', waiting_on: 'the draft from the design team', duplicate_of: [t.invoice.id], reason: 'Waits on a draft', confidence: 'high' },
        { id: t.cleanup.id, status: 'Done', reason: 'The notes say it is done', confidence: 0.6 }
      ]
    })
    const { suggestions, warnings } = parseTriage(`Here:\n\`\`\`json\n${answer}\n\`\`\``, batch, ctx(tasks))
    assert.deepEqual(warnings, [])
    const by = new Map(suggestions.map((s) => [s.id, s]))
    assert.deepEqual(by.get(t.report.id)?.changes, { priority: 'high', start: '2026-12-02', due: '2026-12-04' })
    assert.equal(by.get(t.report.id)?.due_from, 'by Friday 2026-12-04')
    assert.deepEqual(by.get(t.invoice.id)?.changes, { priority: 'medium', start: '2026-12-03' }, 'the project it already has is no change')
    assert.equal(by.get(t.invoice.id)?.confidence, 0.7)
    assert.deepEqual(by.get(t.review.id)?.changes, { state: 'pending', waiting_on: 'the draft from the design team' })
    assert.deepEqual(by.get(t.review.id)?.duplicates, [], 'duplicates are the run\'s own groups since 1.0.0')
    assert.deepEqual(by.get(t.cleanup.id)?.changes, {}, 'closing is never a change accepted with the rest')
    assert.deepEqual(by.get(t.cleanup.id)?.close, { state: 'done', name: 'Done', kind: 'done' })
    assert.deepEqual(by.get(t.report.id)?.before, { priority: 'none', start: null, due: null, state: 'todo', state_name: 'To Do', waiting_on: null, project: null })
  } finally {
    await t.stop()
  }
})

test('a bad answer: unknown ids, statuses and projects, past or relative days, a start after the due, an invented due day are dropped with a warning', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const batch = triageInputs(tasks, 'todo')
    const answer = JSON.stringify({
      suggestions: [
        { id: 't-madeup', priority: 'high' },
        { id: t.busy.id, priority: 'low', reason: 'not in the batch' },
        { id: t.report.id, start: '2026-12-07', due: '2026-12-04', due_from: 'by Friday 2026-12-04' },
        { id: t.invoice.id, start: 'tomorrow', due: '2026-12-10', due_from: 'end of the month', project: 'Secret Project', priority: 'asap' },
        { id: t.review.id, start: '2026-11-30', status: 'Pending', status_note: 'x' },
        { id: t.cleanup.id, status: 'Blocked', due: 'Thu 2026-12-04', due_from: 'Already done' },
        { id: t.cleanup.id, priority: 'low' },
        'not an object'
      ]
    })
    const { suggestions, warnings } = parseTriage(answer, batch, ctx(tasks))
    assert.deepEqual(suggestions.map((s) => [s.id, s.changes]), [[t.report.id, { due: '2026-12-04' }]], 'only what passed the checks')
    const all = warnings.join('\n')
    for (const expected of [
      /Unknown task id t-madeup/,
      new RegExp(`Unknown task id ${t.busy.id}`),
      /start Mon 2026-12-07 is after the due day Fri 2026-12-04/,
      /start "tomorrow" is not an exact date/,
      /due Thu 2026-12-10 does not quote the task's own words/,
      /project "Secret Project" is not one of the projects/,
      /priority "asap"/,
      /start Mon 2026-11-30 is before the run date/,
      /moving to Pending needs what it waits on/,
      /status "Blocked" is not one of the statuses/,
      /due "Thu 2026-12-04" is not an exact date/,
      /a second suggestion for the same task/,
      /not an object/
    ]) assert.match(all, expected)
    assert.throws(() => parseTriage('I would make the report high priority.', batch, ctx(tasks)), (e: unknown) => e instanceof SuggestError && e.code === 'bad_json')
    assert.throws(() => parseTriage('{"groups":[]}', batch, ctx(tasks)), (e: unknown) => e instanceof SuggestError && e.code === 'bad_json')
  } finally {
    await t.stop()
  }
})

test('In Progress: offered for To Do only, with why; dropped without why, for a task starting after the run date, or from another status', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const [todo, inProgress, pending] = statuses
    assert.equal(progressStatus(statuses, todo)?.name, 'In Progress')
    assert.equal(progressStatus(statuses, pending), null, 'only the first open status gets it')
    // Another open status is not In Progress; In Progress renamed is still the one.
    const custom = [todo, { ...inProgress, name: 'Doing' }, { id: 'review', name: 'Review', color: 'gray', kind: 'open', closed: false } as const, ...statuses.slice(2)]
    assert.equal(progressStatus(custom, todo)?.name, 'Doing')
    assert.equal(progressStatus(custom.filter((s) => s.id !== inProgress.id), todo), null, 'none when In Progress is gone')
    // A task handed to a bot and sent to a project: the agent sees who, by name only.
    const handoff = (bot: string, type: string, returned_at: string | null = null) => ({ bot, type, sent_at: '2026-11-30T12:00:00.000Z', returned_at })
    const withSends = (handoffs: object[]) => tasks.map((task) => (task.id === t.report.id ? ({ ...task, handoffs, workspaces: [{ agent: 'codex', sent_at: '2026-11-27T12:00:00.000Z' }, { agent: 'claude', sent_at: '2026-11-30T12:00:00.000Z' }] } as unknown as Task) : task))
    const inputs = triageInputs(withSends([handoff('Bea', 'handoff'), handoff('Ada', 'handoff'), handoff('Ada', 'status')]), 'todo')
    assert.deepEqual(inputs[0].sent_to, ['bot Ada, Mon 2026-11-30', 'coding agent claude, Mon 2026-11-30'], 'the bot it is with, and the last project send, each with its day')
    assert.deepEqual(triageInputs(withSends([handoff('Ada', 'handoff', '2026-11-30T10:00:00.000Z')]), 'todo')[0].sent_to, ['coding agent claude, Mon 2026-11-30'], 'a task taken back is not with the bot')
    assert.deepEqual(triageInputs(withSends([handoff('Ada', 'handoff'), handoff('Bea', 'question')]), 'todo')[0].sent_to, ['coding agent claude, Mon 2026-11-30'], 'a question is not work handed over')
    assert.deepEqual(inputs[1].sent_to, [])
    const prompt = triagePrompt(inputs, { runDate: '2026-12-01', status: todo, statuses, projects: [], workload: [] })
    assert.match(prompt, /- status: "In Progress" when work on the task is under way or should be now, with progress_reason/)
    assert.match(prompt, /"progress_reason":null/)
    const held = triagePrompt([], { runDate: '2026-12-01', status: pending, statuses, projects: [], workload: [] })
    assert.ok(!held.includes('progress_reason'), 'not offered when triaging another status')

    const batch = triageInputs(tasks, 'todo')
    const answer = JSON.stringify({
      suggestions: [
        { id: t.report.id, status: 'In Progress', progress_reason: 'The checklist shows 2 of 5 steps done', reason: 'Work has begun', confidence: 0.8 },
        { id: t.invoice.id, status: 'in progress', reason: 'No why given' },
        { id: t.review.id, status: 'In Progress', progress_reason: 'Due very close', start: '2026-12-03', reason: 'x' },
        { id: t.cleanup.id, status: 'To Do', reason: 'Already there' }
      ]
    })
    // A later start the checks drop (after the due day) still says the work is not under way.
    const dueSoon = tasks.map((task) => (task.id === t.invoice.id ? { ...task, due: '2026-12-02' } : task))
    const late = parseTriage(JSON.stringify({ suggestions: [{ id: t.invoice.id, status: 'In Progress', progress_reason: 'Due very close', start: '2026-12-04' }] }), triageInputs(dueSoon, 'todo'), ctx(dueSoon))
    assert.deepEqual(late.suggestions, [])
    assert.match(late.warnings.join('\n'), /moving to In Progress while it starts Fri 2026-12-04, after the run date/)
    const { suggestions, warnings } = parseTriage(answer, batch, ctx(tasks))
    assert.deepEqual(suggestions.map((s) => [s.id, s.changes, s.progress_reason]), [
      [t.report.id, { state: inProgress.id }, 'The checklist shows 2 of 5 steps done'],
      [t.review.id, { start: '2026-12-03' }, null]
    ])
    const all = warnings.join('\n')
    assert.match(all, /moving to In Progress needs why work is under way \(progress_reason\)/)
    assert.match(all, /moving to In Progress while it starts Thu 2026-12-03, after the run date/)
    // The row: Status To Do → In Progress, with why; an edit that drops the move shows no status.
    const s = suggestions[0]
    const name = (id: string) => statuses.find((d) => d.id === id)?.name ?? id
    assert.deepEqual(changeRows(s, s.changes, name), [{ label: 'Status', before: 'To Do', after: 'In Progress', note: 'The checklist shows 2 of 5 steps done' }])
    // A run kept before 1.2.0 has no progress_reason: read as none.
    const { progress_reason: _, ...old } = s
    assert.equal(changeRows(old, old.changes, name)[0].note, null)

    // From Pending, In Progress is not offered: dropped.
    await t.store.update(t.review.id, { waiting_on: 'Sam' })
    const heldTasks = (await t.store.read()).tasks
    const fromHold = parseTriage(JSON.stringify({ suggestions: [{ id: t.review.id, status: 'In Progress', progress_reason: 'Sam answered' }] }), triageInputs(heldTasks, 'pending'), ctx(heldTasks))
    assert.deepEqual(fromHold.suggestions, [])
    assert.match(fromHold.warnings.join('\n'), /moving to In Progress is not something triage suggests/)

    // Applied as an edit: the task moves, with the line in its notes.
    const applied = await t.store.applyTriage('run-p', [changeItem(s, { changes: s.changes })], '2026-12-01')
    assert.deepEqual(applied.applied.map((x) => [x.id, x.state, x.waiting_on]), [[t.report.id, inProgress.id, null]])
    assert.match(applied.applied[0].notes, /AI triage Tue 2026-12-01: status In Progress$/)
  } finally {
    await t.stop()
  }
})

test('dates across a month end and a year end are checked against the run date', async () => {
  const t = await setup(new Date(2026, 11, 31, 9))
  try {
    await t.store.update(t.report.id, { notes: 'Send it before Mon 2027-01-04.' })
    const tasks = (await t.store.read()).tasks
    const batch = triageInputs(tasks, 'todo')
    const answer = JSON.stringify({
      suggestions: [
        { id: t.report.id, start: 'Fri 2027-01-01', due: 'Mon 2027-01-04', due_from: 'before Mon 2027-01-04' },
        { id: t.invoice.id, start: '2026-12-30' },
        { id: t.review.id, start: '2026-12-31' }
      ]
    })
    const { suggestions, warnings } = parseTriage(answer, batch, ctx(tasks, '2026-12-31'))
    assert.deepEqual(suggestions.map((s) => s.changes), [{ start: '2027-01-01', due: '2027-01-04' }, { start: '2026-12-31' }])
    assert.match(warnings.join('\n'), /start Wed 2026-12-30 is before the run date/)
    const monthEnd = parseTriage(JSON.stringify({ suggestions: [{ id: t.invoice.id, start: '2026-12-01' }, { id: t.review.id, start: '2026-11-29' }] }), batch, ctx(tasks, '2026-11-30'))
    assert.deepEqual(monthEnd.suggestions.map((s) => s.changes), [{ start: '2026-12-01' }])
    assert.match(monthEnd.warnings.join('\n'), /start Sun 2026-11-29 is before the run date/)
  } finally {
    await t.stop()
  }
})

test('suggestTriage: batches of --limit, each told the days the earlier ones planned; no tools; the run is kept', async () => {
  const t = await setup()
  try {
    await t.store.update(t.invoice.id, { start: '2026-12-04' })
    await t.store.update(t.review.id, { start: '2026-12-08' })
    const tasks = (await t.store.read()).tasks
    const count = join(t.home, 'count')
    const first = JSON.stringify({ suggestions: [{ id: t.report.id, start: '2026-12-03', priority: 'high', reason: 'Big', confidence: 0.9 }] })
    const second = JSON.stringify({ suggestions: [{ id: t.review.id, start: '2026-12-02', reason: 'Small', confidence: 0.5 }] })
    const batches: string[] = []
    const result = await suggestTriage(tasks, statuses, { command: t.agent, env: t.env(`${first}\n---\n${second}`, { STUB_COUNT: count }), runDate: '2026-12-01', projects: PROJECTS, limit: 2, onBatch: (n, of) => batches.push(`${n}/${of}`), runId: () => 'run-1' })
    assert.deepEqual(batches, ['1/2', '2/2'])
    assert.deepEqual([result.considered, result.batches, result.run, result.status.name], [4, 2, 'run-1', 'To Do'])
    assert.deepEqual(result.suggestions.map((s) => s.id), [t.review.id, t.report.id], 'review order: by start day')
    assert.match(await readFile(`${t.seen}.0`, 'utf8'), /\{"day":"Tue 2026-12-08","starts":1,"due":0\}/, 'the first batch counts a later batch\'s own start')
    const secondPrompt = await readFile(`${t.seen}.1`, 'utf8')
    assert.match(secondPrompt, /\{"day":"Thu 2026-12-03","starts":1,"due":0\}/, 'the first batch planned a start on Thu 2026-12-03')
    assert.match(secondPrompt, /\{"day":"Fri 2026-12-04","starts":1,"due":0\}/, 'a first-batch task keeps its own start in the load')
    assert.ok(!secondPrompt.includes(`"id":"${t.report.id}"`), 'each task in one batch')
    await saveTriage(t.home, result)
    assert.equal((await readTriage(t.home))?.run, 'run-1')
    const seen = JSON.parse(await readFile(t.seen, 'utf8'))
    assert.deepEqual(seen.args, AGENT_ARGS)
  } finally {
    await t.stop()
  }
})

test('no tasks in the status: the agent is not run, and the run is kept even in a folder not made yet', async () => {
  const t = await setup()
  try {
    const result = await suggestTriage((await t.store.read()).tasks, statuses, { command: '/nonexistent/claude', runDate: '2026-12-01', projects: [], state: 'Pending' })
    assert.deepEqual([result.considered, result.batches, result.suggestions.length], [0, 0, 0])
    await saveTriage(join(t.home, 'not-made-yet'), result)
    assert.equal((await readTriage(join(t.home, 'not-made-yet')))?.considered, 0)
  } finally {
    await t.stop()
  }
})

test('Claude Code missing, too slow, failing or stopped: an error with a code, nothing suggested', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const base = { runDate: '2026-12-01', projects: [] }
    await assert.rejects(suggestTriage(tasks, statuses, { ...base, command: join(t.home, 'no-claude') }), (e: unknown) => e instanceof SuggestError && e.code === 'agent_missing')
    await assert.rejects(suggestTriage(tasks, statuses, { ...base, command: t.agent, env: { ...process.env, STUB_MODE: 'slow' }, timeoutMs: 300 }), (e: unknown) => e instanceof SuggestError && e.code === 'timeout')
    await assert.rejects(suggestTriage(tasks, statuses, { ...base, command: t.agent, env: { ...process.env, STUB_MODE: 'fail' } }), (e: unknown) => e instanceof SuggestError && e.code === 'agent_failed')
    const abort = new AbortController()
    setTimeout(() => abort.abort(), 200)
    await assert.rejects(runAgent('x', { command: t.agent, env: { ...process.env, STUB_MODE: 'slow' }, signal: abort.signal }), (e: unknown) => e instanceof SuggestError && e.code === 'cancelled')
  } finally {
    await t.stop()
  }
})

test('a due day needs the task\'s own words that say when, not any fragment', () => {
  const task = { title: 'Pay the invoice', notes: 'Send it before the Thursday call. The board wants it by Friday 2026-12-04.', sources: ['chat:42'] }
  assert.equal(quotedFrom('the', task), false, 'too short')
  assert.equal(quotedFrom('Pay the invoice', task), false, 'says nothing about when')
  assert.equal(quotedFrom('before the Thursday call', task), true)
  assert.equal(quotedFrom('by Friday 2026-12-04', task), true)
  assert.equal(quotedFrom('by Monday 2026-12-07', task), false, 'not in the task')
})

test('the triage line in the notes: one line, replacing an earlier triage line at the end', () => {
  const note = triageNote({ priority: 'high', start: '2026-12-02', state: 'pending', waiting_on: 'Sam' }, statuses, '2026-12-01')
  assert.equal(note, `${NOTE_PREFIX} Tue 2026-12-01: priority high, start Wed 2026-12-02, status Pending (waiting on Sam)`)
  assert.equal(withTriageNote('', note), note)
  assert.equal(withTriageNote('Call first.\n', note), `Call first.\n\n${note}`)
  assert.equal(withTriageNote(`Call first.\n\n${NOTE_PREFIX} Mon 2026-11-30: priority low`, note), `Call first.\n\n${note}`)
  assert.equal(withTriageNote('Call first.\n\nAI tidy-up Mon 2026-11-30: priority low', note), `Call first.\n\n${note}`, 'a line 1.0.0 wrote')
})

test('reviewOrder: by start day, then priority, then title', () => {
  const s = (id: string, start: string | null, priority: 'high' | 'low' | 'none') => ({ id, title: id, before: { priority: 'none', start: null, due: null, state: 'todo', state_name: 'To Do', waiting_on: null, project: null }, changes: { ...(start ? { start } : {}), priority }, due_from: null, close: null, duplicates: [], reason: '', confidence: 1, based_on: '' }) as TriageSuggestion
  assert.deepEqual(reviewOrder([s('c', null, 'high'), s('b', '2026-12-03', 'low'), s('a', '2026-12-03', 'high'), s('d', '2026-12-02', 'none')]).map((x) => x.id), ['d', 'a', 'b', 'c'])
})

test('apply: as an edit, with a line in the notes; a changed or unfitting task is skipped; more of one run add to the undo; undo puts back all but what changed since', async () => {
  const t = await setup()
  try {
    const first = await t.store.applyTriage('run-1', [{ id: t.report.id, changes: { priority: 'high', start: '2026-12-02', due: '2026-12-04' }, based_on: t.report.updated_at }], '2026-12-01')
    assert.equal(first.applied.length, 1)
    const report = first.applied[0]
    assert.deepEqual([report.priority, report.start, report.due], ['high', '2026-12-02', '2026-12-04'])
    assert.match(report.notes, /The board wants it by Friday 2026-12-04\.\n\nAI triage Tue 2026-12-01: priority high, start Wed 2026-12-02, due Fri 2026-12-04$/)
    t.tick()
    const second = await t.store.applyTriage(
      'run-1',
      [
        { id: t.review.id, changes: { state: 'pending', waiting_on: 'the draft' }, based_on: t.review.updated_at },
        { id: t.invoice.id, changes: { priority: 'low' }, based_on: 'an earlier time' },
        { id: t.cleanup.id, changes: { start: '2026-12-09', due: '2026-12-08' } },
        { id: 't-gone', changes: { priority: 'low' } }
      ],
      '2026-12-01'
    )
    assert.deepEqual(second.applied.map((x) => [x.id, x.state, x.waiting_on]), [[t.review.id, 'pending', 'the draft']])
    assert.deepEqual(second.skipped.map((x) => x.id), [t.invoice.id, t.cleanup.id, 't-gone'])
    assert.match(second.skipped[0].reason, /changed after the suggestion/)
    assert.match(second.skipped[1].reason, /after the due day/)
    const file = await t.store.read()
    assert.deepEqual(file.last_triage?.entries.map((e) => e.id), [t.report.id, t.review.id], 'the same run: one undo for both')
    // A task changed by hand after the triage is not put back.
    t.tick()
    await t.store.update(t.review.id, { title: 'Review the onboarding doc (v2)' })
    const undo = await t.store.undoTriage()
    assert.deepEqual(undo.restored.map((x) => [x.id, x.priority, x.start ?? null, x.notes]), [[t.report.id, 'none', null, 'The board wants it by Friday 2026-12-04.']])
    assert.deepEqual(undo.kept.map((x) => x.id), [t.review.id])
    assert.equal((await t.store.read()).last_triage, null)
    await assert.rejects(t.store.undoTriage(), /no Triage with AI change to undo/)
    // Another run starts its own undo.
    await t.store.applyTriage('run-1', [{ id: t.invoice.id, changes: { priority: 'low' } }], '2026-12-01')
    await t.store.applyTriage('run-2', [{ id: t.cleanup.id, changes: { priority: 'low' } }], '2026-12-01')
    assert.deepEqual((await t.store.read()).last_triage?.entries.map((e) => e.id), [t.cleanup.id])
  } finally {
    await t.stop()
  }
})

test('the file keeps last_triage as an optional field that 0.8.0 reads and keeps', async () => {
  const t = await setup()
  try {
    await t.store.applyTriage('run-1', [{ id: t.report.id, changes: { priority: 'high' } }], '2026-12-01')
    const raw = JSON.parse(await readFile(t.store.path, 'utf8'))
    assert.deepEqual([raw.format, raw.version, raw.schema], ['orca-tasks', 1, 3], 'no format or schema change')
    assert.equal(raw.last_triage.run, 'run-1')
  } finally {
    await t.stop()
  }
})

test('the delete flag: a reason is kept for the person to act on, never as a change; a flag that is not a reason is dropped', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const batch = triageInputs(tasks, 'todo')
    const answer = JSON.stringify({
      suggestions: [
        { id: t.cleanup.id, delete: 'Its notes say it is done already; nothing is left to do.', reason: 'Obsolete', confidence: 0.7 },
        { id: t.invoice.id, delete: true, priority: 'high', reason: 'Bill', confidence: 0.7 },
        { id: t.review.id, delete: 42, reason: 'Odd', confidence: 0.5 }
      ]
    })
    const { suggestions, warnings } = parseTriage(answer, batch, ctx(tasks))
    const by = new Map(suggestions.map((s) => [s.id, s]))
    assert.deepEqual([by.get(t.cleanup.id)?.delete_reason, by.get(t.cleanup.id)?.changes], ['Its notes say it is done already; nothing is left to do.', {}])
    assert.deepEqual([by.get(t.invoice.id)?.delete_reason, by.get(t.invoice.id)?.changes], ['It looks safe to delete.', { priority: 'high' }])
    assert.equal(by.has(t.review.id), false, 'nothing else to say: no suggestion')
    assert.match(warnings.join('\n'), /a delete flag that is not a reason; dropped/)
    assert.match(triagePrompt(batch, { runDate: '2026-12-01', status: statuses[0], statuses, projects: [], workload: [] }), /- delete: one short line saying why the task looks safe to delete/)
  } finally {
    await t.stop()
  }
})

test('delete in a triage run: as rm does, undone with the run\'s other changes, the task back exactly and at its place', async () => {
  const t = await setup()
  try {
    await t.store.update(t.review.id, { notes: 'Waiting on the draft.\n- [ ] read it', tags: ['docs'] })
    const before = (await t.store.read()).tasks
    const reviewBefore = before.find((x) => x.id === t.review.id) as Task
    const place = before.indexOf(reviewBefore)
    t.tick()
    const first = await t.store.applyTriage('run-1', [{ id: t.report.id, changes: { priority: 'high' } }], '2026-12-01')
    t.tick()
    const second = await t.store.applyTriage('run-1', [{ id: t.review.id, delete: true, based_on: reviewBefore.updated_at }, { id: t.invoice.id, delete: true }], '2026-12-01')
    assert.deepEqual([first.applied.length, second.deleted.map((x) => x.id).sort()], [1, [t.invoice.id, t.review.id].sort()])
    const gone = (await t.store.read()).tasks
    assert.equal(gone.some((x) => x.id === t.review.id || x.id === t.invoice.id), false)
    assert.deepEqual((await t.store.read()).last_triage?.entries.map((e) => [e.id, e.deleted ?? false]), [[t.report.id, false], [t.review.id, true], [t.invoice.id, true]])
    const undo = await t.store.undoTriage()
    assert.deepEqual(undo.restored.map((x) => x.id).sort(), [t.report.id, t.review.id, t.invoice.id].sort())
    const after = (await t.store.read()).tasks
    assert.deepEqual(after.map((x) => x.id), before.map((x) => x.id), 'every task back in its place')
    assert.deepEqual(after.find((x) => x.id === t.review.id), reviewBefore, 'the deleted task back exactly: id, fields, notes, history')
    assert.equal(after.indexOf(after.find((x) => x.id === t.review.id) as Task), place)
    assert.equal(after.find((x) => x.id === t.report.id)?.priority, 'none', 'the other change of the run is undone with it')
  } finally {
    await t.stop()
  }
})

test('undo puts several deleted tasks back in their places, also one changed before it was deleted in the same run', async () => {
  const t = await setup()
  try {
    const before = (await t.store.read()).tasks
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.invoice.id, changes: { priority: 'high' } }], '2026-12-01')
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.report.id, delete: true }], '2026-12-01')
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.cleanup.id, delete: true }, { id: t.invoice.id, delete: true, based_on: null }], '2026-12-01')
    assert.deepEqual((await t.store.read()).tasks.map((x) => x.id), before.map((x) => x.id).filter((id) => ![t.report.id, t.cleanup.id, t.invoice.id].includes(id)))
    await t.store.undoTriage()
    const after = (await t.store.read()).tasks
    assert.deepEqual(after.map((x) => x.id), before.map((x) => x.id), 'each back in its place')
    assert.deepEqual(after.find((x) => x.id === t.invoice.id), before.find((x) => x.id === t.invoice.id), 'as it was before the run, not as it was when deleted')
  } finally {
    await t.stop()
  }
})

test('In Progress in a triage run: the task moves there as its status menu would, no line in the notes, the row started; again, closed or without the status: skipped; undo puts it back', async () => {
  const t = await setup()
  try {
    await t.store.update(t.review.id, { waiting_on: 'Bob' })
    const before = (await t.store.read()).tasks
    t.tick()
    const result = await t.store.applyTriage('run-1', [{ id: t.report.id, progress: true }, { id: t.review.id, progress: true }], '2026-12-01')
    assert.deepEqual([result.started.map((x) => x.id), result.applied, result.done, result.deleted], [[t.report.id, t.review.id], [], [], []])
    for (const task of result.started) {
      assert.deepEqual([task.state, task.waiting_on], ['in-progress', null], 'in In Progress, off hold')
      assert.equal(task.notes, before.find((x) => x.id === task.id)?.notes, 'no AI triage line: the person did it')
    }
    const marks = markApplied(emptyReview(true), result)
    assert.deepEqual(marks.rows, { [t.report.id]: 'started', [t.review.id]: 'started' })
    assert.deepEqual(marks.bases, Object.fromEntries(result.started.map((x) => [x.id, x.updated_at])))
    // Again, on a task in In Progress already, or closed: skipped, nothing written.
    const again = await t.store.applyTriage('run-1', [{ id: t.report.id, progress: true }, { id: t.closed.id, progress: true }], '2026-12-01')
    assert.deepEqual([again.started, again.skipped.map((x) => x.reason)], [[], ['it is in In Progress already', 'it is closed already']])
    const undo = await t.store.undoTriage()
    assert.deepEqual(undo.restored.map((x) => x.id).sort(), [t.report.id, t.review.id].sort())
    assert.deepEqual((await t.store.read()).tasks, before, 'back as they were: the held one on hold again')
  } finally {
    await t.stop()
  }
})

test('done in a triage run: as orca-tasks done marks it, no line in the notes, undone with the run\'s other changes back to the status it had', async () => {
  const t = await setup()
  try {
    // One task on hold first: undo puts it back there, not in To Do.
    await t.store.update(t.review.id, { waiting_on: 'Bob' })
    const before = (await t.store.read()).tasks
    const held = before.find((x) => x.id === t.review.id) as Task
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.report.id, changes: { priority: 'high' } }], '2026-12-01')
    t.tick()
    const result = await t.store.applyTriage('run-1', [{ id: t.review.id, done: true, based_on: held.updated_at }, { id: t.invoice.id, done: true }], '2026-12-01')
    assert.deepEqual([result.done.map((x) => x.id).sort(), result.applied, result.deleted], [[t.invoice.id, t.review.id].sort(), [], []])
    const marked = (await t.store.read()).tasks
    for (const id of [t.review.id, t.invoice.id]) {
      const task = marked.find((x) => x.id === id) as Task
      assert.equal(task.state, 'done', 'in Done, as orca-tasks done puts it')
      assert.ok(task.done_at, 'with the time it was done')
      assert.equal(task.notes, before.find((x) => x.id === id)?.notes, 'no AI triage line: the person did it')
    }
    // A second press, on a task closed already: skipped, nothing written.
    const again = await t.store.applyTriage('run-1', [{ id: t.invoice.id, done: true }], '2026-12-01')
    assert.deepEqual([again.done, again.skipped.map((x) => x.reason)], [[], ['it is closed already']])
    const undo = await t.store.undoTriage()
    assert.deepEqual(undo.restored.map((x) => x.id).sort(), [t.report.id, t.review.id, t.invoice.id].sort())
    const after = (await t.store.read()).tasks
    assert.deepEqual(after, before, 'every task back as it was: the held one on hold again, the other in To Do')
  } finally {
    await t.stop()
  }
})

test('one action of a triage run undone at a time (⌘Z): its tasks back as they were, a deleted one at its place, the run\'s other changes kept for Undo last triage', async () => {
  const t = await setup()
  try {
    const before = (await t.store.read()).tasks
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.report.id, changes: { priority: 'high' } }, { id: t.invoice.id, changes: { priority: 'low' } }], '2026-12-01')
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.review.id, done: true }], '2026-12-01')
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.cleanup.id, delete: true }], '2026-12-01')
    // The last first: the deleted task back exactly, at its place.
    const del = await t.store.undoTriageItems('run-1', [{ id: t.cleanup.id, delete: true }])
    assert.deepEqual(del.restored.map((x) => x.id), [t.cleanup.id])
    let tasksAfter = (await t.store.read()).tasks
    assert.deepEqual(tasksAfter.map((x) => x.id), before.map((x) => x.id), 'back in its place')
    assert.deepEqual(tasksAfter.find((x) => x.id === t.cleanup.id), before.find((x) => x.id === t.cleanup.id), 'back exactly')
    assert.equal(tasksAfter.find((x) => x.id === t.review.id)?.state, 'done', 'the action before it stays')
    // Then Done: back in To Do.
    await t.store.undoTriageItems('run-1', [{ id: t.review.id, done: true }])
    tasksAfter = (await t.store.read()).tasks
    assert.deepEqual(tasksAfter.find((x) => x.id === t.review.id), before.find((x) => x.id === t.review.id))
    // The batch is left for Undo last triage, which puts back only what is still there.
    assert.deepEqual((await t.store.read()).last_triage?.entries.map((e) => e.id), [t.report.id, t.invoice.id])
    const all = await t.store.undoTriage()
    assert.deepEqual(all.restored.map((x) => x.id).sort(), [t.report.id, t.invoice.id].sort())
    assert.deepEqual((await t.store.read()).tasks, before, 'every task as it was')
    // Nothing left of that run: a step of it puts nothing back and says why.
    const gone = await t.store.undoTriageItems('run-1', [{ id: t.report.id, changes: { priority: 'high' } }])
    assert.deepEqual([gone.restored, gone.kept], [[], [{ id: t.report.id, reason: 'its change was undone already' }]])
  } finally {
    await t.stop()
  }
})

test('a task changed since an action is kept as it is when that action is undone', async () => {
  const t = await setup()
  try {
    t.tick()
    await t.store.applyTriage('run-1', [{ id: t.report.id, changes: { priority: 'high' } }], '2026-12-01')
    t.tick()
    await t.store.update(t.report.id, { title: 'Write the yearly report' })
    const out = await t.store.undoTriageItems('run-1', [{ id: t.report.id, changes: { priority: 'high' } }])
    assert.deepEqual([out.restored, out.kept.map((k) => k.id)], [[], [t.report.id]])
    assert.equal((await t.store.get(t.report.id)).title, 'Write the yearly report')
  } finally {
    await t.stop()
  }
})

test('a duplicate group in a triage run: merged as merge does, merged and done, or the copies deleted; refused whole when a task changed; ⌘Z puts the group back whole or not at all', async () => {
  const t = await setup()
  try {
    const before = (await t.store.read()).tasks
    const stamp = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, before.find((x) => x.id === id)?.updated_at ?? '']))
    const group = (mode: MergeMode, keep: string, other: string): TriageItem => ({ id: mergeKey(keep), merge: { keep, others: [other], mode, due: 'earliest', priority: 'highest', based_on: stamp(keep, other) } })
    // Merge: as `orca-tasks merge` does, the other cancelled and pointing to the kept task.
    t.tick()
    const merged = await t.store.applyTriage('run-1', [group('merge', t.report.id, t.invoice.id)], '2026-12-01')
    assert.deepEqual(merged.merges.map((m) => [m.id, m.row, m.keeper.id]), [[mergeKey(t.report.id), 'accepted', t.report.id]])
    let tasks = (await t.store.read()).tasks
    assert.equal(tasks.find((x) => x.id === t.invoice.id)?.merged_into, t.report.id)
    assert.match(tasks.find((x) => x.id === t.report.id)?.notes ?? '', /## Merged from Pay the hosting invoice/)
    // A group with a task changed since is refused whole.
    t.tick()
    await t.store.update(t.cleanup.id, { title: 'Tidy the old bucket' })
    const refused = await t.store.applyTriage('run-1', [group('done', t.review.id, t.cleanup.id)], '2026-12-01')
    assert.deepEqual([refused.merges, refused.skipped.map((k) => k.id)], [[], [mergeKey(t.review.id)]])
    assert.match(refused.skipped[0].reason, /changed after the suggestion was made/)
    // ⌘Z on the merge: both tasks back exactly.
    const undone = await t.store.undoTriageItems('run-1', [group('merge', t.report.id, t.invoice.id)])
    assert.deepEqual([undone.restored.map((x) => x.id).sort(), undone.kept], [[t.report.id, t.invoice.id].sort(), []])
    tasks = (await t.store.read()).tasks
    for (const id of [t.report.id, t.invoice.id]) assert.deepEqual(tasks.find((x) => x.id === id), before.find((x) => x.id === id))
    // Merge and done: the kept task closed, undone together.
    t.tick()
    const done = await t.store.applyTriage('run-2', [group('done', t.report.id, t.invoice.id)], '2026-12-01')
    assert.deepEqual(done.merges.map((m) => [m.row, m.keeper.state]), [['done', 'done']])
    // A kept task changed after the merge: ⌘Z leaves the whole group as it is and says why.
    t.tick()
    await t.store.update(t.report.id, { title: 'Write the yearly report' })
    const stuck = await t.store.undoTriageItems('run-2', [group('done', t.report.id, t.invoice.id)])
    assert.deepEqual([stuck.restored, stuck.kept.map((k) => k.id)], [[], [mergeKey(t.report.id)]])
    assert.equal((await t.store.get(t.invoice.id)).merged_into, t.report.id, 'the other stays merged too')
    // Delete the copies: the other deleted as rm does, back at its place on undo.
    const fresh = (await t.store.read()).tasks
    const del: TriageItem = { id: mergeKey(t.review.id), merge: { keep: t.review.id, others: [t.busy.id], mode: 'delete', due: 'earliest', priority: 'highest', based_on: Object.fromEntries([t.review.id, t.busy.id].map((id) => [id, fresh.find((x) => x.id === id)?.updated_at ?? ''])) } }
    const deleted = await t.store.applyTriage('run-3', [del], '2026-12-01')
    assert.deepEqual(deleted.merges.map((m) => m.row), ['deleted'])
    assert.equal((await t.store.read()).tasks.some((x) => x.id === t.busy.id), false)
    await t.store.undoTriageItems('run-3', [del])
    assert.deepEqual((await t.store.read()).tasks.map((x) => x.id), fresh.map((x) => x.id), 'back at its place')
  } finally {
    await t.stop()
  }
})

test('suggestTriage with a home: the duplicates and the changes in one run; a group skipped in the run before is not suggested again; one part failing leaves the other with a warning', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const changes = JSON.stringify({ suggestions: [{ id: t.report.id, priority: 'high', reason: 'Big', confidence: 0.9 }] })
    const dupes = JSON.stringify({ groups: [{ ids: [t.report.id, t.invoice.id], keep: t.report.id, reason: 'Same', confidence: 0.8 }] })
    const base = { runDate: '2026-12-01', projects: PROJECTS, command: t.agent, home: t.home }
    const run = await suggestTriage(tasks, statuses, { ...base, env: t.env(changes, { STUB_DUPES: dupes }) })
    assert.deepEqual(run.suggestions.map((s) => s.id), [t.report.id])
    assert.deepEqual(run.merges?.map((m) => [m.key, m.ids, m.based_on[t.invoice.id]]), [[mergeKey(t.report.id), [t.report.id, t.invoice.id], t.invoice.updated_at]])
    assert.match(await readFile(`${t.seen}.dupes`, 'utf8'), /^You find duplicate tasks/)
    // Skipped in the review: remembered, so the next run leaves it out.
    await saveTriage(t.home, { ...run, review: { ...emptyReview(false), rows: { [mergeKey(t.report.id)]: 'skipped' } } })
    const again = await suggestTriage(tasks, statuses, { ...base, env: t.env(changes, { STUB_DUPES: dupes }) })
    assert.deepEqual(again.merges, [])
    // --no-duplicates: the duplicates prompt is not sent.
    await rm(`${t.seen}.dupes`, { recursive: true, force: true })
    const without = await suggestTriage(tasks, statuses, { ...base, home: undefined, env: t.env(changes, { STUB_DUPES: dupes }) })
    assert.deepEqual(without.merges, [])
    await assert.rejects(readFile(`${t.seen}.dupes`, 'utf8'))
    // The duplicates answer is not JSON: the changes stay, with a warning.
    const half = await suggestTriage(tasks, statuses, { ...base, env: t.env(changes, { STUB_DUPES: 'not json' }) })
    assert.deepEqual([half.suggestions.length, half.merges, half.warnings.some((w) => /^No duplicates: /.test(w))], [1, [], true])
  } finally {
    await t.stop()
  }
})

test('a task changed by the review itself still fits its other rows: a change accepted, then its duplicate group merged; Undo last triage sets the group\'s row waiting again; an unknown status fails before Claude Code is asked', async () => {
  const t = await setup()
  try {
    const tasks = (await t.store.read()).tasks
    const stamp = (id: string) => tasks.find((x) => x.id === id)?.updated_at ?? ''
    const s = { id: t.report.id, title: t.report.title, before: { priority: 'none', start: null, due: null, state: 'todo', state_name: 'To Do', waiting_on: null, project: null }, changes: { priority: 'high' }, due_from: null, close: null, delete_reason: null, duplicates: [], reason: '', confidence: 1, based_on: stamp(t.report.id) } as TriageSuggestion
    const m = { key: mergeKey(t.report.id), ids: [t.report.id, t.invoice.id], keep: t.report.id, reason: '', confidence: 1, based_on: { [t.report.id]: stamp(t.report.id), [t.invoice.id]: stamp(t.invoice.id) } }
    let review = emptyReview(true)
    t.tick()
    const change = await t.store.applyTriage('run-1', [changeItem(s, { changes: s.changes }, review)], '2026-12-01')
    review = patchReview(review, markApplied(review, change))
    const stamps = stampsOf((await t.store.read()).tasks)
    assert.equal(mergeApplies(m, stamps), false, 'against the run\'s stamps the group looks changed')
    assert.equal(mergeApplies(m, stamps, review), true, 'against the review\'s own change it still fits')
    t.tick()
    const merged = await t.store.applyTriage('run-1', [mergeItem(m, review, 'merge')], '2026-12-01')
    assert.deepEqual([merged.merges.map((x) => x.row), merged.skipped], [['accepted'], []])
    review = patchReview(review, markApplied(review, merged))
    assert.equal(review.rows[m.key], 'accepted')
    // Undo last triage: both tasks back, and the group's row waits again.
    const undone = await t.store.undoTriage()
    review = patchReview(review, markRestored(review, undone.restored.map((x) => x.id), [m]))
    assert.deepEqual([review.rows[m.key], review.rows[s.id], review.bases], ['pending', 'pending', {}])
    assert.equal(mergeApplies(m, stampsOf((await t.store.read()).tasks), review), true)
    // A status that does not exist: said at once, before any agent runs (a slow one would hold it).
    const started = Date.now()
    await assert.rejects(suggestTriage(tasks, statuses, { runDate: '2026-12-01', projects: [], state: 'Nope', home: t.home, command: t.agent, env: { ...process.env, STUB_MODE: 'slow' } }), /Nope/)
    assert.ok(Date.now() - started < 2000)
  } finally {
    await t.stop()
  }
})

test('a task changed twice in one run (merged, then its own change accepted): ⌘Z takes back the change alone, then the merge; Undo last triage takes back both', async () => {
  const t = await setup()
  try {
    const before = (await t.store.read()).tasks
    const stamp = (id: string) => before.find((x) => x.id === id)?.updated_at ?? ''
    const m = { key: mergeKey(t.report.id), ids: [t.report.id, t.invoice.id], keep: t.report.id, reason: '', confidence: 1, based_on: { [t.report.id]: stamp(t.report.id), [t.invoice.id]: stamp(t.invoice.id) } }
    const s = { id: t.report.id, title: t.report.title, before: { priority: 'none', start: null, due: null, state: 'todo', state_name: 'To Do', waiting_on: null, project: null }, changes: { start: '2026-12-03' }, due_from: null, close: null, delete_reason: null, duplicates: [], reason: '', confidence: 1, based_on: stamp(t.report.id) } as TriageSuggestion
    let review = emptyReview(true)
    t.tick()
    const merge = mergeItem(m, review, 'merge')
    review = patchReview(review, markApplied(review, await t.store.applyTriage('run-1', [merge], '2026-12-01')))
    const merged = await t.store.get(t.report.id)
    t.tick()
    const change = changeItem(s, { changes: s.changes }, review)
    const accepted = await t.store.applyTriage('run-1', [change], '2026-12-01')
    assert.deepEqual([accepted.applied.length, accepted.skipped], [1, []])
    // ⌘Z on the change: the kept task as the merge left it, the other still merged into it.
    await t.store.undoTriageItems('run-1', [change])
    assert.deepEqual(await t.store.get(t.report.id), merged)
    assert.equal((await t.store.get(t.invoice.id)).merged_into, t.report.id)
    // ⌘Z on the merge: both as they were.
    await t.store.undoTriageItems('run-1', [merge])
    assert.deepEqual((await t.store.read()).tasks, before)
    // Again, with Undo last triage for the whole run.
    review = emptyReview(true)
    t.tick()
    review = patchReview(review, markApplied(review, await t.store.applyTriage('run-2', [mergeItem(m, review, 'merge')], '2026-12-01')))
    t.tick()
    await t.store.applyTriage('run-2', [changeItem(s, { changes: s.changes }, review)], '2026-12-01')
    await t.store.undoTriage()
    assert.deepEqual((await t.store.read()).tasks, before)
  } finally {
    await t.stop()
  }
})
