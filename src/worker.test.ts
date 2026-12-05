// The worker as Orca runs it, over Orca's mock host: `orca plugin test .`.
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { dirname, join } from 'node:path'
import type { OrcaRun } from './core/bots.ts'
import type { RunGit } from './core/branches.ts'
import { TaskStore } from './core/store.ts'
import { botSendInput } from './core/send-input.ts'
import { datePatch, dayChoices } from './board/triage.ts'
import { stubAgent } from './core/test/stub-agent.ts'
import { BOARD_FILE, OLD_BOARD_FILE, STATUS_HINT, VERSION, createWorker } from './worker.ts'

const NOW = new Date(2026, 10, 23, 15)

/** Orca's CLI as the worker sees it: bots, a send, and a chat that answered. */
function fakeOrca(chatState = 'working') {
  const calls: string[][] = []
  const ok = (result: unknown): OrcaRun => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
  const runOrca = async (args: readonly string[]): Promise<OrcaRun> => {
    calls.push([...args])
    const command = args.slice(0, 2).join(' ')
    if (command === 'bot list') {
      return ok({
        bots: [
          { id: 'b1', name: 'Orca', agent: 'claude', specialty: 'Pull requests.', paused: false },
          { id: 'b2', name: 'online-store', agent: 'codex', specialty: 'Releases.', paused: false }
        ],
        unreachable: []
      })
    }
    if (command === 'orchestration send') return ok({ message: { id: 'msg_7' }, chatId: '0bb66c0f-54fa-442a-bc6a-7bba13627dc0' })
    if (command === 'bot chats') return ok({ bot: 'Orca', chats: [{ id: '9a72617b-1ce3-4f05-b5c3-65f7a1e75f6f', title: "your owner's agent: Late chat", home: false, lastActivityAt: NOW.getTime() + 1000 }] })
    if (command === 'plugin open') {
      return args[2] === 'rickyking.agent-tasks' ? ok({ kind: 'panel', panelId: args[4] }) : { code: 1, stdout: JSON.stringify({ ok: false, error: { code: 'not_found', message: `${args[2]} is not installed` } }), stderr: '' }
    }
    if (command === 'agent read') return ok({ state: chatState, entries: [{ kind: 'message', role: 'assistant', text: 'On it.' }] })
    return { code: 1, stdout: '', stderr: 'unexpected' }
  }
  return { calls, runOrca, setState: (state: string) => (chatState = state) }
}

const PROJECTS = {
  projects: [
    { id: 'p-web', name: 'online-store', kind: 'git', hostId: 'local', path: '/Users/me/online-store' },
    { id: 'p-df', name: 'data-pipeline', kind: 'git', hostId: 'local', path: '/Users/me/data-pipeline' }
  ],
  truncated: false
}
const WORKSPACES = {
  workspaces: [
    { id: 'w-feature', kind: 'worktree', name: 'feature-x', projectId: 'p-web', path: '/Users/me/web-wt/feature-x', branch: 'feature-x', hostId: 'local' },
    { id: 'w-main', kind: 'worktree', name: 'main', projectId: 'p-web', path: '/Users/me/online-store', branch: 'main', hostId: 'local' }
  ],
  truncated: false
}

async function start(options: { pluginKey?: string; settings?: Record<string, boolean | string>; floatingFolder?: string | null; installCli?: boolean; home?: string; now?: () => Date; results?: Record<string, unknown>; capabilities?: string[]; suggestAgent?: { command?: string; timeoutMs?: number; env?: Record<string, string | undefined> }; runGit?: RunGit } = {}) {
  const home = options.home ?? (await mkdtemp(join(tmpdir(), 'orca-tasks-worker-')))
  const simpleTodoInbox = join(home, 'simple-todo-inbox.md')
  const orcaCli = fakeOrca()
  const handle = createWorker({ home, pluginKey: options.pluginKey ?? 'rickyking.agent-tasks', now: options.now ?? (() => NOW), timers: false, installCli: options.installCli ?? false, simpleTodoInbox, floatingFolder: options.floatingFolder ?? null, runOrca: orcaCli.runOrca, runGit: options.runGit ?? (async () => ({ code: 128, stdout: '', stderr: 'not a git repository' })), ...(options.suggestAgent ? { suggestAgent: options.suggestAgent } : {}) })
  const host = mockHost({
    ...(options.capabilities ? { capabilities: options.capabilities } : {}),
    settings: options.settings ?? {},
    results: { 'project.list': PROJECTS, 'workspace.list': WORKSPACES, 'workspace.open': { opened: true }, ...options.results }
  })
  const worker = await mountWorker({ default: handle.activate, deactivate: handle.deactivate }, { host })
  return {
    home,
    simpleTodoInbox,
    worker,
    host,
    handle,
    orcaCli,
    async stop() {
      assert.deepEqual(worker.refusals, [])
      await worker.deactivate()
      await rm(home, { recursive: true, force: true })
    }
  }
}

test('the panel adds, completes, edits and deletes through the worker', async () => {
  const t = await start()
  const { task } = await t.worker.request('tasks.add', { text: 'Call Alice !high @ops #chat', view: 'today' })
  assert.equal(task.title, 'Call Alice')
  assert.equal(task.due, '2026-11-23', 'added from Today, it is due today')
  assert.equal(task.priority, 'high')
  const upcoming = await t.worker.request('tasks.add', { text: 'Later', view: 'upcoming' })
  assert.equal(upcoming.task.due, '2026-11-24')
  const inbox = await t.worker.request('tasks.add', { text: 'Whenever due:fri', view: 'inbox' })
  assert.equal(inbox.task.due, '2026-11-27', 'a due: marker wins over the view')

  const done = await t.worker.request('tasks.setDone', { id: task.id, done: true })
  assert.equal(done.task.done_at, NOW.toISOString())
  const edited = await t.worker.request('tasks.update', { id: task.id, patch: { title: 'Call Alice back', tags: ['chat', 'call'] } })
  assert.deepEqual(edited.task.tags, ['chat', 'call'])
  await t.worker.request('tasks.delete', { id: upcoming.task.id })

  const listed = await t.worker.request('tasks.list')
  assert.deepEqual(listed.tasks.map((x) => x.title).sort(), ['Call Alice back', 'Whenever'])
  assert.equal(listed.today, '2026-11-23')
  // The CLI sees exactly what the panel wrote.
  const fromDisk = await new TaskStore({ home: t.home }).read()
  assert.equal(fromDisk.revision, listed.revision)
  assert.ok(t.worker.posts.some((post) => post.event === 'tasks.changed'))
  await t.stop()
})

test('bad input from the panel is refused with invalid_params', async () => {
  const t = await start()
  await assert.rejects(t.worker.request('tasks.add', { text: '   ' }))
  const { task } = await t.worker.request('tasks.add', { text: 'x' })
  await assert.rejects(t.worker.request('tasks.update', { id: task.id, patch: { due: 'tomorrow' } }))
  await assert.rejects(t.worker.request('tasks.setDone', { id: 't-missing', done: true }))
  await t.stop()
})

test('the status bar counts open tasks due today or overdue; the command lists them', async () => {
  const t = await start()
  await t.worker.request('tasks.add', { text: 'Late due:2026-11-20 !urgent' })
  await t.worker.request('tasks.add', { text: 'Now', view: 'today' })
  await t.worker.request('tasks.add', { text: 'Not yet due:+3' })
  const updates = t.host.callsOf('statusBar.update')
  const last = updates[updates.length - 1] as { text: string; tone: string; tooltip: string }
  assert.equal(last.text, '3 open · 1 high · 1 overdue')
  assert.equal(last.tone, 'warning')
  assert.match(last.tooltip, /2 due today or overdue\n/)
  assert.ok(last.tooltip.endsWith(`\n${STATUS_HINT}`), 'ends with what a click does')
  const summary = await t.worker.command('agent-tasks.summary')
  assert.equal(summary, '2 due today:\noverdue 2026-11-20: Late !urgent\nNow')
  await t.stop()
})

test('a click on the status bar item asks Orca to show the Handoff Board panel', async () => {
  const t = await start()
  assert.equal(await t.worker.command('agent-tasks.showPanel'), undefined, 'nothing to say when it worked')
  assert.deepEqual(t.orcaCli.calls.at(-1), ['plugin', 'open', 'rickyking.agent-tasks', '--panel', 'tasks', '--json'])
  assert.equal(t.host.callsOf('commands.run').length, 0)
  await t.stop()
})

test('when Orca\'s CLI cannot show the panel, a click shows or hides the sidebar', async () => {
  const t = await start({ pluginKey: 'local.agent-tasks', results: { 'commands.run': { ran: true } } })
  assert.equal(await t.worker.command('agent-tasks.showPanel'), undefined)
  assert.deepEqual(t.host.callsOf('commands.run'), [{ action: 'sidebar.right.toggle' }])
  await t.stop()
})

test('takes in the inbox on start, and Simple Todo\'s only when the setting is on', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  await writeFile(join(home, 'inbox.md'), '- [ ] From an agent !low\n', 'utf8')
  const simpleTodoInbox = join(home, 'simple-todo-inbox.md')
  await writeFile(simpleTodoInbox, '- [ ] Written for Simple Todo #old\n', 'utf8')

  const off = createWorker({ home, now: () => NOW, timers: false, installCli: false, simpleTodoInbox })
  const first = await mountWorker({ default: off.activate }, { host: mockHost({ settings: {}, results: { 'project.list': PROJECTS } }) })
  let titles = (await first.request('tasks.list')).tasks.map((x) => x.title)
  assert.deepEqual(titles, ['From an agent'])
  assert.equal(await readFile(simpleTodoInbox, 'utf8'), '- [ ] Written for Simple Todo #old\n', 'left alone while the setting is off')
  await first.deactivate()

  const on = createWorker({ home, now: () => NOW, timers: false, installCli: false, simpleTodoInbox })
  const second = await mountWorker({ default: on.activate }, { host: mockHost({ settings: { takeSimpleTodoInbox: true }, results: { 'project.list': PROJECTS } }) })
  titles = (await second.request('tasks.list')).tasks.map((x) => x.title)
  assert.deepEqual(titles.sort(), ['From an agent', 'Written for Simple Todo'])
  await assert.rejects(stat(simpleTodoInbox))
  assert.deepEqual(second.refusals, [])
  await second.deactivate()
  await rm(home, { recursive: true, force: true })
})

