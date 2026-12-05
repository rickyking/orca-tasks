// The CLI as agents use it. Plain node:test, so CI runs it with Node alone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './cli.ts'
import type { OrcaRun } from './core/bots.ts'
import type { RunGit } from './core/branches.ts'
import { stubAgent } from './core/test/stub-agent.ts'

interface Ran {
  code: number
  stdout: string
  stderr: string
  json: any
}

const ORCA = ['online-store', 'data-pipeline', 'HomeLab'].map((name) => ({ name, id: `id-${name}`, kind: 'git' as const, path: `/p/${name}`, hostId: 'local', hidden: false }))

/** A stand-in for Orca's CLI: answers `bot list`, `orchestration send`, `bot chats` and
 *  `agent read` the way Orca does, and records every call. */
function fakeOrca() {
  const calls: string[][] = []
  /** The states of the agents `orca agent list` names in a checkout. */
  const agentStates: string[] = []
  const bots = [
    { id: 'b-orca', name: 'Orca', agent: 'claude', paused: false, linked: ['GitHub'], specialty: 'I take pull requests to merge-ready for my owner.', chats: { count: 2, home: true } },
    { id: 'b-web', name: 'web-bot', agent: 'claude', paused: false, linked: [], specialty: 'I keep the online-store checkout in order.', chats: { count: 1, home: true } }
  ]
  const ok = (result: unknown): OrcaRun => ({ code: 0, stdout: JSON.stringify({ id: 'r', ok: true, result }), stderr: '' })
  const runOrca = async (args: readonly string[]): Promise<OrcaRun> => {
    calls.push([...args])
    const command = args.slice(0, 2).join(' ')
    if (command === 'bot list') return ok({ bots, unreachable: [{ name: 'OC Osaka' }] })
    if (command === 'orchestration send') return ok({ message: { id: 'msg_42', type: 'handoff', to: 'bot:Orca' } })
    if (command === 'bot chats') {
      const subject = calls.find((c) => c[1] === 'send')?.[calls.find((c) => c[1] === 'send')!.indexOf('--subject') + 1] ?? ''
      return ok({ bot: args[3], chats: [{ id: 'home-chat', title: 'Home', home: true, lastActivityAt: 1 }, { id: '3540ecf3-47c3-4876-b825-81bf5d6b3595', title: `your owner's agent: ${subject}`, home: false, lastActivityAt: Date.now() }] })
    }
    if (command === 'worktree show') return ok({ worktree: { id: `repo::${args[3].slice('path:'.length)}`, displayName: 'online-store - main', path: args[3].slice('path:'.length) } })
    if (command === 'agent list') return ok({ agents: [...agentStates.map((state) => ({ state, worktreeId: `repo::${args[3].slice('path:'.length)}` })), { state: 'working', worktreeId: 'repo::/elsewhere' }] })
    if (command === 'agent launch') return ok({ outcome: { kind: 'terminal', handle: 'term_in_place' } })
    if (command === 'agent read') return ok({ orcaSessionId: args[2].slice('orca_session_id:'.length), kind: 'chat', state: 'done', entries: [{ kind: 'message', role: 'user', text: 'task' }, { kind: 'message', role: 'assistant', text: 'Drafted it; see the PR.' }, { kind: 'message', role: 'assistant', text: 'NO_REPLY' }] })
    return { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'unknown', message: `no fake for ${args.join(' ')}` } }), stderr: '' }
  }
  return { calls, runOrca, agentStates }
}

async function setup(now = new Date(2026, 10, 23, 15)) {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-cli-'))
  const orca = fakeOrca()
  let clock = now
  /** More environment for the commands (the stand-in agent's settings). */
  const env: Record<string, string> = {}
  /** The projects' checkouts as `git` answers for them: their branches and changed files. */
  const git = { heads: ['main', 'dev'], dirty: [] as string[] }
  const runGit: RunGit = async (_cwd, args) => {
    if (args[0] === 'for-each-ref') return { code: 0, stdout: git.heads.map((b) => `refs/heads/${b}`).join('\n'), stderr: '' }
    if (args[0] === 'status') return { code: 0, stdout: git.dirty.map((f) => ` M ${f}`).join('\n'), stderr: '' }
    return { code: 1, stdout: '', stderr: '' }
  }
  async function cli(...args: string[]): Promise<Ran> {
    let stdout = ''
    let stderr = ''
    const code = await run(args, {
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
      env: { ORCA_TASKS_HOME: home, ...env },
      now: () => clock,
      stdin: async () => '- [ ] From stdin !low\n',
      readFile: (path) => readFile(path, 'utf8'),
      orcaProjects: async () => ({ projects: ORCA, from: 'host-api', updated_at: '2026-11-23T00:00:00.000Z' }),
      runOrca: orca.runOrca,
      runGit
    })
    let json: any
    try {
      json = JSON.parse(stdout)
    } catch {
      json = undefined
    }
    return { code, stdout, stderr, json }
  }
  return {
    home,
    cli,
    orcaCalls: orca.calls,
    agentStates: orca.agentStates,
    env,
    git,
    setNow: (date: Date) => (clock = date),
    done: () => rm(home, { recursive: true, force: true })
  }
}

test('add, list, complete: the loop an agent runs', async () => {
  const t = await setup()
  const added = await t.cli('add', 'Reply', 'to', 'Alice', '--due', 'tomorrow', '--priority', 'high', '--project', 'ops', '--tag', 'chat', '--source', 'chat:msg_1', '--notes', 'about the budget', '--json')
  assert.equal(added.code, 0, added.stderr)
  assert.equal(added.json.created, true)
  const task = added.json.task
  assert.deepEqual(
    { title: task.title, due: task.due, priority: task.priority, project: task.project, tags: task.tags, source: task.source, notes: task.notes, done_at: task.done_at },
    { title: 'Reply to Alice', due: '2026-11-24', priority: 'high', project: 'ops', tags: ['chat'], source: 'chat:msg_1', notes: 'about the budget', done_at: null }
  )
  // Every documented field is there (0.3.0 added due_time and handoffs, 0.4.0 state, state_name
  // and closed_at, 0.7.0 start and start_time; the 0.2.0 ones are unchanged).
  assert.deepEqual(Object.keys(task).sort(), ['closed_at', 'created_at', 'done_at', 'due', 'due_time', 'handoffs', 'held_at', 'id', 'notes', 'priority', 'project', 'source', 'start', 'start_time', 'state', 'state_name', 'status', 'tags', 'title', 'updated_at', 'waiting_on'])
  assert.deepEqual([task.start, task.start_time], [null, null])
  assert.deepEqual({ status: task.status, state: task.state, state_name: task.state_name, closed_at: task.closed_at }, { status: 'open', state: 'todo', state_name: 'To Do', closed_at: null })

  const listed = await t.cli('list', '--json')
  assert.equal(listed.json.today, '2026-11-23')
  assert.deepEqual(listed.json.tasks.map((x: { id: string }) => x.id), [task.id])

  t.setNow(new Date(2026, 10, 23, 17))
  const done = await t.cli('done', task.id, '--json')
  assert.equal(done.code, 0)
  assert.equal(done.json.tasks[0].done_at, new Date(2026, 10, 23, 17).toISOString())
  assert.equal(done.json.tasks[0].status, 'done')
  assert.deepEqual((await t.cli('list', '--json')).json.tasks, [], 'done tasks leave the default list')
  const since = await t.cli('list', '--done-since', 'today', '--json')
  assert.deepEqual(since.json.tasks.map((x: { id: string }) => x.id), [task.id])
  assert.deepEqual((await t.cli('list', '--done-since', '-1h', '--json')).json.tasks.length, 1)
  assert.deepEqual((await t.cli('list', '--done-since', '2026-11-24', '--json')).json.tasks.length, 0)

  const reopened = await t.cli('undone', task.id.slice(0, 5), '--json')
  assert.equal(reopened.json.tasks[0].done_at, null, 'a unique id prefix works')
  await t.done()
})