test('installs a working CLI for agents beside the data', async () => {
  const t = await start({ installCli: true })
  const paths = await t.worker.request('tasks.paths')
  assert.equal(paths.cli, join(t.home, 'bin', 'orca-tasks'))
  const script = await readFile(paths.cli ?? '', 'utf8')
  assert.ok(script.startsWith('#!/bin/sh'))
  for (const file of ['store.ts', 'bots.ts', 'checklist.ts', 'statuses.ts']) assert.ok((await stat(join(t.home, 'cli', VERSION, 'core', file))).isFile())
  // Every module the copied CLI imports was copied with it: it runs on its own.
  const lib = join(t.home, 'cli', VERSION)
  const seen = new Set<string>()
  const walk = async (file: string): Promise<void> => {
    if (seen.has(file)) return
    seen.add(file)
    const text = await readFile(file, 'utf8').catch(() => assert.fail(`the installed CLI lacks ${file.slice(lib.length + 1)}`))
    for (const [, spec] of text.matchAll(/^import[^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm)) await walk(join(dirname(file), spec))
  }
  await walk(join(lib, 'cli-bin.ts'))
  assert.ok(seen.size > 10)
  const ran = await new Promise<{ code: number; out: string }>((resolve) => execFile(paths.cli ?? '', ['list', '--json'], { env: { ...process.env, ORCA_TASKS_HOME: t.home } }, (error, out) => resolve({ code: error ? 1 : 0, out })))
  assert.equal(ran.code, 0, 'the installed CLI runs')
  assert.ok(Array.isArray(JSON.parse(ran.out).tasks))
  await t.stop()
})

test('Orca projects: exact names, the CLI cache, and opening a project in Orca', async () => {
  const t = await start()
  const { task } = await t.worker.request('tasks.add', { text: 'Pack the release @Online-Store' })
  assert.equal(task.project, 'online-store')
  const projects = await t.worker.request('tasks.projects')
  assert.deepEqual(projects.orca.map((p) => p.name), ['online-store', 'data-pipeline'])
  assert.deepEqual(projects.summary.map((p) => [p.name, p.open]), [['online-store', 1], ['data-pipeline', 0]])
  const cache = JSON.parse(await readFile(join(t.home, 'orca-projects.json'), 'utf8'))
  assert.equal(cache.from, 'host-api')
  assert.equal(cache.projects[0].name, 'online-store')
  const opened = await t.worker.request('tasks.openProject', { name: 'online-store' })
  assert.deepEqual(opened, { opened: true, workspace: 'main' }, "the project's own checkout is preferred")
  assert.deepEqual(t.host.callsOf('workspace.open').at(-1), { workspaceId: 'w-main' })
  await assert.rejects(t.worker.request('tasks.openProject', { name: 'Personal' }))
  // data-pipeline has no workspace in Orca.
  await assert.rejects(t.worker.request('tasks.openProject', { name: 'data-pipeline' }))
  await t.stop()
})

test('on hold: kept out of the status bar count and the summary', async () => {
  const t = await start()
  const late = await t.worker.request('tasks.add', { text: 'Late due:2026-11-20' })
  await t.worker.request('tasks.add', { text: 'Now', view: 'today' })
  const held = await t.worker.request('tasks.update', { id: late.task.id, patch: { waiting_on: "Bob's review" } })
  assert.deepEqual([held.task.status, held.task.waiting_on, held.task.held_at], ['hold', "Bob's review", NOW.toISOString()])
  const updates = t.host.callsOf('statusBar.update')
  const last = updates[updates.length - 1] as { text: string; tone: string }
  assert.deepEqual([last.text, last.tone], ['1 open', 'neutral'])
  assert.equal(await t.worker.command('agent-tasks.summary'), '1 due today:\nNow\n1 on hold.')
  await t.stop()
})

/** Orca's terminals as Send uses them: the command it starts is `orca-tasks send ...`; here a
 *  stand-in runs it against the same home (or prints an error). */
function sendTerminals(home: string, outcome: 'ok' | 'fail') {
  const created: { workspaceId: string; title?: string; command?: string }[] = []
  const closed: string[] = []
  return {
    created,
    closed,
    results: {
      'workspace.readContext': { workspaceId: 'w-main', branch: 'main', displayName: 'main', terminals: [] },
      'terminal.create': (params: { workspaceId: string; title?: string; command?: string }) => {
        created.push(params)
        if (outcome === 'ok') {
          const id = /'send' '([^']+)'/.exec(params.command ?? '')?.[1] ?? ''
          setTimeout(() => {
            const store = new TaskStore({ home })
            const state = /'--state' '([^']+)'/.exec(params.command ?? '')?.[1]
            void store.recordHandoff(id, { bot: 'Orca', bot_id: 'b1', type: 'handoff', chat: 'new', chat_id: '0bb66c0f-54fa-442a-bc6a-7bba13627dc0', message_id: 'msg_7', subject: 'x', sent_at: NOW.toISOString(), by: 'panel', returned_at: null }).then(() => (state ? store.update(id, { state, waiting_on: 'Orca' }) : undefined))
          }, 50)
        }
        return { terminalId: `term-${created.length}` }
      },
      'terminal.read': () => ({ lines: outcome === 'ok' ? ['$ orca-tasks send …'] : ['$ orca-tasks send …', 'orca-tasks: Sending to Orca failed: no_active_sender_terminal'], truncated: false }),
      'terminal.close': (params: { terminalId: string }) => {
        closed.push(params.terminalId)
        return { closed: true }
      }
    }
  }
}

test('send to a bot: offers the project bot, runs orca-tasks send in a terminal only on request, follows the chat', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const terminals = sendTerminals(home, 'ok')
  const t = await start({ home, installCli: true, results: terminals.results })
  const { task } = await t.worker.request('tasks.add', { text: 'Check the invoices @online-store' })
  const offer = await t.worker.request('tasks.bots', { id: task.id })
  assert.deepEqual([offer.bots.map((b) => b.name), offer.project, offer.main, offer.default, offer.error], [['online-store', 'Orca'], 'online-store', 'Orca', 'online-store', null])
  assert.equal(terminals.created.length, 0, 'nothing is sent by adding, listing or offering')

  const { handoff, task: sent } = await t.worker.request('tasks.send', { id: task.id, bot: 'Orca', chat: 'new', note: "Bob's numbers", by: 'panel' })
  assert.equal(terminals.created.length, 1)
  const [made] = terminals.created
  assert.equal(made.workspaceId, 'w-main', 'in the focused workspace')
  assert.equal(made.title, 'Handoff Board: send to Orca')
  assert.equal(made.command, `'${join(home, 'bin', 'orca-tasks')}' 'send' '${task.id}' '--to' 'Orca' '--type' 'handoff' '--chat' 'new' '--by' 'panel' '--note' 'Bob'\\''s numbers' '--keep-state'`)
  assert.deepEqual(terminals.closed, ['term-1'], 'the terminal is closed again')
  assert.deepEqual([handoff.bot, handoff.chat_id, handoff.message_id], ['Orca', '0bb66c0f-54fa-442a-bc6a-7bba13627dc0', 'msg_7'])
  assert.equal(sent.handoffs.length, 1)
  const listed = await t.worker.request('tasks.list')
  assert.deepEqual(listed.bots[task.id], { state: 'working', reply: 'On it.' })
  t.orcaCli.setState('done')
  const status = await t.worker.request('tasks.botStatus', { id: task.id })
  assert.equal(status.status?.state, 'done')
  await assert.rejects(t.worker.request('tasks.send', { id: task.id, bot: 'Nobody', chat: 'new', by: 'panel' }))
  assert.equal(terminals.created.length, 1, 'an unknown bot opens no terminal')
  const back = await t.worker.request('tasks.takeBack', { id: task.id })
  assert.ok(back.task.handoffs[0].returned_at)
  assert.deepEqual((await t.worker.request('tasks.list')).bots, {})
  await t.stop()
})

test('send options reach orca-tasks send, the terminal waits for the new status, and the choices are remembered per project', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const terminals = sendTerminals(home, 'ok')
  const t = await start({ home, installCli: true, results: terminals.results })
  const { task } = await t.worker.request('tasks.add', { text: 'Check the invoices @online-store' })
  const { task: other } = await t.worker.request('tasks.add', { text: 'Elsewhere' })
  const first = await t.worker.request('tasks.bots', { id: task.id })
  assert.deepEqual([first.last, first.lastChat], [null, null])
  await assert.rejects(t.worker.request('tasks.send', { id: task.id, bot: 'Orca', chat: 'last', by: 'panel' }), /not been in a bot chat/)
  await assert.rejects(t.worker.request('tasks.send', { id: task.id, bot: 'Orca', type: 'status', chat: 'new', by: 'panel' }), /cannot start a new chat/)
  assert.equal(terminals.created.length, 0)

  const { task: sent } = await t.worker.request('tasks.send', { id: task.id, bot: 'Orca', type: 'question', chat: 'home', note: 'Check progress', notes: false, state: 'pending', by: 'board' })
  assert.match(terminals.created[0].command ?? '', /'--type' 'question' '--chat' 'home' '--by' 'board' '--note' 'Check progress' '--no-notes' '--state' 'pending'$/)
  assert.deepEqual([sent.state, sent.status, sent.waiting_on], ['pending', 'hold', 'Orca'], 'the answer has the new status')
  assert.deepEqual(terminals.closed, ['term-1'])

  const again = await t.worker.request('tasks.bots', { id: task.id })
  assert.deepEqual(again.last, { bot: 'Orca', type: 'question', chat: 'home', notes: false, state: 'pending', keepState: false, chatChosen: true })
  assert.equal(again.lastChat, '0bb66c0f-54fa-442a-bc6a-7bba13627dc0')
  assert.equal((await t.worker.request('tasks.bots', { id: other.id })).last, null, 'another project has its own choices')

  // Deleting the remembered status drops it from the remembered choices.
  const { statuses } = await t.worker.request('tasks.statuses', { op: 'add', name: 'Blocked', kind: 'hold' })
  assert.ok(statuses.some((st) => st.id === 'blocked'))
  await t.worker.request('tasks.statuses', { op: 'remove', id: 'pending' })
  assert.equal((await t.worker.request('tasks.list')).tasks.find((x) => x.id === task.id)?.state, 'blocked')
  assert.equal((await t.worker.request('tasks.bots', { id: task.id })).last?.state, null)
  assert.equal((await t.worker.request('tasks.bots', { id: task.id })).last?.keepState, false, 'a deleted status is not a choice to leave it: the form starts at In Progress')

  // "Leave the status as it is" is remembered as a choice, and goes to the CLI as --keep-state.
  await t.worker.request('tasks.send', { id: task.id, bot: 'Orca', type: 'handoff', chat: 'home', notes: true, state: null, by: 'panel' })
  assert.match(terminals.created.at(-1)?.command ?? '', /'--keep-state'$/)
  assert.deepEqual((await t.worker.request('tasks.bots', { id: task.id })).last, { bot: 'Orca', type: 'handoff', chat: 'home', notes: true, state: null, keepState: true, chatChosen: true })

  // A new chat chosen now is kept; one kept by 0.5.1 or earlier starts at the Home Chat once.
  await t.worker.request('tasks.send', { id: task.id, bot: 'Orca', type: 'handoff', chat: 'new', notes: true, state: null, by: 'panel' })
  assert.equal((await t.worker.request('tasks.bots', { id: task.id })).last?.chat, 'new')
  const prefsFile = join(t.home, 'send-prefs.json')
  const prefs = JSON.parse(await readFile(prefsFile, 'utf8'))
  prefs.projects['online-store'] = { bot: 'Orca', type: 'handoff', chat: 'new', notes: true, state: null, keepState: true }
  await writeFile(prefsFile, JSON.stringify(prefs), 'utf8')
  assert.equal((await t.worker.request('tasks.bots', { id: task.id })).last?.chat, 'home', 'a new chat from before 0.6.0 starts at Home')
  await t.worker.request('tasks.send', { id: task.id, bot: 'Orca', type: 'handoff', chat: 'new', notes: true, state: null, by: 'panel' })
  assert.equal((await t.worker.request('tasks.bots', { id: task.id })).last?.chat, 'new', 'chosen again after that: kept')
  await t.stop()
})

test('send to a bot: what orca-tasks send printed as an error reaches the panel', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const terminals = sendTerminals(home, 'fail')
  const t = await start({ home, installCli: true, results: terminals.results })
  const { task } = await t.worker.request('tasks.add', { text: 'Check the invoices' })
  await assert.rejects(t.worker.request('tasks.send', { id: task.id, bot: 'Orca', chat: 'home', by: 'board' }), /no_active_sender_terminal/)
  assert.deepEqual(terminals.closed, ['term-1'])
  assert.equal((await t.worker.request('tasks.list')).tasks[0].handoffs.length, 0)
  await t.stop()
})

test('reminders: none for what was already due, one when a task comes due, never twice', async () => {
  let clock = new Date(2026, 10, 23, 9, 0)
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const store = new TaskStore({ home, now: () => clock })
  await store.add({ title: 'Already late', due: '2026-11-20' })
  const t = await start({ home, now: () => clock, settings: { reminderTime: '08:00' } })
  assert.equal(t.host.callsOf('notifications.show').length, 0, 'the first look sends nothing')
  await t.worker.request('tasks.add', { text: 'Call Alice due:today@10:30' })
  await t.worker.request('tasks.add', { text: 'Tomorrow thing due:tomorrow' })
  await t.handle.tick()
  assert.equal(t.host.callsOf('notifications.show').length, 0, 'not due yet')
  clock = new Date(2026, 10, 23, 10, 31)
  await t.handle.tick()
  assert.deepEqual(t.host.callsOf('notifications.show'), [{ title: 'Due: Call Alice', body: 'Today 10:30' }])
  await t.handle.tick()
  assert.equal(t.host.callsOf('notifications.show').length, 1, 'never twice')
  clock = new Date(2026, 10, 24, 8, 1)
  await t.handle.tick()
  assert.deepEqual(t.host.callsOf('notifications.show').at(-1), { title: 'Due: Tomorrow thing', body: 'Today' }, 'a task without a time at the reminder time')
  await t.stop()
})

test('reminders can be turned off', async () => {
  let clock = new Date(2026, 10, 23, 9, 0)
  const t = await start({ now: () => clock, settings: { dueReminders: false } })
  await t.worker.request('tasks.add', { text: 'Call Alice due:today@10:30' })
  clock = new Date(2026, 10, 23, 11, 0)
  await t.handle.tick()
  assert.equal(t.host.callsOf('notifications.show').length, 0)
  await t.stop()
})

test('start reminders: "Ready to start" on the start day, once, kept over a restart; their own switch', async () => {
  let clock = new Date(2026, 11, 7, 8, 0)
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const t = await start({ home, now: () => clock })
  await t.worker.request('tasks.add', { text: 'Plan the offsite start:today due:fri @ops' })
  await t.worker.request('tasks.add', { text: 'Order a laptop start:tomorrow@13:30' })
  await t.worker.request('tasks.add', { text: 'Waiting one start:today' , hold: true })
  await t.handle.tick()
  assert.equal(t.host.callsOf('notifications.show').length, 0, 'not before the reminder time')
  clock = new Date(2026, 11, 7, 9, 0)
  await t.handle.tick()
  assert.deepEqual(t.host.callsOf('notifications.show'), [{ title: 'Ready to start: Plan the offsite', body: 'Today · due 2026-12-11 · ops' }], 'none for the task on hold')
  await t.handle.tick()
  assert.equal(t.host.callsOf('notifications.show').length, 1, 'never twice')
  const kept = JSON.parse(await readFile(join(home, 'reminders.json'), 'utf8'))
  assert.equal(Object.values(kept.started).includes('2026-12-07'), true)
  await t.worker.deactivate()

  // After a restart: nothing again for today; tomorrow's at its time.
  const again = await start({ home, now: () => clock })
  await again.handle.tick()
  assert.equal(again.host.callsOf('notifications.show').length, 0)
  clock = new Date(2026, 11, 8, 13, 30)
  await again.handle.tick()
  assert.deepEqual(again.host.callsOf('notifications.show'), [{ title: 'Ready to start: Order a laptop', body: 'Today 13:30' }])
  // The switch: read, off, and nothing more is sent.
  assert.deepEqual(await again.worker.request('tasks.reminders', {}), { start: true })
  assert.deepEqual(await again.worker.request('tasks.reminders', { start: false }), { start: false })
  await again.worker.request('tasks.add', { text: 'Later one start:today' })
  clock = new Date(2026, 11, 8, 14, 0)
  await again.handle.tick()
  assert.equal(again.host.callsOf('notifications.show').length, 1)
  await again.stop()
})

test('quick triage: the menu\'s changes go through tasks.update; the list and the start reminder follow', async () => {
  let clock = new Date(2026, 11, 30, 10, 0)
  const t = await start({ now: () => clock })
  const { task } = await t.worker.request('tasks.add', { text: 'Check the backups' })
  // What the menu sends for 1, S 1 and D M from Wed 2026-12-30: the same request as the details pane.
  const referenceDay = '2026-12-30'
  const day = (key: string) => dayChoices(referenceDay).find((c) => c.key === key)!.day
  await t.worker.request('tasks.update', { id: task.id, patch: { priority: 'urgent' } })
  await t.worker.request('tasks.update', { id: task.id, patch: datePatch('start', day('1'), task) })
  await t.worker.request('tasks.update', { id: task.id, patch: datePatch('due', day('m'), task) })
  const { tasks } = await t.worker.request('tasks.list')
  const saved = tasks.find((x) => x.id === task.id)!
  assert.deepEqual([saved.priority, saved.start, saved.due], ['urgent', '2026-12-31', '2027-01-04'])
  // Refused like any edit: a due day before the start.
  await assert.rejects(t.worker.request('tasks.update', { id: task.id, patch: datePatch('due', referenceDay, saved) }), /after the due day/)
  await t.handle.tick()
  clock = new Date(2026, 11, 31, 9, 0)
  await t.handle.tick()
  assert.deepEqual(t.host.callsOf('notifications.show'), [{ title: 'Ready to start: Check the backups', body: 'Today · due 2027-01-04' }])
  await t.stop()
})

test('quick add with start: the view gives its due day unless the start comes after it', async () => {
  const clock = new Date(2026, 11, 7, 10, 0)
  const t = await start({ now: () => clock })
  const { task } = await t.worker.request('tasks.add', { text: 'Plan the offsite start:fri', view: 'upcoming' })
  assert.deepEqual([task.start, task.due], ['2026-12-11', null], 'after tomorrow: no due day, under Upcoming by its start')
  const today = await t.worker.request('tasks.add', { text: 'Read the brief start:today', view: 'today' })
  assert.deepEqual([today.task.start, today.task.due], ['2026-12-07', '2026-12-07'], 'stays in the view it was typed in')
  const tomorrow = await t.worker.request('tasks.add', { text: 'Book the room start:tomorrow', view: 'upcoming' })
  assert.deepEqual([tomorrow.task.start, tomorrow.task.due], ['2026-12-08', '2026-12-08'])
  const plain = await t.worker.request('tasks.add', { text: 'Plain', view: 'upcoming' })
  assert.equal(plain.task.due, '2026-12-08')
  await assert.rejects(t.worker.request('tasks.add', { text: 'Backwards start:fri due:wed' }), /after the due day/)
  await assert.rejects(t.worker.request('tasks.update', { id: task.id, patch: { due: '2026-12-08' } }), /after the due day/)
  await t.stop()
})

test('a 0.2.0 file is brought to the current schema when the worker starts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  await writeFile(join(home, 'tasks.json'), JSON.stringify({ format: 'orca-tasks', version: 1, revision: 3, updated_at: '2026-11-22T00:00:00.000Z', tasks: [{ id: 't-old00001', title: 'Old', notes: '', created_at: '2026-11-20T00:00:00.000Z', updated_at: '2026-11-20T00:00:00.000Z', due: null, priority: 'none', project: null, tags: [], source: null, done_at: null }] }), 'utf8')
  const t = await start({ home })
  const file = JSON.parse(await readFile(join(home, 'tasks.json'), 'utf8'))
  assert.deepEqual([file.schema, file.version, file.tasks[0].due_time, file.tasks[0].handoffs, file.tasks[0].state, file.tasks[0].status], [3, 1, null, [], 'todo', 'open'])
  assert.deepEqual((await t.worker.request('tasks.list')).statuses.map((s) => s.name), ['To Do', 'In Progress', 'Pending', 'Done', 'Cancelled'])
  await t.stop()
})

test('the Board button opens a board file in the focused workspace, and never writes one', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orca-tasks-ws-'))
  const context = { workspaceId: 'w-main', branch: 'main', displayName: 'main', terminals: [] }
  const list = { workspaces: [{ id: 'w-main', kind: 'folder', name: 'main', projectId: 'p-web', path: folder, branch: null, hostId: 'local' }], truncated: false }
  const t = await start({ results: { 'workspace.readContext': context, 'workspace.list': list, 'editor.open': { opened: true } } })
  const without = await t.worker.request('tasks.openBoard')
  assert.equal(without.opened, false)
  assert.match(without.reason ?? '', /Open Handoff Board/)
  assert.deepEqual(await readdir(folder), [], 'nothing is written into the workspace')
  // The name suggested up to 1.2.2 comes before other board files, whatever their order.
  await writeFile(join(folder, '2025.agenttasks'), '', 'utf8')
  await writeFile(join(folder, OLD_BOARD_FILE), '', 'utf8')
  assert.deepEqual(await t.worker.request('tasks.openBoard'), { opened: true })
  assert.deepEqual(t.host.callsOf('editor.open').at(-1), { workspaceId: 'w-main', path: OLD_BOARD_FILE })
  await writeFile(join(folder, BOARD_FILE), '', 'utf8')
  assert.deepEqual(await t.worker.request('tasks.openBoard'), { opened: true })
  assert.deepEqual(t.host.callsOf('editor.open').at(-1), { workspaceId: 'w-main', path: BOARD_FILE })
  await t.stop()
  await rm(folder, { recursive: true, force: true })
})