test('list filters: due ranges, overdue, views, project, tag, source, search, limit', async () => {
  const t = await setup()
  await t.cli('add', 'Overdue thing', '--due', '2026-11-20')
  await t.cli('add', 'Today thing', '--due', 'today', '--project', 'Ops', '--tag', 'a', '--tag', 'b')
  await t.cli('add', 'Next week', '--due', '+7d', '--source', 'issue:42')
  await t.cli('add', 'Someday', '--notes', 'needle here')
  const titles = async (...args: string[]) => (await t.cli('list', ...args, '--json')).json.tasks.map((x: { title: string }) => x.title)
  assert.deepEqual(await titles('--due-to', 'today'), ['Overdue thing', 'Today thing'])
  assert.deepEqual(await titles('--overdue'), ['Overdue thing'])
  assert.deepEqual(await titles('--due', 'today'), ['Today thing'])
  assert.deepEqual(await titles('--due-from', 'tomorrow', '--due-to', '+14d'), ['Next week'])
  assert.deepEqual(await titles('--no-due'), ['Someday'])
  assert.deepEqual(await titles('--has-due', '--limit', '1'), ['Overdue thing'])
  assert.deepEqual(await titles('--view', 'today'), ['Overdue thing', 'Today thing'])
  assert.deepEqual(await titles('--view', 'upcoming'), ['Next week'])
  assert.deepEqual(await titles('--view', 'inbox'), ['Someday'])
  assert.deepEqual(await titles('--project', 'ops'), ['Today thing'])
  assert.deepEqual(await titles('--tag', 'a', '--tag', 'b'), ['Today thing'])
  assert.deepEqual(await titles('--source', 'issue:42'), ['Next week'])
  assert.deepEqual(await titles('--search', 'NEEDLE'), ['Someday'])
  const lines = await t.cli('list', '--format', 'line', '--project', 'ops')
  assert.equal(lines.stdout, '- [ ] Today thing @Ops #a #b due:2026-11-23\n')
  await t.done()
})

test('edit changes only what it names; tags can be added and removed', async () => {
  const t = await setup()
  const { task } = (await t.cli('add', 'Draft', '--tag', 'x', '--tag', 'y', '--project', 'p', '--json')).json
  const edited = await t.cli('edit', task.id, '--title', 'Final', '--due', 'fri', '--add-tag', 'z', '--remove-tag', '#x', '--json')
  assert.equal(edited.code, 0, edited.stdout)
  assert.equal(edited.json.task.title, 'Final')
  assert.equal(edited.json.task.due, '2026-11-27')
  assert.deepEqual(edited.json.task.tags, ['y', 'z'])
  assert.equal(edited.json.task.project, 'p')
  const cleared = await t.cli('edit', task.id, '--due', 'none', '--project', 'none', '--json')
  assert.equal(cleared.json.task.due, null)
  assert.equal(cleared.json.task.project, null)
  assert.equal((await t.cli('edit', task.id)).code, 2, 'nothing to change is a usage error')
  await t.done()
})

test('add --dedupe on --source returns the task that is already there', async () => {
  const t = await setup()
  const url = 'https://tracker.example.com/tasks/abc'
  const first = await t.cli('add', 'Tracker task', '--source', url, '--dedupe', '--json')
  const second = await t.cli('add', 'Tracker task', '--source', url, '--dedupe', '--json')
  assert.equal(second.json.created, false)
  assert.equal(second.json.task.id, first.json.task.id)
  const third = await t.cli('add', 'Tracker task', '--source', url, '--json')
  assert.equal(third.json.created, true, 'without --dedupe a second task is added')
  await t.done()
})

test('add --parse reads Simple Todo markers; import reads files, stdin and the inbox', async () => {
  const t = await setup()
  const parsed = await t.cli('add', 'Ship v1 !urgent @orca #release due:today', '--parse', '--json')
  assert.deepEqual(
    [parsed.json.task.title, parsed.json.task.priority, parsed.json.task.project, parsed.json.task.tags, parsed.json.task.due],
    ['Ship v1', 'urgent', 'orca', ['release'], '2026-11-23']
  )
  const plain = await t.cli('add', 'Fix #12 for @ana', '--json')
  assert.equal(plain.json.task.title, 'Fix #12 for @ana', 'without --parse the title is kept as typed')

  const file = join(t.home, 'old-inbox.md')
  await writeFile(file, '- [ ] One !high\n- [x] Two #done\n', 'utf8')
  const imported = await t.cli('import', file, '--source', 'simple-todo', '--json')
  assert.deepEqual(imported.json.tasks.map((x: { title: string; source: string }) => [x.title, x.source]), [['One', 'simple-todo'], ['Two', 'simple-todo']])
  assert.ok(imported.json.tasks[1].done_at)
  const fromStdin = await t.cli('import', '-', '--json')
  assert.equal(fromStdin.json.tasks[0].title, 'From stdin')

  await writeFile(join(t.home, 'inbox.md'), '- [ ] Appended by an agent due:tomorrow\n', 'utf8')
  const listed = await t.cli('list', '--search', 'appended', '--json')
  assert.equal(listed.json.tasks[0].due, '2026-11-24', 'every command takes the inbox in first')
  await t.done()
})

test('errors: exit codes and JSON errors', async () => {
  const t = await setup()
  const missing = await t.cli('done', 't-nothing', '--json')
  assert.equal(missing.code, 3)
  assert.equal(missing.json.error.code, 'not_found')
  const usage = await t.cli('list', '--bogus')
  assert.equal(usage.code, 2)
  assert.match(usage.stderr, /unknown option --bogus/)
  assert.equal((await t.cli('add', 'x', '--due', 'someday')).code, 2)
  assert.equal((await t.cli('add', 'x', '--priority', 'huge')).code, 2)
  assert.equal((await t.cli('frobnicate')).code, 2)
  assert.equal((await t.cli('add')).code, 2)
  const help = await t.cli('help')
  assert.equal(help.code, 0)
  assert.match(help.stdout, /--done-since <time>/)
  const where = await t.cli('path', '--json')
  assert.equal(where.json.data, join(t.home, 'tasks.json'))
  await t.done()
})

test('bin/orca-tasks runs the CLI as a program', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-bin-'))
  const bin = fileURLToPath(new URL('../bin/orca-tasks', import.meta.url).href)
  const env = { ...process.env, ORCA_TASKS_HOME: home }
  const added = spawnSync(bin, ['add', 'From the shell', '--json'], { encoding: 'utf8', env })
  assert.equal(added.status, 0, added.stderr)
  assert.equal(JSON.parse(added.stdout).task.title, 'From the shell')
  const piped = spawnSync(bin, ['import', '-', '--json'], { encoding: 'utf8', env, input: '- [ ] Piped in #x\n' })
  assert.equal(piped.status, 0, piped.stderr)
  const listed = spawnSync(bin, ['list'], { encoding: 'utf8', env })
  assert.match(listed.stdout, /From the shell/)
  assert.match(listed.stdout, /Piped in/)
  assert.equal(listed.stderr, '', 'no warnings on stderr')
  await rm(home, { recursive: true, force: true })
})