test('the board in the floating workspace: shown when Orca can; the first-time step without a board there; the main area as before', async () => {
  const floatingFolder = await mkdtemp(join(tmpdir(), 'orca-tasks-floating-'))
  const folder = await mkdtemp(join(tmpdir(), 'orca-tasks-ws-'))
  await writeFile(join(folder, BOARD_FILE), '', 'utf8')
  let floatingOn = true
  const t = await start({
    floatingFolder,
    results: {
      'workspace.readContext': { workspaceId: 'w-main', branch: 'main', displayName: 'main', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'w-main', kind: 'folder', name: 'main', projectId: 'p-web', path: folder, branch: null, hostId: 'local' }], truncated: false },
      'editor.open': { opened: true },
      // As Orca answers: the action runs while the floating workspace is switched on and closed.
      'commands.run': () => {
        if (!floatingOn) throw hostError('action_unavailable', 'floatingWorkspace.maximize cannot run in this view.')
        return { ran: true }
      }
    }
  })
  // No board there yet: shown, with the one step.
  const first = await t.worker.request('tasks.openBoardFloating')
  assert.deepEqual([first.opened, first.floating], [true, []])
  assert.match(first.message, /No board there yet\. In the floating workspace, press \+ and choose Open Handoff Board\. It stays there\./)
  assert.deepEqual(t.host.callsOf('commands.run'), [{ action: 'floatingWorkspace.maximize' }])
  assert.equal(t.host.callsOf('editor.open').length, 0, 'nothing opens in the main area')
  // A board there (as Orca's + makes it): shown, and said to be there; never a path.
  await writeFile(join(floatingFolder, 'untitled.agenttasks'), '', 'utf8')
  await writeFile(join(floatingFolder, 'notes.md'), '', 'utf8')
  const again = await t.worker.request('tasks.openBoardFloating')
  assert.deepEqual([again.opened, again.floating], [true, ['untitled.agenttasks']])
  assert.match(again.message, /The board is one of its tabs\./)
  assert.ok(!again.message.includes(floatingFolder))
  assert.deepEqual(await t.worker.request('tasks.boardPlaces'), { floating: ['untitled.agenttasks'] })
  assert.match(String(await t.worker.command('agent-tasks.openBoardFloating')), /floating workspace, full window/)
  // Switched off, or open already: Orca refuses, and it says so.
  floatingOn = false
  const refused = await t.worker.request('tasks.openBoardFloating')
  assert.equal(refused.opened, false)
  assert.match(refused.message, /did not open the floating workspace/)
  // The main area: the board file of the focused workspace, as before.
  assert.deepEqual(await t.worker.request('tasks.openBoard'), { opened: true })
  assert.equal(await t.worker.command('agent-tasks.openBoard'), 'Opened the Handoff Board.')
  assert.deepEqual(t.host.callsOf('editor.open').at(-1), { workspaceId: 'w-main', path: BOARD_FILE })
  await t.stop()
  await rm(folder, { recursive: true, force: true })
  await rm(floatingFolder, { recursive: true, force: true })
})

test('the floating workspace in a folder Orca was told to use elsewhere: unknown, so the step is given without claiming none', async () => {
  const t = await start({ floatingFolder: join(tmpdir(), 'orca-tasks-no-such-folder'), results: { 'commands.run': { ran: true } } })
  const answer = await t.worker.request('tasks.openBoardFloating')
  assert.equal(answer.floating, null)
  assert.ok(!answer.message.includes('No board there yet'))
  assert.match(answer.message, /press \+ and choose Open Handoff Board/)
  await t.stop()
})

test('a handoff whose chat was not known yet gets it on the next look', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const store = new TaskStore({ home, now: () => NOW })
  const { task } = await store.add({ title: 'Late chat' })
  await store.recordHandoff(task.id, { bot: 'Orca', bot_id: 'b1', type: 'handoff', chat: 'new', chat_id: null, message_id: 'msg_1', subject: 'Late chat', sent_at: NOW.toISOString(), by: 'cli', returned_at: null })
  const t = await start({ home })
  const listed = await t.worker.request('tasks.list')
  assert.equal(listed.tasks[0].handoffs[0].chat_id, '9a72617b-1ce3-4f05-b5c3-65f7a1e75f6f')
  assert.deepEqual(listed.bots[task.id], { state: 'working', reply: 'On it.' })
  await t.stop()
})

test('dragging reaches the file through tasks.move, and the sidebar and the board keep what they show', async () => {
  const t = await start()
  const { task: a } = await t.worker.request('tasks.add', { text: 'First' })
  const { task: b } = await t.worker.request('tasks.add', { text: 'Second' })
  const { task: moved } = await t.worker.request('tasks.move', { id: b.id, state: 'pending', order: [b.id] })
  assert.deepEqual([moved.state, moved.status, moved.rank], ['pending', 'hold', 1])
  await t.worker.request('tasks.move', { id: a.id, state: 'pending', order: [a.id, b.id] })
  const listed = (await t.worker.request('tasks.list')).tasks
  assert.deepEqual(listed.map((x) => [x.title, x.state, x.rank]), [['First', 'pending', 1], ['Second', 'pending', 2]])

  assert.deepEqual(await t.worker.request('tasks.uiState', { surface: 'sidebar' }), { state: null })
  await t.worker.request('tasks.uiState', { surface: 'sidebar', set: { closed: { done: false }, filter: 'today' } })
  assert.deepEqual((await t.worker.request('tasks.uiState', { surface: 'sidebar' })).state, { closed: { done: false }, filter: 'today' })
  assert.equal((await t.worker.request('tasks.uiState', { surface: 'board' })).state, null, 'each surface has its own')
  await t.stop()
})

test('send to a bot: every chat and Then choice with an empty instruction, as the 0.4.3 panel sends it, goes out', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const terminals = sendTerminals(home, 'ok')
  const t = await start({ home, installCli: true, results: terminals.results })
  const { task } = await t.worker.request('tasks.add', { text: 'Check the invoices' })
  const cli = `'${join(home, 'bin', 'orca-tasks')}'`
  let sends = 0
  for (const chat of ['new', 'home', 'last'] as const) {
    for (const state of ['', 'in-progress', 'pending', 'todo']) {
      for (const note of ['', 'Check progress']) {
        const input = botSendInput(task.id, { bot: 'Orca', type: 'handoff', chat, note, notes: note === '', state }, 'panel')
        await t.worker.request('tasks.send', input)
        sends += 1
        const command = terminals.created.at(-1)?.command ?? ''
        const expected = `${cli} 'send' '${task.id}' '--to' 'Orca' '--type' 'handoff' '--chat' '${chat}' '--by' 'panel'${note ? ` '--note' '${note}'` : ''}${note === '' ? '' : ` '--no-notes'`}${state ? ` '--state' '${state}'` : ` '--keep-state'`}`
        assert.equal(command, expected)
      }
    }
  }
  assert.equal(terminals.created.length, sends)
  assert.equal(terminals.closed.length, sends, 'every send terminal is closed again')
  await t.stop()
})

test('send to a bot: a bad request names the field', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const terminals = sendTerminals(home, 'ok')
  const t = await start({ home, installCli: true, results: terminals.results })
  const { task } = await t.worker.request('tasks.add', { text: 'Check the invoices' })
  await assert.rejects(t.worker.request('tasks.send', { id: task.id, bot: 'Orca', chat: 'elsewhere' as never }), /^Error: Chat: must be a new chat/)
  await assert.rejects(t.worker.request('tasks.send', { id: task.id, bot: 'Orca', chat: 'home', state: 'reviewing' }), /^Error: Then: there is no status reviewing/)
  await assert.rejects(t.worker.request('tasks.send', { id: task.id, bot: 'Nobody', chat: 'home' }), /^Error: Send to: Orca has no bot named Nobody/)
  assert.equal(terminals.created.length, 0)
  await t.stop()
})

/** Orca's workspace.create and workspace.list as a project send uses them. */
function projectHost() {
  const created: Record<string, unknown>[] = []
  const opened: string[] = []
  let state = 'working'
  return {
    created,
    opened,
    setState: (s: string) => (state = s),
    results: {
      'workspace.create': (params: Record<string, unknown>) => {
        created.push(params)
        return { workspaceId: 'w-new', terminalId: 'term-agent' }
      },
      'workspace.list': (params?: { includeStatus?: boolean }) => ({
        workspaces: [
          ...WORKSPACES.workspaces,
          { id: 'w-new', kind: 'worktree', name: 'fix-the-login-bug', projectId: 'p-web', path: '/Users/me/web-wt/fix', branch: 'fix', hostId: 'local', ...(params?.includeStatus ? { status: { state, unread: state === 'done', terminalCount: 1, lastActivityAt: 7 } } : {}) }
        ],
        truncated: false
      }),
      'workspace.open': (params: { workspaceId: string }) => {
        opened.push(params.workspaceId)
        return { opened: true }
      }
    }
  }
}

test('send to the project: a new workspace with the agent and the task as its prompt, recorded, with its status and a way to open it', async () => {
  const orcaHost = projectHost()
  const t = await start({ installCli: true, results: orcaHost.results })
  const { task } = await t.worker.request('tasks.add', { text: 'Fix the login bug @online-store' })
  const { task: loose } = await t.worker.request('tasks.add', { text: 'Somewhere else @not-orca' })
  assert.equal(orcaHost.created.length, 0, 'nothing starts until the button is pressed')

  const offer = await t.worker.request('tasks.projectOffer', { id: task.id })
  assert.deepEqual([offer.project, offer.error, offer.access, offer.agents, offer.last], ['online-store', null, null, ['claude', 'codex'], null])
  assert.deepEqual(offer.place, { mode: 'worktree', bases: ['main', 'dev'], base: 'dev', basesRead: false, checkout: 'main', unavailable: null }, 'git cannot read it: main and dev, unchecked')
  assert.match((await t.worker.request('tasks.projectOffer', { id: loose.id })).error ?? '', /not one of your Orca projects/)

  const { task: sent, workspace } = await t.worker.request('tasks.sendToProject', { id: task.id, agent: 'codex', note: 'Write a test first', notes: true, state: 'in-progress', open: false, by: 'board' })
  assert.equal(orcaHost.created.length, 1)
  const [params] = orcaHost.created
  assert.deepEqual([params.projectId, params.hostId, params.name, params.agent, params.open], ['p-web', 'local', `fix-the-login-bug-${task.id.slice(2, 6)}`, 'codex', false])
  assert.match(String(params.prompt), /Write a test first\n\nTask: Fix the login bug\n/)
  assert.deepEqual([workspace.workspace_id, workspace.terminal_id, workspace.agent, workspace.by, workspace.project], ['w-new', 'term-agent', 'codex', 'board', 'online-store'])
  assert.deepEqual([sent.state, sent.workspaces?.length], ['in-progress', 1])

  const listed = await t.worker.request('tasks.list')
  assert.deepEqual(listed.workspaces?.[task.id], { state: 'working', unread: false, lastActivityAt: 7 })
  orcaHost.setState('done')
  assert.deepEqual((await t.worker.request('tasks.workspaceStatus', { id: task.id })).status, { state: 'done', unread: true, lastActivityAt: 7 })
  assert.deepEqual(await t.worker.request('tasks.openWorkspace', { id: task.id }), { opened: true, workspace: `fix-the-login-bug-${task.id.slice(2, 6)}` })
  assert.deepEqual(orcaHost.opened, ['w-new'])
  assert.deepEqual((await t.worker.request('tasks.projectOffer', { id: task.id })).last, { agent: 'codex', notes: true, state: 'in-progress', keepState: false, open: false, mode: 'worktree', base: null }, 'the choices are remembered per project')

  await assert.rejects(t.worker.request('tasks.sendToProject', { id: loose.id }), /^Error: Project: /)
  await assert.rejects(t.worker.request('tasks.sendToProject', { id: task.id, agent: 'gemini' as never }), /^Error: Agent: must be claude or codex/)
  assert.equal(orcaHost.created.length, 1)
  await t.stop()
})

/** `git` as a project's checkout answers it: its branches and `git status`. */
function fakeGit(options: { heads?: string[]; remote?: string[]; originHead?: string | null; dirty?: string[] } = {}) {
  const calls: { cwd: string; args: string[] }[] = []
  const run: RunGit = async (cwd, args) => {
    calls.push({ cwd, args: [...args] })
    if (args[0] === 'for-each-ref') {
      const head = options.originHead ? [`refs/remotes/origin/HEAD refs/remotes/origin/${options.originHead}`] : []
      return { code: 0, stdout: [...(options.heads ?? ['main', 'dev']).map((b) => `refs/heads/${b} `), ...(options.remote ?? []).map((b) => `refs/remotes/origin/${b} `), ...head].join('\n'), stderr: '' }
    }
    if (args[0] === 'status') return { code: 0, stdout: (options.dirty ?? []).map((f) => ` M ${f}`).join('\n'), stderr: '' }
    return { code: 1, stdout: '', stderr: 'unexpected' }
  }
  return { calls, run }
}

test('send to the project in place: the agent starts in the project\'s own checkout, told to start a new branch off the base; remembered per project', async () => {
  const orcaHost = projectHost()
  const launched: Record<string, unknown>[] = []
  const git = fakeGit({ heads: ['main', 'dev'], originHead: 'main' })
  const t = await start({ installCli: true, runGit: git.run, results: { ...orcaHost.results, 'agent.launch': (params: Record<string, unknown>) => (launched.push(params), { terminalId: 'term-in-place' }) } })
  const { task } = await t.worker.request('tasks.add', { text: 'Fix the login bug @online-store' })
  const branch = `fix-the-login-bug-${task.id.slice(2, 6)}`

  const offer = await t.worker.request('tasks.projectOffer', { id: task.id })
  assert.deepEqual(offer.place, { mode: 'worktree', bases: ['main', 'dev'], base: 'dev', basesRead: true, checkout: 'main', unavailable: null }, 'dev first when it exists')
  assert.deepEqual(git.calls[0], { cwd: '/Users/me/online-store', args: ['for-each-ref', '--format=%(refname) %(symref)', 'refs/heads', 'refs/remotes/origin'] })

  const { task: sent, workspace } = await t.worker.request('tasks.sendToProject', { id: task.id, agent: 'claude', notes: true, state: 'in-progress', open: true, by: 'board', mode: 'branch', base: 'main' })
  assert.equal(orcaHost.created.length, 0, 'no new worktree')
  assert.equal(launched.length, 1)
  assert.deepEqual([launched[0].workspaceId, launched[0].agent], ['w-main', 'claude'], "the project's own checkout")
  const prompt = String(launched[0].prompt)
  assert.match(prompt, /^Your owner sent you this task from Handoff Board \(their task list in Orca\)\. Work on it in online-store's own checkout \(this workspace\) on a new branch, not in a new worktree\./)
  assert.match(prompt, /git status --porcelain --untracked-files=no\. If it prints anything, the checkout has uncommitted changes: stop, do not stash, reset, check out or discard anything/)
  assert.match(prompt, new RegExp(`git switch main, then git pull --ff-only[^\n]*\n3\. git switch -c ${branch}, and do all the work and commits on ${branch}\.`))
  assert.deepEqual(orcaHost.opened, ['w-main'], 'Show it in Orca shows the checkout')
  assert.deepEqual([workspace.mode, workspace.branch, workspace.base, workspace.workspace_id, workspace.workspace_name, workspace.terminal_id], ['branch', branch, 'main', 'w-main', 'main', 'term-in-place'])
  assert.deepEqual([sent.state, sent.workspaces?.length], ['in-progress', 1])
  assert.ok(git.calls.some((c) => c.args[0] === 'status'), 'the checkout was checked for uncommitted changes first')
  const again = await t.worker.request('tasks.projectOffer', { id: task.id })
  assert.deepEqual([again.last?.mode, again.last?.base, again.place?.mode, again.place?.base], ['branch', 'main', 'branch', 'main'], 'the next send starts where this one was')

  await assert.rejects(t.worker.request('tasks.sendToProject', { id: task.id, mode: 'branch', base: 'release' }), /^Error: Base branch: online-store has no release branch; it has main and dev/)
  assert.equal(launched.length, 1)
  await t.stop()
})

test('send to the project in place: a branch name taken gets -2; uncommitted changes, no checkout or no main or dev refuse it before any agent starts', async () => {
  const launched: Record<string, unknown>[] = []
  const results = { ...projectHost().results, 'agent.launch': (params: Record<string, unknown>) => (launched.push(params), { terminalId: 'term-in-place' }) }
  const add = async (t: Awaited<ReturnType<typeof start>>, text: string) => (await t.worker.request('tasks.add', { text })).task

  const heads = ['main', 'dev']
  const taken = await start({ runGit: fakeGit({ heads }).run, results })
  const task = await add(taken, 'Fix the login bug @online-store')
  const name = `fix-the-login-bug-${task.id.slice(2, 6)}`
  heads.push(name)
  const { workspace } = await taken.worker.request('tasks.sendToProject', { id: task.id, mode: 'branch' })
  assert.deepEqual([workspace.branch, workspace.base], [`${name}-2`, 'dev'], 'the base when none is asked: dev')
  await taken.stop()

  const dirty = await start({ runGit: fakeGit({ dirty: ['src/app.ts', 'README.md'] }).run, results })
  const one = await add(dirty, 'Tidy the styles @online-store')
  await assert.rejects(dirty.worker.request('tasks.sendToProject', { id: one.id, mode: 'branch' }), /^Error: online-store's checkout has uncommitted changes \(src\/app\.ts, README\.md\)\. Commit or stash them yourself first, or send the task in a new worktree\./)
  assert.equal((await dirty.worker.request('tasks.list')).tasks.find((x) => x.id === one.id)?.workspaces?.length ?? 0, 0)
  await dirty.stop()

  const noMain = await start({ runGit: fakeGit({ heads: ['trunk'] }).run, results })
  const two = await add(noMain, 'Tidy the styles @online-store')
  assert.deepEqual((await noMain.worker.request('tasks.projectOffer', { id: two.id })).place, { mode: 'worktree', bases: [], base: '', basesRead: true, checkout: 'main', unavailable: 'online-store has no main or dev branch' })
  await assert.rejects(noMain.worker.request('tasks.sendToProject', { id: two.id, mode: 'branch' }), /^Error: Base branch: online-store has no main or dev branch/)
  await noMain.stop()

  const elsewhere = await start({ runGit: fakeGit().run, results })
  const three = await add(elsewhere, 'Load the sample data @data-pipeline')
  assert.equal((await elsewhere.worker.request('tasks.projectOffer', { id: three.id })).place?.checkout, null, 'Orca lists no workspace at data-pipeline\'s folder')
  await assert.rejects(elsewhere.worker.request('tasks.sendToProject', { id: three.id, mode: 'branch' }), /^Error: Orca has no workspace for data-pipeline's own checkout \(\/Users\/me\/data-pipeline\)/)
  await elsewhere.stop()
  assert.equal(launched.length, 1, 'no agent started for any of the refused ones')
})

test('send to the project in place: no mode sent takes the one chosen last; an agent at work in the checkout refuses it; the checkout is found however its path is spelled', async () => {
  let state = 'done'
  const launched: Record<string, unknown>[] = []
  const results = {
    'project.list': { projects: [{ ...PROJECTS.projects[0], path: '/Users/me/online-store/' }], truncated: false },
    'workspace.list': () => ({ workspaces: [{ ...WORKSPACES.workspaces[1], status: { state, unread: false, terminalCount: 1, lastActivityAt: 3 } }], truncated: false }),
    'workspace.create': () => ({ workspaceId: 'w-new' }),
    'agent.launch': (params: Record<string, unknown>) => (launched.push(params), { terminalId: 'term-in-place' })
  }
  const t = await start({ runGit: fakeGit().run, results })
  const { task } = await t.worker.request('tasks.add', { text: 'Fix the login bug @online-store' })
  assert.equal((await t.worker.request('tasks.projectOffer', { id: task.id })).place?.checkout, 'main', 'a trailing slash on the project path')
  await t.worker.request('tasks.sendToProject', { id: task.id, mode: 'branch', base: 'main' })
  const { workspace } = await t.worker.request('tasks.sendToProject', { id: task.id })
  assert.deepEqual([workspace.mode, workspace.base, launched.length], ['branch', 'main', 2], 'the menu before it knew: the mode and base chosen last')
  state = 'working'
  await assert.rejects(t.worker.request('tasks.sendToProject', { id: task.id, mode: 'branch' }), /^Error: An agent is at work in online-store's checkout \(main\); let it finish, or send the task in a new worktree\./)
  assert.equal(launched.length, 2)
  await t.stop()
})

test('the send menu asks where each Git project would work on a task', async () => {
  const t = await start({ runGit: fakeGit({ heads: ['main'], remote: ['dev'] }).run })
  const { task } = await t.worker.request('tasks.add', { text: 'Fix the login bug @online-store' })
  const { places } = await t.worker.request('tasks.projectPlaces', { id: task.id })
  assert.deepEqual(places, {
    'online-store': { mode: 'worktree', bases: ['main', 'dev'], base: 'dev', basesRead: true, checkout: 'main', unavailable: null },
    'data-pipeline': { mode: 'worktree', bases: ['main', 'dev'], base: 'dev', basesRead: true, checkout: null, unavailable: "Orca has no workspace for data-pipeline's own checkout" }
  })
  await t.stop()
})

test('send to another project (the send menu): the workspace starts there, the choices are kept for that project', async () => {
  const orcaHost = projectHost()
  const t = await start({ installCli: true, results: orcaHost.results })
  const { task } = await t.worker.request('tasks.add', { text: 'Load the sample data @online-store' })
  const { task: none } = await t.worker.request('tasks.add', { text: 'Write the import script' })

  const offer = await t.worker.request('tasks.projectOffer', { id: none.id, project: 'data-pipeline' })
  assert.deepEqual([offer.project, offer.error], ['data-pipeline', null], 'a task without a project can go to any Orca project')
  assert.match((await t.worker.request('tasks.projectOffer', { id: task.id, project: 'gone' })).error ?? '', /^gone is not one of your Orca projects/)

  const { task: sent, workspace } = await t.worker.request('tasks.sendToProject', { id: task.id, agent: 'claude', notes: true, state: 'in-progress', open: false, by: 'panel', project: 'data-pipeline' })
  const [params] = orcaHost.created
  assert.equal(params.projectId, 'p-df')
  assert.match(String(params.prompt), /a new branch of data-pipeline\./)
  assert.deepEqual([workspace.project, sent.project, sent.state], ['data-pipeline', 'online-store', 'in-progress'], 'the task keeps its own project')
  assert.deepEqual((await t.worker.request('tasks.projectOffer', { id: none.id, project: 'data-pipeline' })).last?.agent, 'claude', 'kept for data-pipeline')
  assert.equal((await t.worker.request('tasks.projectOffer', { id: task.id })).last, null, 'not for the task\'s own project')
  await assert.rejects(t.worker.request('tasks.sendToProject', { id: task.id, project: 'gone' }), /^Error: Project: gone is not one of your Orca projects/)
  assert.equal(orcaHost.created.length, 1)
  await t.stop()
})

test('the page\'s back/forward diagnostics: nothing in the log unless the setting or the console switch is on', async () => {
  const t = await start()
  const before = t.worker.logs.length
  const entry = { surface: 'sidebar', view: 'list', type: 'pointerdown', button: 3, buttons: 8, pointerType: 'mouse', mods: '', target: 'row', focus: true, taken: 'stopped' }
  const off = await t.worker.request('tasks.navLog', { start: { surface: 'sidebar', views: ['list'], events: ['pointerdown'], top: true, focus: true, hostApi: '1.9', platform: 'MacIntel' }, entries: [entry] })
  assert.deepEqual([off, t.worker.logs.slice(before)], [{ logged: false }, []], 'off by default')
  assert.deepEqual(await t.worker.request('tasks.navLog', { entries: [entry], debug: true }), { logged: true })
  assert.deepEqual(t.worker.logs.slice(before), ['nav sidebar/list pointerdown button=3 buttons=8 pointer=mouse mods=none on=row focus=yes -> stopped'], 'agentTasksDebugNav(true) in the page')
  await t.stop()
})

test('the page\'s back/forward diagnostics land in the plugin log with the setting on, at most 60 lines a minute', async () => {
  let clock = new Date('2026-11-24T10:00:00.000Z')
  const t = await start({ now: () => clock, settings: { logNavigation: true } })
  const before = t.worker.logs.length
  await t.worker.request('tasks.navLog', { start: { surface: 'sidebar', views: ['list', 'details', 'statuses', 'menus'], events: ['pointerdown', 'keydown'], top: true, focus: true, hostApi: '1.9', platform: 'MacIntel' } })
  await t.worker.request('tasks.navLog', {
    entries: [
      { surface: 'sidebar', view: 'list', type: 'pointerdown', button: 3, buttons: 8, pointerType: 'mouse', mods: '', target: 'row', focus: true, taken: 'stopped' },
      { surface: 'sidebar', view: 'list', type: 'keydown', key: '[', code: 'BracketLeft', mods: 'meta', target: 'page', focus: true, taken: 'back' }
    ]
  })
  assert.deepEqual(t.worker.logs.slice(before), [
    'nav listeners attached: sidebar (views list, details, statuses, menus; top frame; focus=yes; host API 1.9; MacIntel): pointerdown, keydown',
    'nav sidebar/list pointerdown button=3 buttons=8 pointer=mouse mods=none on=row focus=yes -> stopped',
    'nav sidebar/list keydown key=[ code=BracketLeft mods=meta on=page focus=yes -> back'
  ])
  const many = Array.from({ length: 50 }, () => ({ surface: 'board', view: 'board', type: 'auxclick', button: 3, buttons: 0, mods: '', target: 'card', focus: false, taken: 'back' }))
  await t.worker.request('tasks.navLog', { entries: many })
  await t.worker.request('tasks.navLog', { entries: many, dropped: 3 })
  assert.equal(t.worker.logs.filter((l) => l.startsWith('nav board/')).length, 58, '60 a minute, with the two before')
  clock = new Date('2026-11-24T10:01:00.000Z')
  await t.worker.request('tasks.navLog', { entries: many.slice(0, 1) })
  assert.ok(t.worker.logs.includes('nav: 43 more line(s) left out in the minute before'))
  assert.equal(t.worker.logs.at(-1), 'nav board/board auxclick button=3 buttons=0 mods=none on=card focus=no -> back')
  await t.stop()
})

test('send to the project: without the new capabilities it says what to approve', async () => {
  const orcaHost = projectHost()
  const capabilities = ['settings:own', 'workspace:read', 'workspace:write', 'notifications:show', 'terminal:send', 'terminal:read']
  const t = await start({ results: orcaHost.results, capabilities })
  const { task } = await t.worker.request('tasks.add', { text: 'Fix the login bug @online-store' })
  const offer = await t.worker.request('tasks.projectOffer', { id: task.id })
  assert.match(offer.access ?? '', /workspace:create and agent:launch/)
  await assert.rejects(t.worker.request('tasks.sendToProject', { id: task.id }), /needs your OK to start workspaces and agents \(workspace:create and agent:launch\)/)
  assert.equal(orcaHost.created.length, 0)
  await t.worker.deactivate()
})

test('merge through the worker, and undo it', async () => {
  const t = await start()
  const { task: keep } = await t.worker.request('tasks.add', { text: 'Reply to Alice' })
  const { task: dup } = await t.worker.request('tasks.add', { text: 'Alice reply !high' })
  const dry = await t.worker.request('tasks.merge', { keep: keep.id, ids: [dup.id], dryRun: true })
  assert.equal(dry.keeper.priority, 'high')
  assert.equal((await t.worker.request('tasks.list')).canUndoMerge, false)
  const { keeper, merged } = await t.worker.request('tasks.merge', { keep: keep.id, ids: [dup.id], priority: 'keep', due: 'none', created: 'keep' })
  assert.deepEqual([keeper.priority, merged[0].merged_into, merged[0].state_name], ['none', keep.id, 'Cancelled'])
  assert.equal((await t.worker.request('tasks.list')).canUndoMerge, true)
  await assert.rejects(t.worker.request('tasks.merge', { keep: keep.id, ids: [] }), /^Error: Merge: choose at least one/)
  const undone = await t.worker.request('tasks.undoMerge')
  assert.equal(undone.restored[0].state, 'todo')
  assert.equal((await t.worker.request('tasks.list')).canUndoMerge, false)
  await t.stop()
})

test('Triage with AI finds duplicates in the same run: a group merged from the review is one step of its history, ⌘Z puts it back, Redo merges again; a group skipped is not suggested again; the duplicates prompt failing leaves the changes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-worker-'))
  const command = await stubAgent(home)
  const env: Record<string, string | undefined> = { ...process.env, STUB_MODE: 'echo', STUB_ANSWER: '{"suggestions":[]}' }
  const t = await start({ home, suggestAgent: { command, env, timeoutMs: 5000 } })
  const memo = (await t.worker.request('tasks.add', { text: 'Send the board memo' })).task
  const copy = (await t.worker.request('tasks.add', { text: 'Board memo to Bob !high' })).task
  await t.worker.request('tasks.add', { text: 'Reply to Alice' })
  env.STUB_DUPES = JSON.stringify({ groups: [{ ids: [memo.id, copy.id], keep: memo.id, reason: 'Both send the memo', confidence: 0.9 }] })
  const before = JSON.stringify((await t.worker.request('tasks.list')).tasks)
  const run = await t.worker.request('tasks.suggestTriage', {})
  const group = run.merges?.[0]
  assert.deepEqual([group?.key, group?.ids, group?.reason], [`merge:${memo.id}`, [memo.id, copy.id], 'Both send the memo'])
  assert.equal(JSON.stringify((await t.worker.request('tasks.list')).tasks), before, 'nothing merged')
  const item = { id: `merge:${memo.id}`, merge: { keep: memo.id, others: [copy.id], mode: 'merge' as const, due: 'earliest' as const, priority: 'highest' as const, based_on: group?.based_on ?? {} } }
  const merged = await t.worker.request('tasks.applyTriage', { run: run.run, runDate: run.run_date, items: [item], label: 'Merge into "Send the board memo"' })
  assert.deepEqual(merged.merges.map((m) => [m.row, m.keeper.priority]), [['accepted', 'high']])
  let state = await t.worker.request('tasks.triageState')
  assert.deepEqual([state.last?.review?.rows[item.id], state.last?.review?.history?.map((a) => a.label)], ['accepted', ['Merge into "Send the board memo"']])
  const back = await t.worker.request('tasks.undoTriageStep', { run: run.run })
  assert.deepEqual([back.restored.map((x) => x.id).sort(), back.review?.rows[item.id]], [[memo.id, copy.id].sort(), 'pending'])
  assert.equal(JSON.stringify((await t.worker.request('tasks.list')).tasks), before, 'both tasks back exactly')
  const redo = await t.worker.request('tasks.redoTriageStep', { run: run.run, runDate: run.run_date })
  assert.equal(redo.review?.rows[item.id], 'accepted')
  await t.worker.request('tasks.undoTriageStep', { run: run.run })
  // Skipped, then a new run: not suggested again.
  await t.worker.request('tasks.triageReview', { run: run.run, patch: { rows: { [item.id]: 'skipped' } } })
  const again = await t.worker.request('tasks.suggestTriage', {})
  assert.deepEqual(again.merges, [])
  // The duplicates answer is not JSON: the changes part still answers, with a warning.
  env.STUB_DUPES = 'I think they are the same.'
  env.STUB_ANSWER = JSON.stringify({ suggestions: [{ id: memo.id, priority: 'low', reason: 'Small', confidence: 0.6 }] })
  const half = await t.worker.request('tasks.suggestTriage', {})
  assert.deepEqual([half.suggestions.length, half.merges, half.warnings.some((w) => /^No duplicates: /.test(w))], [1, [], true])
  state = await t.worker.request('tasks.triageState')
  assert.equal(state.last?.run, half.run)
  await t.stop()
})

test('Triage with AI: one run for two presses, its batch while it runs, accept one then the rest, undo in one step; cancel, timeout and a missing Claude Code are errors with a code', async () => {
  const agentDir = await mkdtemp(join(tmpdir(), 'orca-tasks-agent-'))
  const command = await stubAgent(agentDir)
  const env: Record<string, string | undefined> = { ...process.env, STUB_MODE: 'echo', STUB_ANSWER: '{"suggestions":[]}' }
  const t = await start({ suggestAgent: { command, env, timeoutMs: 5000 } })
  const a = (await t.worker.request('tasks.add', { text: 'Write the quarterly report' })).task
  const b = (await t.worker.request('tasks.add', { text: 'Pay the hosting invoice' })).task
  env.STUB_ANSWER = JSON.stringify({ suggestions: [{ id: a.id, priority: 'high', start: '2026-11-24', reason: 'Big', confidence: 0.9 }, { id: b.id, start: '2026-11-25', reason: 'Small', confidence: 0.6 }] })
  const before = JSON.stringify((await t.worker.request('tasks.list')).tasks)
  const pending = [t.worker.request('tasks.suggestTriage', {}), t.worker.request('tasks.suggestTriage', { state: null })]
  assert.notEqual((await t.worker.request('tasks.triageState')).running, null)
  const [first, second] = await Promise.all(pending)
  assert.deepEqual(first, second, 'two presses, one run')
  assert.deepEqual([first.considered, first.status.name, first.suggestions.map((s) => s.id)], [2, 'To Do', [a.id, b.id]])
  assert.equal((await t.worker.request('tasks.triageState')).running, null)
  assert.equal(JSON.stringify((await t.worker.request('tasks.list')).tasks), before, 'nothing changed')
  const item = (s: (typeof first.suggestions)[number]) => ({ id: s.id, changes: s.changes, based_on: s.based_on })
  const one = await t.worker.request('tasks.applyTriage', { run: first.run, runDate: first.run_date, items: [item(first.suggestions[0])] })
  assert.deepEqual([one.applied[0].priority, one.applied[0].start], ['high', '2026-11-24'])
  const rest = await t.worker.request('tasks.applyTriage', { run: first.run, runDate: first.run_date, items: [item(first.suggestions[1])] })
  assert.equal(rest.applied[0].start, '2026-11-25')
  assert.equal((await t.worker.request('tasks.list')).canUndoTriage, true)
  const undo = await t.worker.request('tasks.undoTriage')
  assert.deepEqual(undo.restored.map((x) => x.id), [a.id, b.id], 'both accepts of the run, in one step')
  assert.equal((await t.worker.request('tasks.list')).canUndoTriage, false)
  const bad = await t.worker.request('tasks.applyTriage', { run: first.run, runDate: first.run_date, items: [{ id: a.id, changes: { start: 'tomorrow' } }] })
  assert.match(bad.skipped[0].reason, /start must be a day/)
  env.STUB_MODE = 'slow'
  const slow = t.worker.request('tasks.suggestTriage', {})
  setTimeout(() => void t.worker.request('tasks.cancelTriage'), 200)
  await assert.rejects(slow, /stopped before it answered/)
  // A press right after Cancel starts a run of its own.
  const slow2 = assert.rejects(t.worker.request('tasks.suggestTriage', {}), /stopped before it answered/)
  await new Promise((resolve) => setTimeout(resolve, 100))
  await t.worker.request('tasks.cancelTriage')
  env.STUB_MODE = 'echo'
  const again = await t.worker.request('tasks.suggestTriage', {})
  assert.equal(again.considered, 2, 'not the stopped run')
  await slow2
  env.STUB_MODE = 'slow'
  await t.stop()
  const t2 = await start({ suggestAgent: { command, env, timeoutMs: 300 } })
  await t2.worker.request('tasks.add', { text: 'One task' })
  await assert.rejects(t2.worker.request('tasks.suggestTriage', {}), /did not answer within 0 s/)
  await t2.stop()
  const t3 = await start({ suggestAgent: { command: join(agentDir, 'no-claude'), env } })
  await t3.worker.request('tasks.add', { text: 'One task' })
  await assert.rejects(t3.worker.request('tasks.suggestTriage', {}), /was not found/)
  await t3.stop()
  await rm(agentDir, { recursive: true, force: true })
})

test('Triage with AI comes back: the run goes on without its panel, a panel that comes back follows it (never a second run), the decisions are kept beside the run, apply and undo mark the rows', async () => {
  const agentDir = await mkdtemp(join(tmpdir(), 'orca-tasks-agent-'))
  const command = await stubAgent(agentDir)
  const count = join(agentDir, 'count')
  const env: Record<string, string | undefined> = { ...process.env, STUB_MODE: 'echo', STUB_COUNT: count, STUB_ANSWER: '{"suggestions":[]}' }
  const t = await start({ suggestAgent: { command, env, timeoutMs: 5000 } })
  const a = (await t.worker.request('tasks.add', { text: 'Write the quarterly report' })).task
  const b = (await t.worker.request('tasks.add', { text: 'Pay the hosting invoice' })).task
  env.STUB_ANSWER = JSON.stringify({ suggestions: [{ id: a.id, priority: 'high', reason: 'Big', confidence: 0.9 }, { id: b.id, priority: 'low', reason: 'Small', confidence: 0.6 }] })
  assert.deepEqual(await t.worker.request('tasks.triageState'), { running: null, last: null })
  // The panel asks, then is hidden: its request is left behind, and the run goes on.
  const left = t.worker.request('tasks.suggestTriage', { state: 'todo' })
  const going = await t.worker.request('tasks.triageState')
  assert.equal(going.running?.state, 'todo')
  assert.ok(going.running?.started)
  // The panel comes back while it goes: it follows the same run.
  const followed = await t.worker.request('tasks.awaitTriage')
  assert.deepEqual(followed, await left)
  assert.equal(await readFile(count, 'utf8'), '1', 'Claude Code ran once')
  const kept = await t.worker.request('tasks.triageState')
  assert.equal(kept.running, null)
  assert.deepEqual([kept.last?.run, kept.last?.review?.open], [followed.run, true], 'kept with its review shown, for a panel that comes back after the end')
  // Coming back after the end: join answers the run kept, and starts none.
  assert.equal((await t.worker.request('tasks.awaitTriage')).run, followed.run)
  assert.equal(await readFile(count, 'utf8'), '1')
  // The person's decisions, kept beside the run.
  const posted = t.worker.posts.filter((p) => p.event === 'tasks.triageChanged').length
  const both = await Promise.all([t.worker.request('tasks.triageReview', { run: followed.run, patch: { rows: { [b.id]: 'skipped' } } }), t.worker.request('tasks.triageReview', { run: followed.run, patch: { edits: { [a.id]: { priority: 'urgent' } } } })])
  assert.deepEqual(both[1].review?.rows, { [b.id]: 'skipped' }, 'changes made together both stay: the worker makes them one at a time')
  assert.deepEqual(both[1].review?.edits, { [a.id]: { priority: 'urgent' } })
  assert.deepEqual(await t.worker.request('tasks.triageReview', { run: 'another-run', patch: { open: false } }), { review: null }, 'only for the run kept')
  assert.ok(t.worker.posts.filter((p) => p.event === 'tasks.triageChanged').length >= posted + 2, 'every change is told to the open panels')
  await t.worker.request('tasks.applyTriage', { run: followed.run, runDate: followed.run_date, items: [{ id: a.id, changes: { priority: 'urgent' }, based_on: followed.suggestions.find((s) => s.id === a.id)?.based_on }] })
  let review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.rows[b.id], review?.edits[a.id]], ['accepted', 'skipped', { priority: 'urgent' }])
  // A second press on a row accepted already (another surface still had it open): it stays accepted.
  const again = await t.worker.request('tasks.applyTriage', { run: followed.run, runDate: followed.run_date, items: [{ id: a.id, changes: { priority: 'urgent' }, based_on: 'the task as it was before the first press' }] })
  assert.equal(again.skipped.length, 1)
  review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.failed[a.id]], ['accepted', undefined])
  await t.worker.request('tasks.undoTriage')
  review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.rows[b.id]], ['pending', 'skipped'], 'undo: the accepted row waits again; the skipped one stays skipped')
  // Close: kept closed.
  await t.worker.request('tasks.triageReview', { run: followed.run, patch: { open: false } })
  assert.equal((await t.worker.request('tasks.triageState')).last?.review?.open, false)
  assert.deepEqual((await readdir(t.home)).filter((f) => f.endsWith('.tmp')), [], 'written beside and renamed: nothing left over')
  // Cancelled: the panel hears `cancelled`, and nothing is kept.
  env.STUB_MODE = 'slow'
  const stopped = t.worker.request('tasks.suggestTriage', { state: 'todo' })
  await new Promise((resolve) => setTimeout(resolve, 150))
  await t.worker.request('tasks.cancelTriage')
  await assert.rejects(stopped, (error: unknown) => (error as { code?: string }).code === 'cancelled')
  assert.equal((await t.worker.request('tasks.triageState')).last?.run, followed.run, 'the cancelled run is not kept')
  await t.stop()
  await rm(agentDir, { recursive: true, force: true })
})