test('hold, unhold, list --status, and done on a held task', async () => {
  const t = await setup()
  const { task } = (await t.cli('add', 'Finalize pack', '--due', 'yesterday', '--json')).json
  assert.equal((await t.cli('hold', task.id)).code, 2, 'hold needs --on')
  t.setNow(new Date(2026, 10, 23, 16))
  const held = await t.cli('hold', task.id, '--on', "Bob's review", '--json')
  assert.equal(held.code, 0, held.stdout)
  assert.deepEqual(
    [held.json.tasks[0].status, held.json.tasks[0].waiting_on, held.json.tasks[0].held_at],
    ['hold', "Bob's review", new Date(2026, 10, 23, 16).toISOString()]
  )
  const ids = async (...args: string[]) => (await t.cli('list', ...args, '--json')).json.tasks.map((x: { id: string }) => x.id)
  await t.cli('add', 'Other', '--json')
  assert.equal((await ids()).length, 1, 'held tasks leave the default (open) list')
  assert.deepEqual(await ids('--status', 'hold'), [task.id])
  assert.deepEqual(await ids('--hold'), [task.id])
  assert.equal((await ids('--status', 'open,hold')).length, 2)
  assert.deepEqual(await ids('--overdue'), [], 'a held task is never overdue')
  assert.equal((await ids('--view', 'today')).length, 1)
  assert.match((await t.cli('list', '--hold')).stdout, /\[~\] .*on hold: waiting on Bob's review/)
  const back = await t.cli('unhold', task.id, '--json')
  assert.deepEqual([back.json.tasks[0].status, back.json.tasks[0].waiting_on, back.json.tasks[0].held_at], ['open', null, null])
  await t.cli('hold', task.id, '--on', "Pablo's data")
  const done = await t.cli('done', task.id, '--json')
  assert.deepEqual([done.json.tasks[0].status, done.json.tasks[0].waiting_on], ['done', null])
  assert.equal((await t.cli('hold', task.id, '--on', 'x')).code, 2, 'a done task cannot go on hold')
  assert.equal((await t.cli('list', '--status', 'later')).code, 2)
  await t.done()
})

test('Orca projects: exact names, list --group project, projects', async () => {
  const t = await setup()
  const a = await t.cli('add', 'Pack', '--project', 'Online Store', '--json')
  assert.equal(a.json.task.project, 'online-store')
  await t.cli('add', 'Load layers', '--project', 'data-pipeline')
  await t.cli('add', 'More layers', '--project', 'data-pipeline')
  await t.cli('add', 'Groceries', '--project', 'Personal')
  await t.cli('add', 'Loose end')
  assert.equal((await t.cli('list', '--project', 'online store', '--json')).json.tasks.length, 1)
  const grouped = await t.cli('list', '--group', 'project', '--json')
  assert.deepEqual(
    grouped.json.groups.map((g: { project: string | null; orca: boolean; open: number; tasks: unknown[] }) => [g.project, g.orca, g.open, g.tasks.length]),
    [
      ['data-pipeline', true, 2, 2],
      ['online-store', true, 1, 1],
      ['Personal', false, 1, 1],
      [null, false, 1, 1]
    ]
  )
  assert.equal(grouped.json.today, '2026-11-23')
  assert.match((await t.cli('list', '--group', 'project')).stdout, /^data-pipeline \(Orca\): 2 open, 2 total/)
  assert.equal((await t.cli('list', '--group', 'tag')).code, 2)
  const projects = await t.cli('projects', '--json')
  assert.equal(projects.json.from, 'host-api')
  assert.deepEqual(
    projects.json.projects.map((p: { name: string; orca: boolean; open: number }) => [p.name, p.orca, p.open]),
    [
      ['data-pipeline', true, 2],
      ['online-store', true, 1],
      ['HomeLab', true, 0],
      ['Personal', false, 1]
    ]
  )
  await t.done()
})

test('due times: --due day@time, --time, overdue later today, line format', async () => {
  const t = await setup(new Date(2026, 10, 23, 15))
  const a = await t.cli('add', 'Call Alice', '--due', 'today@14:00', '--json')
  assert.deepEqual([a.json.task.due, a.json.task.due_time], ['2026-11-23', '14:00'])
  const b = await t.cli('add', 'Standup', '--due', 'tomorrow', '--time', '9:30am', '--json')
  assert.deepEqual([b.json.task.due, b.json.task.due_time], ['2026-11-24', '09:30'])
  const c = await t.cli('add', 'Review', '--due', '2026-11-23T18:00', '--json')
  assert.equal(c.json.task.due_time, '18:00')
  await t.cli('add', 'All day today', '--due', 'today')
  assert.equal((await t.cli('add', 'x', '--time', '10:00')).code, 2, 'a time needs a day')
  assert.equal((await t.cli('add', 'x', '--due', 'fri@25:00')).code, 2)
  const titles = async (...args: string[]) => (await t.cli('list', ...args, '--json')).json.tasks.map((x: { title: string }) => x.title)
  assert.deepEqual(await titles('--overdue'), ['Call Alice'], '14:00 has passed at 15:00; an all-day task is not overdue yet')
  assert.deepEqual(await titles('--due', 'today'), ['Call Alice', 'Review', 'All day today'], 'timed tasks first, by time')
  const edited = await t.cli('edit', a.json.task.id, '--time', 'none', '--json')
  assert.equal(edited.json.task.due_time, null)
  const moved = await t.cli('edit', b.json.task.id, '--due', 'fri', '--json')
  assert.deepEqual([moved.json.task.due, moved.json.task.due_time], ['2026-11-27', null], 'a new day without a time clears the time')
  const parsed = await t.cli('add', 'Ship !h #release due:fri@16:00', '--parse', '--json')
  assert.deepEqual([parsed.json.task.title, parsed.json.task.priority, parsed.json.task.due, parsed.json.task.due_time], ['Ship', 'high', '2026-11-27', '16:00'])
  assert.match((await t.cli('list', '--search', 'ship', '--format', 'line')).stdout, /due:2026-11-27@16:00/)
  assert.match((await t.cli('list', '--search', 'ship')).stdout, /due 2026-11-27 16:00/)
  await t.done()
})

test('output for tasks without 0.3.0 fields is what 0.2.0 printed', async () => {
  const t = await setup()
  const { task } = (await t.cli('add', 'Reply to Alice', '--due', 'tomorrow', '--priority', 'high', '--project', 'ops', '--tag', 'chat', '--json')).json
  assert.equal((await t.cli('list')).stdout, `[ ] ${task.id}  Reply to Alice  (due 2026-11-24, !high, @ops, #chat)\n`)
  assert.equal((await t.cli('list', '--format', 'line')).stdout, '- [ ] Reply to Alice !high @ops #chat due:2026-11-24\n')
  assert.equal((await t.cli('get', task.id)).stdout.split('\n')[0], `[ ] ${task.id}  Reply to Alice  (due 2026-11-24, !high, @ops, #chat)`)
  await t.done()
})

test('send: picks the project bot or Orca, records the handoff, reads the chat, takes it back', async () => {
  const t = await setup()
  const web = (await t.cli('add', 'Check the invoices', '--project', 'online-store', '--notes', '- [x] one\n- [ ] two', '--json')).json.task
  const plain = (await t.cli('add', 'Draft the plan', '--due', 'fri@10:00', '--json')).json.task

  const bots = await t.cli('bots', web.id, '--json')
  assert.equal(bots.code, 0, bots.stdout)
  assert.equal(bots.json.default, 'web-bot', "the project's bot comes first")
  assert.deepEqual(bots.json.bots.map((b: { name: string; role: string | null }) => [b.name, b.role]), [['Orca', 'main'], ['web-bot', 'project']])
  assert.deepEqual(bots.json.unreachable, ['OC Osaka'])
  assert.equal((await t.cli('bots', plain.id, '--json')).json.default, 'Orca', 'without a project bot, Orca')

  const before = t.orcaCalls.length
  const dry = await t.cli('send', plain.id, '--dry-run', '--json')
  assert.equal(dry.json.bot, 'Orca')
  assert.match(dry.json.body, /Task: Draft the plan\nDue: 2026-11-27 10:00/)
  assert.ok(!t.orcaCalls.slice(before).some((c) => c[1] === 'send'), 'a dry run sends nothing')

  const sent = await t.cli('send', plain.id, '--note', 'Use last quarter as the template', '--json')
  assert.equal(sent.code, 0, sent.stdout)
  const call = t.orcaCalls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
  assert.deepEqual(call.slice(0, 8), ['orchestration', 'send', '--to', 'bot:Orca', '--type', 'handoff', '--subject', 'Draft the plan'])
  assert.ok(!call.includes('--chat'), "the bot's Home Chat by default (Orca's own default: no --chat)")
  assert.match(call[call.indexOf('--body') + 1], /^Your owner sent you this task[\s\S]*Use last quarter as the template[\s\S]*Task id: t-/)
  assert.deepEqual(
    { bot: sent.json.handoff.bot, chat: sent.json.handoff.chat, chat_id: sent.json.handoff.chat_id, message_id: sent.json.handoff.message_id, by: sent.json.handoff.by },
    { bot: 'Orca', chat: 'home', chat_id: 'home-chat', message_id: 'msg_42', by: 'cli' }
  )
  assert.equal(sent.json.task.handoffs.length, 1)

  assert.deepEqual((await t.cli('list', '--with-bot', '--json')).json.tasks.map((x: { id: string }) => x.id), [plain.id])
  assert.deepEqual((await t.cli('list', '--no-bot', '--json')).json.tasks.map((x: { id: string }) => x.id), [web.id])
  assert.match((await t.cli('list', '--with-bot')).stdout, /with bot Orca since/)

  const status = await t.cli('bot-status', plain.id, '--json')
  assert.deepEqual(status.json.status, { state: 'done', reply: 'Drafted it; see the PR.' })
  assert.match((await t.cli('get', web.id)).stdout, /checklist 1\/2/)

  const home = await t.cli('send', web.id, '--to', 'web-bot', '--chat', 'home', '--by', 'board', '--json')
  assert.equal(home.json.handoff.chat_id, 'home-chat', 'a Home Chat send finds the Home Chat')
  assert.equal(home.json.handoff.by, 'board', 'the panel and the board run send with --by')
  assert.equal((await t.cli('send', web.id, '--by', 'robot')).code, 2)
  assert.equal((await t.cli('send', web.id, '--to', 'nobody')).code, 2)
  assert.equal((await t.cli('send', web.id, '--chat', 'elsewhere')).code, 2)

  const back = await t.cli('take-back', plain.id, '--json')
  assert.ok(back.json.task.handoffs[0].returned_at)
  assert.deepEqual((await t.cli('list', '--with-bot', '--json')).json.tasks.map((x: { id: string }) => x.id), [web.id])
  await t.cli('done', web.id)
  assert.equal((await t.cli('send', web.id)).code, 2, 'a done task is not sent')
  await t.done()
})

test('send options: question or status, an earlier chat, no notes, and a status after sending', async () => {
  const t = await setup()
  const task = (await t.cli('add', 'Check the invoices', '--project', 'online-store', '--notes', 'private notes', '--json')).json.task
  const sendCalls = () => t.orcaCalls.filter((c) => c[0] === 'orchestration' && c[1] === 'send')
  const arg = (call: string[], name: string) => (call.includes(name) ? call[call.indexOf(name) + 1] : undefined)

  assert.equal((await t.cli('send', task.id, '--chat', 'last')).code, 2, 'no earlier chat yet')
  assert.equal((await t.cli('send', task.id, '--type', 'status', '--chat', 'new')).code, 2, 'a status message cannot start a chat')
  assert.equal((await t.cli('send', task.id, '--type', 'nudge')).code, 2)
  assert.equal((await t.cli('send', task.id, '--state', 'Nope')).code, 2)

  const dry = await t.cli('send', task.id, '--type', 'question', '--no-notes', '--note', 'Check progress', '--state', 'Pending', '--dry-run', '--json')
  assert.deepEqual([dry.json.type, dry.json.chat, dry.json.notes, dry.json.state, dry.json.subject], ['question', 'home', false, 'pending', 'Question: Check the invoices'])
  assert.doesNotMatch(dry.json.body, /private notes/)
  assert.equal(sendCalls().length, 0)

  // A handoff in a chat of its own, then the task waits on the bot under Pending.
  const sent = await t.cli('send', task.id, '--chat', 'new', '--state', 'pending', '--json')
  assert.equal(sent.code, 0, sent.stdout)
  assert.deepEqual([arg(sendCalls()[0], '--type'), arg(sendCalls()[0], '--chat'), arg(sendCalls()[0], '--to')], ['handoff', 'new', 'bot:web-bot'])
  assert.match(arg(sendCalls()[0], '--body')!, /private notes/)
  assert.deepEqual([sent.json.task.state, sent.json.task.status, sent.json.task.waiting_on], ['pending', 'hold', 'web-bot'])
  assert.deepEqual([sent.json.handoff.type, sent.json.handoff.chat], ['handoff', 'new'])

  // "Check progress" in the same chat, as a question, and the task moves to In Progress.
  const asked = await t.cli('send', task.id, '--type', 'question', '--chat', 'last', '--note', 'Check progress', '--no-notes', '--state', 'In Progress', '--json')
  assert.equal(asked.code, 0, asked.stdout)
  const call = sendCalls()[1]
  assert.deepEqual([arg(call, '--type'), arg(call, '--chat'), arg(call, '--subject')], ['question', '3540ecf3-47c3-4876-b825-81bf5d6b3595', 'Question: Check the invoices'])
  assert.match(arg(call, '--body')!, /Check progress/)
  assert.doesNotMatch(arg(call, '--body')!, /private notes/)
  assert.deepEqual([asked.json.handoff.type, asked.json.handoff.chat, asked.json.handoff.chat_id], ['question', 'existing', '3540ecf3-47c3-4876-b825-81bf5d6b3595'])
  assert.deepEqual([asked.json.task.state, asked.json.task.status, asked.json.task.waiting_on], ['in-progress', 'open', null])

  // A status message goes to the Home Chat by default, with no --chat new.
  const fyi = await t.cli('send', task.id, '--type', 'status', '--json')
  assert.equal(fyi.code, 0, fyi.stdout)
  assert.equal(arg(sendCalls()[2], '--chat'), undefined)
  assert.equal(fyi.json.handoff.chat, 'home')
  assert.match((await t.cli('get', task.id)).stdout, /told web-bot \(Home Chat/)
  await t.done()
})

test('statuses from the CLI: list, add, edit, rm; --state on add, edit and list; 0.3.0 fields unchanged', async () => {
  const t = await setup()
  const listed = await t.cli('statuses', '--json')
  assert.deepEqual(listed.json.statuses.map((s: { name: string; kind: string; tasks: number }) => [s.name, s.kind, s.tasks]), [
    ['To Do', 'open', 0],
    ['In Progress', 'open', 0],
    ['Pending', 'hold', 0],
    ['Done', 'done', 0],
    ['Cancelled', 'cancelled', 0]
  ])
  assert.match((await t.cli('statuses')).stdout, /^ 1\. To Do  \[todo\] open, gray, 0 tasks\n/)

  const a = (await t.cli('add', 'Write the memo', '--state', 'in progress', '--json')).json.task
  assert.deepEqual([a.state, a.state_name, a.status], ['in-progress', 'In Progress', 'open'])
  assert.match((await t.cli('list')).stdout, /Write the memo  \(status In Progress\)/)
  const b = (await t.cli('add', 'Ask Bob', '--json')).json.task
  assert.equal((await t.cli('list')).stdout.split('\n').find((l) => l.includes('Ask Bob')), `[ ] ${b.id}  Ask Bob`, 'To Do prints as before')

  // What scripts using the CLI run: hold / unhold / done answer the same status, waiting_on, held_at, done_at.
  const held = (await t.cli('hold', b.id, '--on', 'Bob: review', '--json')).json.tasks[0]
  assert.deepEqual([held.status, held.waiting_on, held.state], ['hold', 'Bob: review', 'pending'])
  assert.deepEqual((await t.cli('list', '--status', 'open,hold', '--json')).json.tasks.map((x: { status: string }) => x.status).sort(), ['hold', 'open'])
  const unheld = (await t.cli('unhold', b.id, '--json')).json.tasks[0]
  assert.deepEqual([unheld.status, unheld.held_at, unheld.state], ['open', null, 'todo'])

  const edited = (await t.cli('edit', b.id, '--state', 'Cancelled', '--json')).json.task
  assert.deepEqual([edited.status, edited.done_at, edited.state], ['done', null, 'cancelled'])
  assert.ok((await t.cli('list', '--all')).stdout.includes(`[-] ${b.id}  Ask Bob  (cancelled ${new Date(2026, 10, 23, 15).toISOString()})`))
  assert.deepEqual((await t.cli('list', '--done-since', '-1d', '--json')).json.tasks, [], 'a cancelled task was not completed')
  assert.deepEqual((await t.cli('list', '--json')).json.tasks.map((x: { id: string }) => x.id), [a.id])
  assert.deepEqual((await t.cli('list', '--state', 'cancelled,in-progress', '--json')).json.tasks.map((x: { id: string }) => x.id).sort(), [a.id, b.id].sort())
  assert.equal((await t.cli('hold', b.id, '--on', 'x')).code, 2, 'a cancelled task cannot be held')
  assert.equal((await t.cli('edit', a.id, '--on', 'Alice', '--json')).json.task.state, 'pending', 'edit --on puts it on hold')

  const added = await t.cli('statuses', 'add', 'In', 'review', '--kind', 'waiting', '--color', 'purple', '--position', '3', '--json')
  assert.equal(added.code, 0, added.stdout)
  assert.deepEqual(added.json.statuses.map((s: { id: string }) => s.id), ['todo', 'in-progress', 'in-review', 'pending', 'done', 'cancelled'])
  assert.equal((await t.cli('statuses', 'edit', 'in review', '--name', 'Review', '--color', 'teal', '--position', '1', '--json')).json.statuses[0].name, 'Review')
  assert.equal((await t.cli('statuses', 'edit', 'Review', '--color', 'magenta')).code, 2)
  assert.equal((await t.cli('statuses', 'rm', 'Pending', '--move-to', 'Review', '--json')).code, 0)
  assert.equal((await t.cli('get', a.id, '--json')).json.task.state, 'in-review')
  const refused = await t.cli('statuses', 'rm', 'Review', '--json')
  assert.equal(refused.code, 2, 'the last hold status stays')
  assert.match(refused.json.error.message, /no open · on hold/)
  assert.equal((await t.cli('statuses', 'frob', 'x')).code, 2)
  await t.done()
})

test('merge from the CLI: dry run, merge, get points to the keeper, add --dedupe, undo; 0.3.0 fields unchanged', async () => {
  const t = await setup()
  const keep = (await t.cli('add', 'Reply to Alice', '--source', 'chat:msg_1', '--priority', 'medium', '--json')).json.task
  const dup = (await t.cli('add', 'Alice: budget reply', '--source', 'issue:42', '--priority', 'high', '--due', '2026-11-26', '--notes', 'numbers', '--json')).json.task
  const before = await readFile(join(t.home, 'tasks.json'), 'utf8')

  const usage = await t.cli('merge', keep.id)
  assert.equal(usage.code, 2)
  assert.match(usage.stderr, /merge takes the id to keep, then one or more ids/)

  const dry = await t.cli('merge', keep.id, dup.id, '--dry-run', '--json')
  assert.equal(dry.code, 0, dry.stdout)
  assert.deepEqual([dry.json.dryRun, dry.json.keeper.priority, dry.json.keeper.due, dry.json.merged[0].state], [true, 'high', '2026-11-26', 'cancelled'])
  assert.equal(await readFile(join(t.home, 'tasks.json'), 'utf8'), before, 'a dry run changes nothing')

  const merged = await t.cli('merge', keep.id, dup.id, '--priority', 'keep')
  assert.equal(merged.code, 0, merged.stderr)
  assert.match(merged.stdout, new RegExp(`^Merged ${dup.id} into ${keep.id}:`))
  assert.match(merged.stdout, /Undo with: orca-tasks merge --undo/)

  const kept = (await t.cli('get', keep.id, '--json')).json.task
  assert.deepEqual([kept.title, kept.priority, kept.due, kept.sources, kept.merged_from], ['Reply to Alice', 'medium', '2026-11-26', ['chat:msg_1', 'issue:42'], [dup.id]])
  assert.match(kept.notes, /## Merged from Alice: budget reply \(t-/)
  // The fields scripts using the CLI read keep their meaning on both.
  assert.deepEqual([kept.status, kept.source, kept.done_at], ['open', 'chat:msg_1', null])

  const old = await t.cli('get', dup.id, '--json')
  assert.deepEqual([old.json.task.merged_into, old.json.task.status, old.json.merged_into.id], [keep.id, 'done', keep.id], 'get <old id> points to the keeper')
  const oldText = await t.cli('get', dup.id)
  assert.match(oldText.stdout, new RegExp(`merged into ${keep.id}`))
  assert.match(oldText.stdout, new RegExp(`\\nMerged into ${keep.id}: Reply to Alice\\n`))

  const again = await t.cli('add', 'Alice: budget reply', '--source', 'issue:42', '--dedupe', '--json')
  assert.deepEqual([again.json.created, again.json.task.id], [false, keep.id], 'add --dedupe on a merged source answers the keeper')
  const open = await t.cli('list', '--json')
  assert.deepEqual(open.json.tasks.map((x: { id: string }) => x.id), [keep.id], 'the merged task is closed (cancelled), not open')

  assert.equal((await t.cli('merge', keep.id, dup.id)).code, 2, 'a task merged already cannot be merged again')
  const undo = await t.cli('merge', '--undo', '--json')
  assert.equal(undo.code, 0, undo.stdout)
  const restored = (await t.cli('get', dup.id, '--json')).json
  assert.deepEqual([restored.task.state, restored.task.merged_into, restored.merged_into], ['todo', undefined, undefined])
  await t.done()
})

test('send moves the task to In Progress unless told otherwise; --keep-state leaves it; without In Progress it stays', async () => {
  const t = await setup()
  const task = (await t.cli('add', 'Check the invoices', '--project', 'online-store', '--json')).json.task
  assert.equal(task.state, 'todo')

  // Bot sends: In Progress by default, also in a dry run, for a question or a status message too.
  assert.equal((await t.cli('send', task.id, '--dry-run', '--json')).json.state, 'in-progress')
  assert.equal((await t.cli('send', task.id, '--keep-state', '--dry-run', '--json')).json.state, null)
  assert.match((await t.cli('send', task.id, '--dry-run')).stdout, /then move the task to In Progress/)
  const kept = await t.cli('send', task.id, '--keep-state', '--json')
  assert.equal(kept.code, 0, kept.stdout)
  assert.equal(kept.json.task.state, 'todo', '--keep-state: the status is left as it is')
  const sent = await t.cli('send', task.id, '--type', 'question', '--json')
  assert.equal(sent.code, 0, sent.stdout)
  assert.deepEqual([sent.json.task.state, sent.json.task.status], ['in-progress', 'open'])
  assert.match((await t.cli('send', task.id, '--type', 'status')).stdout, /now In Progress/)
  assert.equal((await t.cli('send', task.id, '--state', 'Pending', '--keep-state')).code, 2, '--state and --keep-state do not go together')
  // --state still wins.
  assert.equal((await t.cli('send', task.id, '--state', 'To Do', '--dry-run', '--json')).json.state, 'todo')

  // Project sends: the same default.
  assert.equal((await t.cli('send', task.id, '--to-project', '--dry-run', '--json')).json.state, 'in-progress')
  assert.equal((await t.cli('send', task.id, '--to-project', '--keep-state', '--dry-run', '--json')).json.state, null)
  assert.equal((await t.cli('send', task.id, '--to-project', '--keep-state', '--state', 'todo')).code, 2)

  // Renamed, it is still the one: the status that started as In Progress.
  assert.equal((await t.cli('statuses', 'edit', 'In Progress', '--name', 'Doing')).code, 0)
  assert.equal((await t.cli('send', task.id, '--dry-run', '--json')).json.state, 'in-progress')
  // Deleted: the status is left as it is (its tasks went to To Do).
  assert.equal((await t.cli('statuses', 'rm', 'Doing')).code, 0)
  assert.equal((await t.cli('send', task.id, '--dry-run', '--json')).json.state, null)
  assert.equal((await t.cli('send', task.id, '--to-project', '--dry-run', '--json')).json.state, null)
  const after = await t.cli('send', task.id, '--json')
  assert.equal(after.code, 0, after.stdout)
  assert.equal(after.json.task.state, 'todo', 'In Progress was deleted: nothing to move to')
  await t.done()
})

test('send --to-project: dry run shows the workspace and the prompt; a send runs orca worktree create and is recorded', async () => {
  const t = await setup()
  const task = (await t.cli('add', 'Fix the login bug', '--project', 'online store', '--notes', 'repro steps', '--json')).json.task
  const plain = (await t.cli('add', 'No project here', '--json')).json.task

  const dry = await t.cli('send', task.id, '--to-project', '--agent', 'codex', '--note', 'Write a test first', '--dry-run', '--json')
  assert.equal(dry.code, 0, dry.stdout)
  assert.deepEqual([dry.json.project, dry.json.agent, dry.json.workspace_name], ['online-store', 'codex', `fix-the-login-bug-${task.id.slice(2, 6)}`])
  assert.match(dry.json.prompt, /Write a test first\n\nTask: Fix the login bug\n/)
  assert.match(dry.json.prompt, /Notes:\nrepro steps/)
  assert.ok(!t.orcaCalls.some((c) => c[0] === 'worktree'), 'a dry run creates nothing')

  const none = await t.cli('send', plain.id, '--to-project')
  assert.equal(none.code, 2)
  assert.match(none.stderr, /has no project/)
  assert.equal((await t.cli('send', task.id, '--to-project', '--to', 'Orca')).code, 2, '--to is for bots')
  assert.equal((await t.cli('send', task.id, '--agent', 'codex')).code, 2, '--agent goes with --to-project')

  // Orca's CLI as it answers a create.
  const fake = await t.cli('send', task.id, '--to-project', '--state', 'In Progress', '--json')
  assert.equal(fake.code, 1, 'the fake Orca has no worktree create')
  assert.match(fake.json.error.message, /orca worktree create failed/)
  const created = t.orcaCalls.find((c) => c[0] === 'worktree' && c[1] === 'create')
  assert.ok(created)
  assert.deepEqual(created.slice(2, 8), ['--project', 'online-store', '--name', `fix-the-login-bug-${task.id.slice(2, 6)}`, '--agent', 'claude'])
  assert.equal((await t.cli('get', task.id, '--json')).json.task.workspaces, undefined, 'nothing recorded when the create failed')
  await t.done()
})

test('send --to-project --mode branch: the agent in the checkout, on a new branch off --base; the panel\'s choice is the default; a checkout with changes is refused', async () => {
  const t = await setup()
  const task = (await t.cli('add', 'Fix the login bug', '--project', 'online-store', '--json')).json.task
  const branch = `fix-the-login-bug-${task.id.slice(2, 6)}`

  const dry = await t.cli('send', task.id, '--to-project', '--mode', 'branch', '--dry-run', '--json')
  assert.equal(dry.code, 0, dry.stderr)
  assert.deepEqual([dry.json.mode, dry.json.checkout, dry.json.base, dry.json.branch], ['branch', '/p/online-store', 'dev', branch], 'dev when it exists')
  assert.match(dry.json.prompt, /online-store's own checkout \(this workspace\) on a new branch, not in a new worktree/)
  assert.match(dry.json.prompt, new RegExp(`git switch -c ${branch}`))
  assert.equal(t.orcaCalls.length, 0, 'a dry run starts nothing')

  assert.equal((await t.cli('send', task.id, '--to-project', '--base', 'main')).code, 2, '--base goes with --mode branch')
  assert.equal((await t.cli('send', task.id, '--to-project', '--mode', 'elsewhere')).code, 2)
  assert.equal((await t.cli('send', task.id, '--to-project', '--mode', 'branch', '--base', '--force')).code, 2)
  assert.equal((await t.cli('send', task.id, '--mode', 'branch')).code, 2, '--mode goes with --to-project')
  const missing = await t.cli('send', task.id, '--to-project', '--mode', 'branch', '--base', 'release')
  assert.equal(missing.code, 2)
  assert.match(missing.stderr, /online-store has no release branch; it has main and dev/)

  t.git.dirty = ['src/cart.ts']
  const dirty = await t.cli('send', task.id, '--to-project', '--mode', 'branch')
  assert.equal(dirty.code, 2)
  assert.equal((await t.cli('send', task.id, '--to-project', '--mode', 'branch', '--json')).json.error.code, 'conflict')
  assert.match(dirty.stderr, /online-store's checkout has uncommitted changes \(src\/cart\.ts\)/)
  assert.equal(t.orcaCalls.length, 0, 'refused before Orca is asked')
  // A dry run shows the refusal with what it would send, and succeeds.
  const dryDirty = await t.cli('send', task.id, '--to-project', '--mode', 'branch', '--dry-run')
  assert.equal(dryDirty.code, 0, dryDirty.stderr)
  assert.match(dryDirty.stdout, /^Would refuse to send it now: online-store's checkout has uncommitted changes \(src\/cart\.ts\)\. Commit or stash them yourself first, or send the task in a new worktree\.\nOnce that is sorted, it would start claude in online-store's checkout/)
  assert.match((await t.cli('send', task.id, '--to-project', '--mode', 'branch', '--dry-run', '--json')).json.refused, /uncommitted changes/)
  assert.equal(dry.json.refused, null)
  t.git.dirty = []

  // An agent at work in the checkout (working, or waiting for a person): refused, as in the panel.
  t.agentStates.push('done', 'blocked')
  const busy = await t.cli('send', task.id, '--to-project', '--mode', 'branch')
  assert.equal(busy.code, 2)
  assert.equal(busy.stderr, "orca-tasks: An agent is at work in online-store's checkout (online-store - main); let it finish, or send the task in a new worktree.\n")
  assert.equal(t.orcaCalls.some((c) => c[0] === 'agent' && c[1] === 'launch'), false, 'no second agent started')
  assert.equal((await t.cli('send', task.id, '--to-project', '--mode', 'branch', '--json')).json.error.code, 'conflict', 'as the panel says it')
  t.agentStates.length = 0

  // What the panel chose last for the project is the default: a branch off main.
  await writeFile(join(t.home, 'send-prefs.json'), JSON.stringify({ toProject: { 'online-store': { agent: 'claude', mode: 'branch', base: 'main' } } }), 'utf8')
  const sent = await t.cli('send', task.id, '--to-project', '--open', '--json')
  assert.equal(sent.code, 0, sent.stderr)
  const launch = t.orcaCalls.find((c) => c[0] === 'agent' && c[1] === 'launch')
  assert.ok(launch)
  assert.deepEqual([launch.slice(2, 6), launch.slice(8)], [['--agent', 'claude', '--worktree', 'path:/p/online-store'], ['--focus', '--json']])
  assert.match(launch[7], /git switch main, then git pull --ff-only/)
  const ws = sent.json.workspace
  assert.deepEqual([ws.mode, ws.branch, ws.base, ws.workspace_id, ws.workspace_name, ws.terminal_id, ws.by], ['branch', branch, 'main', 'repo::/p/online-store', 'online-store - main', 'term_in_place', 'cli'])
  assert.equal(sent.json.task.workspaces.length, 1)
  assert.equal((await t.cli('send', task.id, '--to-project', '--mode', 'worktree', '--dry-run', '--json')).json.mode, 'worktree', '--mode wins over what was chosen')
  await t.done()
})

test('start days: add and edit --start, --parse start:, list filters and --sort, JSON, refused after the due day', async () => {
  // The run date is Monday 7 December 2026.
  const t = await setup(new Date(2026, 11, 7, 10))
  const add = async (...args: string[]) => {
    const r = await t.cli('add', ...args, '--json')
    assert.equal(r.code, 0, r.stdout + r.stderr)
    return r.json.task
  }
  const offsite = await add('Plan the offsite', '--priority', 'urgent', '--start', 'wed@9:30')
  assert.deepEqual([offsite.start, offsite.start_time, offsite.due], ['2026-12-09', '09:30', null])
  const parsed = await add('Order a laptop !high start:+1w', '--parse')
  assert.deepEqual([parsed.title, parsed.start, parsed.start_time], ['Order a laptop', '2026-12-14', null])
  const docs = await add('Update the docs', '--priority', 'high', '--start', '2026-12-01')
  const blog = await add('Write the blog post', '--priority', 'high', '--due', 'fri')
  const invoice = await add('Send the invoice', '--priority', 'low', '--due', '2026-12-03')
  await add('Fix the login bug', '--priority', 'urgent')

  // A start after the due day is refused, and says why.
  const late = await t.cli('add', 'Backwards', '--start', 'fri', '--due', 'wed', '--json')
  assert.equal(late.code, 2)
  assert.match(late.json.error.message, /the start day \(2026-12-11\) is after the due day \(2026-12-09\)/)
  const lateEdit = await t.cli('edit', blog.id, '--start', '+2w')
  assert.equal(lateEdit.code, 2)
  assert.match(lateEdit.stderr, /after the due day/)
  const early = await t.cli('edit', offsite.id, '--due', 'tue')
  assert.equal(early.code, 2, 'nor a due day before the start')

  // Edit: set, move, clear.
  const edited = await t.cli('edit', blog.id, '--start', 'tomorrow', '--json')
  assert.deepEqual([edited.json.task.start, edited.json.task.start_time], ['2026-12-08', null])
  const text = await t.cli('get', blog.id)
  assert.match(text.stdout, /start 2026-12-08, due 2026-12-11/)
  const cleared = await t.cli('edit', blog.id, '--start', 'none', '--json')
  assert.deepEqual([cleared.json.task.start, cleared.json.task.start_time], [null, null])
  assert.equal((await t.cli('edit', blog.id, '--start', 'soon')).code, 2)

  const ids = async (...args: string[]) => (await t.cli('list', ...args, '--json')).json.tasks.map((x: { title: string }) => x.title)
  assert.deepEqual(await ids('--not-started'), ['Plan the offsite', 'Order a laptop'])
  assert.deepEqual(await ids('--started', '--sort', 'priority'), ['Fix the login bug', 'Write the blog post', 'Update the docs', 'Send the invoice'])
  assert.deepEqual(await ids('--start-from', 'today', '--start-to', '+3d'), ['Plan the offsite'])
  assert.deepEqual(await ids('--start-to', 'today'), ['Update the docs'])
  assert.deepEqual(await ids('--view', 'upcoming'), ['Write the blog post', 'Plan the offsite', 'Order a laptop'], 'a future start without a due day is upcoming')
  assert.deepEqual(await ids('--view', 'inbox'), ['Fix the login bug', 'Update the docs'])
  assert.deepEqual(await ids('--sort', 'smart'), ['Send the invoice', 'Fix the login bug', 'Write the blog post', 'Update the docs', 'Plan the offsite', 'Order a laptop'])
  assert.deepEqual(await ids('--sort', 'start'), ['Update the docs', 'Plan the offsite', 'Order a laptop', 'Send the invoice', 'Write the blog post', 'Fix the login bug'])
  assert.deepEqual(await ids(), ['Send the invoice', 'Write the blog post', 'Plan the offsite', 'Fix the login bug', 'Order a laptop', 'Update the docs'], 'the default order is the due order it always was')
  assert.equal((await t.cli('list', '--sort', 'random')).code, 2)
  assert.equal((await t.cli('list', '--started', '--not-started')).code, 2)
  const line = await t.cli('list', '--not-started', '--format', 'line')
  assert.match(line.stdout, /- \[ \] Plan the offsite !urgent start:2026-12-09@09:30/)
  assert.ok(invoice.id && docs.id)
  await t.done()
})

test('suggest-triage prints checked suggestions and changes nothing; apply-triage applies one, then the rest, with a line in the notes; --undo puts them back', async () => {
  const t = await setup(new Date(2026, 11, 1, 10))
  try {
    const report = (await t.cli('add', 'Write the quarterly report', '--notes', 'Due by Fri 2026-12-04.', '--json')).json.task
    const invoice = (await t.cli('add', 'Pay the hosting invoice', '--json')).json.task
    const cleanup = (await t.cli('add', 'Tidy the spare bucket', '--json')).json.task
    const answer = JSON.stringify({
      suggestions: [
        { id: report.id, priority: 'high', start: '2026-12-02', due: '2026-12-04', due_from: 'Due by Fri 2026-12-04', reason: 'Due Fri 2026-12-04 per the notes', confidence: 0.9 },
        { id: invoice.id, priority: 'medium', start: '2026-12-03', project: 'online-store', reason: 'A bill for the store', confidence: 0.7 },
        { id: cleanup.id, status: 'Cancelled', start: '2026-11-20', reason: 'No longer needed', confidence: 0.6 },
        { id: 't-madeup', priority: 'low' }
      ]
    })
    Object.assign(t.env, { ORCA_TASKS_SUGGEST_AGENT: await stubAgent(t.home), STUB_MODE: 'echo', STUB_ANSWER: answer, PATH: process.env.PATH ?? '' })
    const before = (await t.cli('list', '--json')).json
    const text = await t.cli('suggest-triage')
    assert.equal(text.code, 0, text.stderr)
    assert.match(text.stdout, /3 suggestions for the 3 tasks in To Do \(Claude Code, run Tue 2026-12-01\)\. Nothing changes until you apply them:/)
    assert.match(text.stdout, /priority None → High/)
    assert.match(text.stdout, /start — → Wed 2026-12-02/)
    assert.match(text.stdout, /due — → Fri 2026-12-04 \(from "Due by Fri 2026-12-04"\)/)
    assert.match(text.stdout, /project — → online-store/)
    assert.match(text.stdout, /flag: mark Cancelled\? \(only with apply-triage .* --confirm-close\)/)
    assert.match(text.stderr, /warning: Unknown task id t-madeup: dropped/)
    assert.match(text.stderr, /start Fri 2026-11-20 is before the run date/)
    assert.deepEqual((await t.cli('list', '--json')).json, before, 'nothing changed')
    assert.equal(JSON.parse(await readFile(join(t.home, 'triage-suggestions.json'), 'utf8')).review.open, false, 'a CLI run is kept closed: the panel offers it, it does not open by itself')
    const json = await t.cli('suggest-triage', '--json', '--limit', '2')
    assert.deepEqual([json.json.considered, json.json.batches, json.json.suggestions.length, json.json.warnings.length > 0], [3, 2, 3, true])
    const one = await t.cli('apply-triage', report.id.slice(0, 6), '--json')
    assert.equal(one.code, 0, one.stdout)
    assert.deepEqual([one.json.applied[0].priority, one.json.applied[0].start, one.json.applied[0].due], ['high', '2026-12-02', '2026-12-04'])
    assert.match(one.json.applied[0].notes, /AI triage Tue 2026-12-01: priority high, start Wed 2026-12-02, due Fri 2026-12-04$/)
    assert.equal(JSON.parse(await readFile(join(t.home, 'triage-suggestions.json'), 'utf8')).review.rows[report.id], 'accepted', 'the panel sees the row accepted')
    const rest = await t.cli('apply-triage', invoice.id, cleanup.id)
    assert.equal(rest.code, 0, rest.stderr)
    assert.match(rest.stdout, /Applied Triage with AI to 1 task:/, 'the cancel flag alone changes nothing without --confirm-close')
    const closing = await t.cli('apply-triage', cleanup.id, '--confirm-close', '--json')
    assert.equal(closing.json.applied[0].state, 'cancelled')
    const undo = await t.cli('apply-triage', '--undo', '--json')
    assert.deepEqual(undo.json.restored.map((x: any) => [x.id, x.state, x.priority]), [[report.id, 'todo', 'none'], [invoice.id, 'todo', 'none'], [cleanup.id, 'todo', 'none']], 'one step undoes everything applied from the run')
    assert.equal((await t.cli('get', report.id, '--json')).json.task.notes, 'Due by Fri 2026-12-04.')
    const all = await t.cli('apply-triage', '--all', '--json')
    assert.deepEqual(all.json.applied.map((x: any) => x.id).sort(), [report.id, invoice.id].sort(), 'the stored run, minus the close flag')
    assert.equal((await t.cli('apply-triage', '--undo')).code, 0)
    const usage = await t.cli('apply-triage')
    assert.equal(usage.code, 2)
    Object.assign(t.env, { STUB_MODE: 'bad' })
    const bad = await t.cli('suggest-triage', '--json')
    assert.deepEqual([bad.code, bad.json.error.code], [1, 'bad_json'])
    Object.assign(t.env, { ORCA_TASKS_SUGGEST_AGENT: join(t.home, 'no-claude') })
    const missing = await t.cli('suggest-triage')
    assert.equal(missing.code, 1)
    assert.match(missing.stderr, /was not found\. Install Claude Code/)
  } finally {
    await t.done()
  }
})

test('suggest-triage prints a move to In Progress with why; apply-triage --all takes it with the other changes; a run kept without progress_reason still applies', async () => {
  const t = await setup(new Date(2026, 11, 1, 10))
  try {
    const started = (await t.cli('add', 'Port the parser', '--notes', '- [x] read the spec\n- [ ] write the tests', '--json')).json.task
    const other = (await t.cli('add', 'Pay the hosting invoice', '--json')).json.task
    const answer = JSON.stringify({ suggestions: [{ id: started.id, status: 'In Progress', progress_reason: 'Its checklist has a step ticked', reason: 'Work has begun', confidence: 0.8 }, { id: other.id, priority: 'low', reason: 'Small', confidence: 0.6 }] })
    Object.assign(t.env, { ORCA_TASKS_SUGGEST_AGENT: await stubAgent(t.home), STUB_MODE: 'echo', STUB_ANSWER: answer, PATH: process.env.PATH ?? '' })
    const text = await t.cli('suggest-triage')
    assert.equal(text.code, 0, text.stderr)
    assert.match(text.stdout, /status To Do → In Progress \(Its checklist has a step ticked\)/)
    const json = await t.cli('suggest-triage', '--json')
    assert.deepEqual(json.json.suggestions.find((s: any) => s.id === started.id).progress_reason, 'Its checklist has a step ticked')
    const all = await t.cli('apply-triage', '--all', '--json')
    assert.deepEqual(all.json.applied.map((x: any) => [x.id, x.state]).sort(), [[started.id, 'in-progress'], [other.id, 'todo']].sort())
    assert.match(all.json.applied.find((x: any) => x.id === started.id).notes, /AI triage Tue 2026-12-01: status In Progress$/)
    assert.equal((await t.cli('apply-triage', '--undo')).code, 0)
    // As an earlier version kept it: no progress_reason on the suggestion.
    const file = join(t.home, 'triage-suggestions.json')
    const kept = JSON.parse(await readFile(file, 'utf8'))
    for (const s of kept.suggestions) delete s.progress_reason
    delete kept.review
    await writeFile(file, JSON.stringify(kept), 'utf8')
    const again = await t.cli('apply-triage', started.id, '--json')
    assert.deepEqual(again.json.applied.map((x: any) => [x.id, x.state]), [[started.id, 'in-progress']])
  } finally {
    await t.done()
  }
})

test('apply-triage --done: only with ids, never with --all, --delete or --confirm-close; the flag for Done names it; --undo reopens the task', async () => {
  const t = await setup(new Date(2026, 11, 1, 10))
  try {
    const sent = (await t.cli('add', 'Send the slides to Ana', '--notes', 'Sent them already.', '--json')).json.task
    const other = (await t.cli('add', 'Pay the hosting invoice', '--json')).json.task
    const answer = JSON.stringify({ suggestions: [{ id: sent.id, status: 'Done', reason: 'Its notes say it was sent', confidence: 0.8 }, { id: other.id, priority: 'low', reason: 'Small', confidence: 0.6 }] })
    Object.assign(t.env, { ORCA_TASKS_SUGGEST_AGENT: await stubAgent(t.home), STUB_MODE: 'echo', STUB_ANSWER: answer, PATH: process.env.PATH ?? '' })
    const text = await t.cli('suggest-triage')
    assert.match(text.stdout, /flag: mark Done\? \(only with apply-triage .* --done, or with --confirm-close\)/)
    for (const args of [['--all', '--done'], [sent.id, '--done', '--delete'], [sent.id, '--done', '--confirm-close'], ['--undo', '--done']]) assert.equal((await t.cli('apply-triage', ...args)).code, 2, args.join(' '))
    const done = await t.cli('apply-triage', sent.id, '--done')
    assert.equal(done.code, 0, done.stderr)
    assert.match(done.stdout, /Marked 1 task done with Triage with AI:[\s\S]*Undo with: orca-tasks apply-triage --undo/)
    const marked = (await t.cli('get', sent.id, '--json')).json.task
    assert.deepEqual([marked.state, marked.notes], ['done', 'Sent them already.'], 'as done marks it, the notes as they were')
    assert.equal(JSON.parse(await readFile(join(t.home, 'triage-suggestions.json'), 'utf8')).review.rows[sent.id], 'done')
    const undo = await t.cli('apply-triage', '--undo', '--json')
    assert.deepEqual(undo.json.restored.map((x: any) => x.id), [sent.id])
    assert.deepEqual((await t.cli('get', sent.id, '--json')).json.task, sent, 'back exactly, in To Do')
  } finally {
    await t.done()
  }
})

test('apply-triage --delete: only with ids, never with --all; --all never deletes; --undo puts the deleted task back', async () => {
  const t = await setup(new Date(2026, 11, 1, 10))
  try {
    const keepIt = (await t.cli('add', 'Write the quarterly report', '--json')).json.task
    const scratch = (await t.cli('add', 'test', '--notes', 'asdf', '--json')).json.task
    const answer = JSON.stringify({ suggestions: [{ id: keepIt.id, priority: 'high', reason: 'Big', confidence: 0.9 }, { id: scratch.id, delete: 'An empty test task.', reason: 'Test', confidence: 0.8 }] })
    Object.assign(t.env, { ORCA_TASKS_SUGGEST_AGENT: await stubAgent(t.home), STUB_MODE: 'echo', STUB_ANSWER: answer, PATH: process.env.PATH ?? '' })
    const text = await t.cli('suggest-triage')
    assert.match(text.stdout, /flag: looks safe to delete: An empty test task\. \(only with apply-triage .* --delete\)/)
    const all = await t.cli('apply-triage', '--all', '--json')
    assert.deepEqual([all.json.applied.map((x: any) => x.id), all.json.deleted], [[keepIt.id], []], 'Accept all never deletes')
    assert.equal((await t.cli('get', scratch.id, '--json')).code, 0)
    assert.equal((await t.cli('apply-triage', '--all', '--delete')).code, 2, '--delete never with --all')
    assert.equal((await t.cli('apply-triage', scratch.id, '--delete', '--confirm-close')).code, 2)
    assert.equal((await t.cli('apply-triage', '--undo', '--delete')).code, 2, '--undo never with --delete')
    const listed = (await t.cli('list', '--json')).json.tasks.map((x: any) => x.id)
    const gone = await t.cli('apply-triage', scratch.id, '--delete')
    assert.equal(gone.code, 0, gone.stderr)
    assert.match(gone.stdout, /Deleted 1 task with Triage with AI:[\s\S]*Undo with: orca-tasks apply-triage --undo/)
    assert.equal((await t.cli('get', scratch.id)).code, 3, 'deleted, as rm deletes')
    assert.equal(JSON.parse(await readFile(join(t.home, 'triage-suggestions.json'), 'utf8')).review.rows[scratch.id], 'deleted')
    const undo = await t.cli('apply-triage', '--undo', '--json')
    assert.deepEqual(undo.json.restored.map((x: any) => x.id).sort(), [keepIt.id, scratch.id].sort())
    assert.deepEqual((await t.cli('list', '--json')).json.tasks.map((x: any) => x.id), listed, 'back, in the same order')
    assert.deepEqual((await t.cli('get', scratch.id, '--json')).json.task, scratch, 'back exactly')
  } finally {
    await t.done()
  }
})

test('suggest-triage finds duplicates with the changes; apply-triage --merge merges a group, --undo puts it back; --all never merges; tidy and apply-tidy (the names in 1.0.0) still work', async () => {
  const t = await setup(new Date(2026, 11, 1, 10))
  try {
    const memo = (await t.cli('add', 'Send the board the Q4 memo', '--source', 'mail:memo', '--json')).json.task
    const copy = (await t.cli('add', 'Q4 memo for the board', '--source', 'chat:memo', '--priority', 'high', '--json')).json.task
    const other = (await t.cli('add', 'Pay the hosting invoice', '--json')).json.task
    const changes = JSON.stringify({ suggestions: [{ id: other.id, priority: 'low', reason: 'Small', confidence: 0.6 }] })
    const dupes = JSON.stringify({ groups: [{ ids: [memo.id, copy.id], keep: memo.id, reason: 'Both send the Q4 memo', confidence: 0.9 }] })
    Object.assign(t.env, { ORCA_TASKS_SUGGEST_AGENT: await stubAgent(t.home), STUB_MODE: 'echo', STUB_ANSWER: changes, STUB_DUPES: dupes, PATH: process.env.PATH ?? '' })
    const text = await t.cli('tidy')
    assert.equal(text.code, 0, text.stderr)
    assert.match(text.stdout, /1 likely duplicate group among the open tasks\. Nothing is merged until you apply one:/)
    assert.match(text.stdout, new RegExp(`orca-tasks apply-triage ${memo.id} --merge`))
    assert.match(text.stdout, /1 suggestion for the 3 tasks in To Do/)
    const all = await t.cli('apply-tidy', '--all', '--json')
    assert.deepEqual([all.json.applied.map((x: any) => x.id), (await t.cli('get', copy.id, '--json')).json.task.merged_into ?? null], [[other.id], null], '--all applies the changes, never a merge')
    const notInGroup = await t.cli('apply-tidy', other.id, '--merge')
    assert.equal(notInGroup.code, 2)
    assert.match(notInGroup.stderr, /no duplicate group with/)
    const hint = await t.cli('apply-tidy', copy.id)
    assert.match(hint.stderr, /it is in a duplicate group: add --merge/)
    const merged = await t.cli('apply-tidy', copy.id, '--merge', '--json')
    assert.equal(merged.code, 0, merged.stderr)
    assert.deepEqual(merged.json.merges.map((m: any) => [m.row, m.keeper.id, m.keeper.priority]), [['accepted', memo.id, 'high']])
    assert.equal((await t.cli('get', copy.id, '--json')).json.task.merged_into, memo.id)
    assert.equal(JSON.parse(await readFile(join(t.home, 'triage-suggestions.json'), 'utf8')).review.rows[`merge:${memo.id}`], 'accepted', 'the panel sees the row merged')
    const undo = await t.cli('apply-tidy', '--undo', '--json')
    assert.equal(undo.code, 0)
    assert.equal((await t.cli('get', copy.id, '--json')).json.task.merged_into ?? null, null, 'the merge is undone with the run')
    // Skipped in the panel, then a run without duplicates: the group is still remembered.
    const kept = JSON.parse(await readFile(join(t.home, 'triage-suggestions.json'), 'utf8'))
    kept.review.rows[`merge:${memo.id}`] = 'skipped'
    await writeFile(join(t.home, 'triage-suggestions.json'), JSON.stringify(kept), 'utf8')
    // The names before 1.0.0 run the same commands.
    const old = await t.cli('suggest-triage', '--no-duplicates', '--json')
    assert.deepEqual([old.code, old.json.merges], [0, []])
    assert.equal(JSON.parse(await readFile(join(t.home, 'merge-dismissed.json'), 'utf8')).pairs.length, 1, 'the skipped group is not suggested again')
    assert.equal((await t.cli('apply-triage', other.id, '--json')).code, 0)
    assert.equal((await t.cli('suggest-merges', '--json')).code, 0)
    assert.match((await t.cli('help')).stdout, /suggest-triage {2,}Triage with AI/)
  } finally {
    await t.done()
  }
})