test('⌘Z on the list: a change from the status menu is kept with its task before and after, taken back and again one at a time, never over a task changed since, for every surface', async () => {
  // A clock that moves, so each change has its own updated_at.
  let tick = 0
  const t = await start({ now: () => new Date(Date.UTC(2026, 11, 1, 10, 0, (tick += 1))) })
  const a = (await t.worker.request('tasks.add', { text: 'Pay the hosting invoice' })).task
  const b = (await t.worker.request('tasks.add', { text: 'Send the slides to Ana' })).task
  const get = async (id: string) => (await t.worker.request('tasks.list')).tasks.find((x) => x.id === id)
  await t.worker.request('tasks.update', { id: a.id, patch: { priority: 'high' }, undo: 'Priority high on "Pay the hosting invoice"' })
  await t.worker.request('tasks.update', { id: b.id, patch: { start: '2026-12-07' }, undo: 'Start Mon 2026-12-07 on "Send the slides to Ana"' })
  await t.worker.request('tasks.setDone', { id: a.id, done: true, undo: 'Done on "Pay the hosting invoice"' })
  // An edit in the details (no `undo`) is not a step.
  await t.worker.request('tasks.update', { id: b.id, patch: { tags: ['slides'] } })
  // The last first.
  assert.deepEqual(await t.worker.request('tasks.stepList', { way: 'undo' }), { label: 'Done on "Pay the hosting invoice"', reason: null })
  assert.equal((await get(a.id))?.state, 'todo')
  assert.equal((await get(a.id))?.priority, 'high', 'only that step')
  // b changed after its step (the tags): left as it is, and the step is dropped.
  assert.deepEqual(await t.worker.request('tasks.stepList', { way: 'undo' }), { label: 'Start Mon 2026-12-07 on "Send the slides to Ana"', reason: 'it changed since' })
  assert.equal((await get(b.id))?.start, '2026-12-07')
  assert.deepEqual(await t.worker.request('tasks.stepList', { way: 'undo' }), { label: 'Priority high on "Pay the hosting invoice"', reason: null })
  assert.deepEqual(await get(a.id), a, 'exactly as it was added')
  assert.deepEqual(await t.worker.request('tasks.stepList', { way: 'undo' }), { label: null, reason: null }, 'nothing left')
  // ⇧⌘Z: the last taken back first.
  assert.deepEqual(await t.worker.request('tasks.stepList', { way: 'redo' }), { label: 'Priority high on "Pay the hosting invoice"', reason: null })
  assert.equal((await get(a.id))?.priority, 'high')
  assert.deepEqual(await t.worker.request('tasks.stepList', { way: 'redo' }), { label: 'Done on "Pay the hosting invoice"', reason: null })
  assert.equal((await get(a.id))?.state, 'done')
  // The notice's button names its step: when another change came first, nothing is taken.
  await t.worker.request('tasks.update', { id: b.id, patch: { priority: 'low' }, undo: 'Priority low on "Send the slides to Ana"' })
  assert.deepEqual(await t.worker.request('tasks.stepList', { way: 'undo', expect: 'Done on "Pay the hosting invoice"' }), { label: 'Done on "Pay the hosting invoice"', reason: 'other changes came after it' })
  assert.equal((await get(b.id))?.priority, 'low')
  // A ⌘Z sent with the change still going waits for it, and takes it back.
  const going = t.worker.request('tasks.update', { id: b.id, patch: { priority: 'urgent' }, undo: 'Priority urgent on "Send the slides to Ana"' })
  const back = t.worker.request('tasks.stepList', { way: 'undo' })
  await going
  assert.deepEqual(await back, { label: 'Priority urgent on "Send the slides to Ana"', reason: null })
  assert.equal((await get(b.id))?.priority, 'low')
  await t.worker.request('tasks.stepList', { way: 'undo' })
  await t.worker.request('tasks.stepList', { way: 'redo' })
  // Kept in the tasks folder: another surface, or the worker started again, reads the same.
  const kept = JSON.parse(await readFile(join(t.home, 'list-history.json'), 'utf8'))
  assert.deepEqual(kept.undo.map((s: { label: string }) => s.label), ['Priority high on "Pay the hosting invoice"', 'Done on "Pay the hosting invoice"', 'Priority low on "Send the slides to Ana"'])
  await t.stop()
})

test('⌘Z in the review: each action taken back one at a time (Accept all shown as one), redone, the history kept beside the run for every surface', async () => {
  const agentDir = await mkdtemp(join(tmpdir(), 'orca-tasks-agent-'))
  const command = await stubAgent(agentDir)
  const env: Record<string, string | undefined> = { ...process.env, STUB_MODE: 'echo', STUB_ANSWER: '{"suggestions":[]}' }
  const t = await start({ suggestAgent: { command, env, timeoutMs: 5000 } })
  const a = (await t.worker.request('tasks.add', { text: 'Send the slides to Ana' })).task
  const b = (await t.worker.request('tasks.add', { text: 'Pay the hosting invoice' })).task
  const c = (await t.worker.request('tasks.add', { text: 'test' })).task
  env.STUB_ANSWER = JSON.stringify({ suggestions: [{ id: a.id, priority: 'high', reason: 'Soon wanted', confidence: 0.7 }, { id: b.id, priority: 'low', reason: 'Small', confidence: 0.6 }, { id: c.id, delete: 'An empty test task.', reason: 'Test', confidence: 0.8 }] })
  const run = await t.worker.request('tasks.suggestTriage', { state: 'todo' })
  const before = (await t.worker.request('tasks.list')).tasks
  const item = (id: string) => ({ id, changes: run.suggestions.find((s) => s.id === id)?.changes ?? {}, based_on: run.suggestions.find((s) => s.id === id)?.based_on })
  // Accept all shown (two tasks, one action), a skip, then a delete.
  await t.worker.request('tasks.applyTriage', { run: run.run, runDate: run.run_date, items: [item(a.id), item(b.id)], label: 'Accept all shown (2 tasks)' })
  await t.worker.request('tasks.triageReview', { run: run.run, patch: { rows: { [c.id]: 'skipped' }, action: { label: 'Skip on "test"', items: [], rows: { [c.id]: { before: 'pending', after: 'skipped' } } } } })
  await t.worker.request('tasks.triageReview', { run: run.run, patch: { rows: { [c.id]: 'pending' }, action: { label: 'Restore on "test"', items: [], rows: { [c.id]: { before: 'skipped', after: 'pending' } } } } })
  await t.worker.request('tasks.applyTriage', { run: run.run, runDate: run.run_date, items: [{ id: c.id, delete: true, based_on: c.updated_at }], label: 'Delete on "test"' })
  const history = async () => (await t.worker.request('tasks.triageState')).last?.review?.history?.map((x) => x.label)
  assert.deepEqual(await history(), ['Accept all shown (2 tasks)', 'Skip on "test"', 'Restore on "test"', 'Delete on "test"'], 'kept beside the run: the sidebar, the board and the floating workspace read the same')
  // ⌘Z: the delete first; the task back exactly, at its place.
  const one = await t.worker.request('tasks.undoTriageStep', { run: run.run })
  assert.deepEqual([one.action.label, one.restored.map((x) => x.id)], ['Delete on "test"', [c.id]])
  assert.deepEqual((await t.worker.request('tasks.list')).tasks.filter((x) => x.id !== a.id && x.id !== b.id), before.filter((x) => x.id !== a.id && x.id !== b.id))
  assert.equal(one.review?.rows[c.id], 'pending')
  // Then the restore and the skip (rows only), then the batch in one step.
  assert.equal((await t.worker.request('tasks.undoTriageStep', { run: run.run })).review?.rows[c.id], 'skipped')
  assert.equal((await t.worker.request('tasks.undoTriageStep', { run: run.run })).review?.rows[c.id], 'pending')
  const batch = await t.worker.request('tasks.undoTriageStep', { run: run.run })
  assert.deepEqual(batch.restored.map((x) => x.id).sort(), [a.id, b.id].sort())
  assert.deepEqual((await t.worker.request('tasks.list')).tasks, before, 'every task as it was before the run')
  assert.deepEqual([batch.review?.rows[a.id], batch.review?.rows[b.id], batch.review?.history], ['pending', 'pending', []])
  await assert.rejects(t.worker.request('tasks.undoTriageStep', { run: run.run }), /Nothing to undo/)
  // ⇧⌘Z: the batch again as one, then the skip.
  const again = await t.worker.request('tasks.redoTriageStep', { run: run.run, runDate: run.run_date })
  assert.equal(again.action.label, 'Accept all shown (2 tasks)')
  const listed = (await t.worker.request('tasks.list')).tasks
  assert.deepEqual([listed.find((x) => x.id === a.id)?.priority, listed.find((x) => x.id === b.id)?.priority], ['high', 'low'])
  assert.equal((await t.worker.request('tasks.redoTriageStep', { run: run.run, runDate: run.run_date })).review?.rows[c.id], 'skipped')
  // A panel adds an action, never replaces the history.
  await assert.rejects(t.worker.request('tasks.triageReview', { run: run.run, patch: { history: [] } }), /only through ⌘Z/)
  // Undo last triage takes back the rest of the run and leaves nothing to step through.
  await t.worker.request('tasks.undoTriage')
  const review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.history, review?.redo], [[], []])
  assert.deepEqual((await t.worker.request('tasks.list')).tasks, before)
  await t.stop()
  await rm(agentDir, { recursive: true, force: true })
})

test('AI triage done: the panel\'s Done marks the task done, the review shows it done, undo reopens it and the row waits again', async () => {
  const agentDir = await mkdtemp(join(tmpdir(), 'orca-tasks-agent-'))
  const command = await stubAgent(agentDir)
  const env: Record<string, string | undefined> = { ...process.env, STUB_MODE: 'echo', STUB_ANSWER: '{"suggestions":[]}' }
  const t = await start({ suggestAgent: { command, env, timeoutMs: 5000 } })
  const a = (await t.worker.request('tasks.add', { text: 'Send the slides to Ana' })).task
  const b = (await t.worker.request('tasks.add', { text: 'Pay the hosting invoice' })).task
  env.STUB_ANSWER = JSON.stringify({ suggestions: [{ id: a.id, priority: 'high', reason: 'Someone waits on it', confidence: 0.7 }, { id: b.id, priority: 'low', reason: 'Small', confidence: 0.6 }] })
  const run = await t.worker.request('tasks.suggestTriage', { state: 'todo' })
  const before = (await t.worker.request('tasks.list')).tasks
  const answer = await t.worker.request('tasks.applyTriage', { run: run.run, runDate: run.run_date, items: [{ id: a.id, based_on: a.updated_at, done: true }, { id: b.id, changes: { priority: 'low' }, based_on: b.updated_at }] })
  assert.deepEqual([answer.done.map((x) => x.id), answer.applied.map((x) => x.id)], [[a.id], [b.id]])
  assert.equal((await t.worker.request('tasks.list')).tasks.find((x) => x.id === a.id)?.state, 'done')
  let review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.rows[b.id]], ['done', 'accepted'], 'kept beside the run, so coming back shows it done')
  await t.worker.request('tasks.undoTriage')
  assert.deepEqual((await t.worker.request('tasks.list')).tasks, before, 'every task back as it was')
  review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.rows[b.id]], ['pending', 'pending'])
  await t.stop()
  await rm(agentDir, { recursive: true, force: true })
})

test('AI triage delete: the panel\'s Delete removes the task, the review shows it deleted, a second press keeps it so, undo puts it back and the row waits again', async () => {
  const agentDir = await mkdtemp(join(tmpdir(), 'orca-tasks-agent-'))
  const command = await stubAgent(agentDir)
  const env: Record<string, string | undefined> = { ...process.env, STUB_MODE: 'echo', STUB_ANSWER: '{"suggestions":[]}' }
  const t = await start({ suggestAgent: { command, env, timeoutMs: 5000 } })
  const a = (await t.worker.request('tasks.add', { text: 'test' })).task
  const b = (await t.worker.request('tasks.add', { text: 'Pay the hosting invoice' })).task
  env.STUB_ANSWER = JSON.stringify({ suggestions: [{ id: a.id, delete: 'An empty test task.', reason: 'Test', confidence: 0.8 }, { id: b.id, priority: 'low', reason: 'Small', confidence: 0.6 }] })
  const run = await t.worker.request('tasks.suggestTriage', { state: 'todo' })
  assert.equal(run.suggestions.find((s) => s.id === a.id)?.delete_reason, 'An empty test task.')
  const before = (await t.worker.request('tasks.list')).tasks
  const answer = await t.worker.request('tasks.applyTriage', { run: run.run, runDate: run.run_date, items: [{ id: a.id, based_on: a.updated_at, delete: true }, { id: b.id, changes: { priority: 'low' }, based_on: b.updated_at }] })
  assert.deepEqual([answer.deleted.map((x) => x.id), answer.applied.map((x) => x.id)], [[a.id], [b.id]])
  assert.equal((await t.worker.request('tasks.list')).tasks.some((x) => x.id === a.id), false)
  let review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.rows[b.id]], ['deleted', 'accepted'])
  await t.worker.request('tasks.applyTriage', { run: run.run, runDate: run.run_date, items: [{ id: a.id, delete: true }] })
  review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.failed[a.id]], ['deleted', undefined], 'a second press keeps it deleted')
  await t.worker.request('tasks.undoTriage')
  assert.deepEqual((await t.worker.request('tasks.list')).tasks, before, 'every task back as it was, in its place')
  review = (await t.worker.request('tasks.triageState')).last?.review
  assert.deepEqual([review?.rows[a.id], review?.rows[b.id]], ['pending', 'pending'])
  await t.stop()
  await rm(agentDir, { recursive: true, force: true })
})
