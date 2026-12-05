// The sidebar and the board in a real browser, driven with real mouse input: dragging tasks to
// another status and to another place in their own, the status menu, and dragging statuses into
// order. Chrome runs headless and is driven over the DevTools protocol (Input.dispatchMouseEvent,
// the same input path a person's mouse takes, so pointer events fire as they do in Orca's frame).
// No dependencies: the page's TypeScript is served with Node's own type stripping, and the worker
// is a stand-in (test/stub-worker.ts) with demo tasks; nothing touches ~/.orca-tasks.
//
// Skipped when no Chrome is found ($CHROME_BIN, Google Chrome, chromium). `npm run test:browser`;
// with AGENT_TASKS_SHOTS=<folder> it also saves PNGs of what it sees there.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'

const SRC = dirname(dirname(fileURLToPath(import.meta.url)))

const CHROMES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].filter((p): p is string => typeof p === 'string' && p !== '')
const chromePath = CHROMES.find((p) => existsSync(p)) ?? null

/** Orca's frame variables for a light and a dark theme, for screenshots outside Orca (`?theme=`). */
const THEMES: Record<string, string> = {
  light:
    '--orca-background:#f4f4f5;--orca-foreground:#18181b;--orca-card:#ffffff;--orca-popover:#ffffff;--orca-muted:#ececee;--orca-muted-foreground:#71717a;' +
    '--orca-accent:#e4e4e7;--orca-accent-foreground:#18181b;--orca-border:#e0e0e3;--orca-input:#d9d9dd;--orca-primary:#18181b;--orca-primary-foreground:#fafafa;--orca-destructive:#dc2626;--orca-ring:#a1a1aa;',
  dark:
    '--orca-background:#141518;--orca-foreground:#e7e7ea;--orca-card:#1b1c20;--orca-popover:#1f2024;--orca-muted:#24252a;--orca-muted-foreground:#9a9aa3;' +
    '--orca-accent:#2a2b31;--orca-accent-foreground:#f4f4f5;--orca-border:#2c2d33;--orca-input:#34353c;--orca-primary:#e7e7ea;--orca-primary-foreground:#18181b;--orca-destructive:#ef4444;--orca-ring:#52525b;'
}

/** Serves src/ over HTTP: .ts as JavaScript (types stripped), and the two test pages. */
function serve(): Promise<{ server: Server; port: number }> {
  const page = (mode: 'sidebar' | 'board', theme: string | null) =>
    `<!doctype html><html lang="en" data-mode="${mode}"${theme && THEMES[theme] ? ` class="${theme}"` : ''}><head><meta charset="utf-8"><link rel="stylesheet" href="/board/board.css">` +
    `${theme && THEMES[theme] ? `<style>:root{${THEMES[theme]}}</style>` : ''}</head>` +
    `<body><div id="root"></div><script type="module" src="/board/test/stub-worker.ts"></script><script type="module" src="/board/board.ts"></script></body></html>`
  const server = createServer(async (req, res) => {
    const [url, query = ''] = (req.url ?? '/').split('?')
    try {
      if (url === '/sidebar' || url === '/board') {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end(page(url.slice(1) as 'sidebar' | 'board', new URLSearchParams(query).get('theme')))
        return
      }
      const file = join(SRC, url)
      if (!file.startsWith(SRC)) throw new Error('outside src')
      const text = await readFile(file, 'utf8')
      if (url.endsWith('.ts')) {
        res.writeHead(200, { 'content-type': 'text/javascript' })
        res.end(stripTypeScriptTypes(text, { mode: 'strip' }))
      } else {
        res.writeHead(200, { 'content-type': url.endsWith('.css') ? 'text/css' : 'text/plain' })
        res.end(text)
      }
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port })))
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createNetServer()
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as { port: number }).port
      probe.close(() => resolve(port))
    })
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A page in headless Chrome, and the few DevTools commands the tests need. */
class Browser {
  private ws!: WebSocket
  private next = 1
  private waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private chrome: ChildProcess
  private profile: string
  private constructor(chrome: ChildProcess, profile: string) {
    this.chrome = chrome
    this.profile = profile
  }

  static async open(): Promise<Browser> {
    const port = await freePort()
    const profile = await mkdtemp(join(tmpdir(), 'agent-tasks-chrome-'))
    // Its own process group, with no pipes to this one: closing kills Chrome and its helpers, and
    // a helper left behind cannot hold the test run open.
    const chrome = spawn(chromePath as string, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', detached: true })
    const browser = new Browser(chrome, profile)
    let target: { webSocketDebuggerUrl?: string; type?: string }[] = []
    // A first start on a fresh machine (CI) can take a while.
    for (let i = 0; i < 300; i += 1) {
      try {
        target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as typeof target
        if (target.some((t) => t.type === 'page')) break
      } catch {
        // Not up yet.
      }
      await sleep(100)
    }
    const url = target.find((t) => t.type === 'page')?.webSocketDebuggerUrl
    if (!url) {
      // Not left running: a live child process would hold the test run open.
      await browser.close()
      throw new Error('Chrome did not open a page')
    }
    browser.ws = new WebSocket(url)
    await new Promise((resolve, reject) => {
      browser.ws.onopen = resolve
      browser.ws.onerror = reject
    })
    browser.ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } }
      if (msg.id === undefined) return
      const wait = browser.waiting.get(msg.id)
      browser.waiting.delete(msg.id)
      if (msg.error) wait?.reject(new Error(msg.error.message))
      else wait?.resolve(msg.result)
    }
    return browser
  }

  /** Sends a DevTools command. Chrome can drop the answer to one sent while a page navigates, so a
   *  command that gets none in 20 seconds fails instead of holding the test (and CI) forever. */
  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.next++
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error(`DevTools gave no answer to ${method} in 20 s`))
      }, 20_000)
      this.waiting.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        }
      })
    })
  }

  async eval<T>(expression: string): Promise<T> {
    const result = (await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })) as { result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }

  async load(url: string, width: number, height: number): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await this.send('Page.navigate', { url })
    for (let i = 0; i < 100; i += 1) {
      await sleep(50)
      if (await this.eval<boolean>(`!!document.querySelector('.row, .card')`).catch(() => false)) return
    }
    throw new Error(`${url} did not show any task`)
  }

  /** A point on the first element matching `selector` whose text has `text`: its upper third (so a
   *  task dropped there lands before it), or its middle with `middle`. */
  async point(selector: string, text = '', middle = false): Promise<{ x: number; y: number }> {
    const at = await this.eval<{ x: number; y: number } | null>(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))
      if (!el) return null
      el.scrollIntoView({ block: 'nearest' })
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.left + Math.min(r.width / 2, 120)), y: Math.round(r.top + r.height * (${middle} ? 0.5 : 0.3)) }
    })()`)
    if (!at) throw new Error(`nothing matches ${selector} ${text}`)
    return at
  }

  mouse(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number, buttons: number): Promise<unknown> {
    return this.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
  }

  /** Presses at `from`, moves in steps to `to`, and releases there (or presses Escape first). */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, options: { escape?: boolean } = {}): Promise<void> {
    await this.mouse('mouseMoved', from.x, from.y, 0)
    await this.mouse('mousePressed', from.x, from.y, 1)
    for (let i = 1; i <= 8; i += 1) {
      await this.mouse('mouseMoved', Math.round(from.x + ((to.x - from.x) * i) / 8), Math.round(from.y + ((to.y - from.y) * i) / 8), 1)
      await sleep(10)
    }
    if (options.escape) {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }
    await this.mouse('mouseReleased', to.x, to.y, 0)
    await sleep(150)
  }

  /** Saves what the page shows as a PNG at `file`. */
  async capture(file: string): Promise<void> {
    const { data } = (await this.send('Page.captureScreenshot', { format: 'png' })) as { data: string }
    await writeFile(file, Buffer.from(data, 'base64'))
  }

  /** With AGENT_TASKS_SHOTS set, saves what the page shows as <name>.png there. */
  async shot(name: string): Promise<void> {
    const dir = process.env.AGENT_TASKS_SHOTS
    if (dir) await this.capture(join(dir, `${name}.png`))
  }

  /** Presses at `from` and moves to `to` without releasing; `release` finishes the drag. */
  async hold(from: { x: number; y: number }, to: { x: number; y: number }): Promise<() => Promise<void>> {
    await this.mouse('mouseMoved', from.x, from.y, 0)
    await this.mouse('mousePressed', from.x, from.y, 1)
    for (let i = 1; i <= 8; i += 1) await this.mouse('mouseMoved', Math.round(from.x + ((to.x - from.x) * i) / 8), Math.round(from.y + ((to.y - from.y) * i) / 8), 1)
    await sleep(50)
    return async () => {
      await this.mouse('mouseReleased', to.x, to.y, 0)
      await sleep(150)
    }
  }

  async click(at: { x: number; y: number }): Promise<void> {
    await this.mouse('mouseMoved', at.x, at.y, 0)
    await this.mouse('mousePressed', at.x, at.y, 1)
    await this.mouse('mouseReleased', at.x, at.y, 0)
    await sleep(150)
  }

  async close(): Promise<void> {
    this.ws?.close()
    try {
      if (this.chrome.pid) process.kill(-this.chrome.pid, 'SIGKILL')
    } catch {
      this.chrome.kill('SIGKILL')
    }
    await sleep(200)
    await rm(this.profile, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** The task ids in each status section as shown. */
const SECTIONS = `Object.fromEntries([...document.querySelectorAll('[data-drop-status]')].map((g) => [g.dataset.dropStatus, [...g.querySelectorAll('[data-id]')].map((r) => r.dataset.id)]))`
/** Where the first element matching `selector` is on the page. */
const rectOf = (browser: Browser, selector: string) =>
  browser.eval<{ top: number; bottom: number; left: number; right: number; height: number }>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height } })()`)
/** The page never scrolls sideways. */
const noSidewaysScroll = (browser: Browser) => browser.eval<boolean>(`document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth`)
/** Waits (up to 5 s) until `expression` is true in the page; fails naming it otherwise. */
async function until(browser: Browser, expression: string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (await browser.eval<boolean>(expression)) return
    await sleep(50)
  }
  throw new Error(`still not true after 5 s: ${expression}`)
}
/** Clicks the first button under `scope` whose text has `text`. */
const clickButtonIn = (browser: Browser, scope: string, text: string) =>
  browser.eval(`[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find((b) => b.textContent.includes(${JSON.stringify(text)})).click()`)
const CALLS = (name: string) => `window.__calls.filter((c) => c.name === ${JSON.stringify(name)}).map((c) => c.input)`

test('dragging in the sidebar and on the board, with a real mouse', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  try {
    // ---- The sidebar ----
    await browser.load(`${base}/sidebar`, 380, 900)
    assert.deepEqual(await browser.eval(SECTIONS), {
      todo: ['t-alice', 't-memo', 't-plan'],
      'in-progress': ['t-layers'],
      pending: ['t-pack'],
      done: [],
      cancelled: []
    }, 'closed sections (Done, Cancelled) start closed: their tasks are not shown')

    // A click is still a click: it opens the task, it does not move it.
    await browser.click(await browser.point('.row', 'Send the board memo'))
    assert.equal(await browser.eval(`!!document.querySelector('.pane')`), true)
    assert.deepEqual(await browser.eval(CALLS('tasks.move')), [])
    await browser.eval(`document.querySelector('[aria-label="Close details"]').click()`)
    await sleep(100)

    // To Do -> In Progress, dropped above "Load the sample data"; the target is marked meanwhile.
    await browser.shot('sidebar')
    const release = await browser.hold(await browser.point('.row', 'Reply to Alice'), await browser.point('.row', 'Load the sample data'))
    assert.deepEqual(await browser.eval(`[document.querySelector('.group.drop')?.dataset.dropStatus, document.querySelector('.insert-before')?.dataset.id, document.querySelectorAll('.drag-ghost').length]`), ['in-progress', 't-layers', 1])
    await browser.shot('sidebar-dragging')
    await release()
    let moves = await browser.eval<{ id: string; state: string | null; order: string[] }[]>(CALLS('tasks.move'))
    assert.deepEqual(moves.at(-1), { id: 't-alice', state: 'in-progress', order: ['t-alice', 't-layers'] })
    let sections = await browser.eval<Record<string, string[]>>(SECTIONS)
    assert.deepEqual([sections.todo, sections['in-progress']], [['t-memo', 't-plan'], ['t-alice', 't-layers']])

    // Reordering within To Do: "Review the Q4 plan" above "Send the board memo".
    await browser.drag(await browser.point('.row', 'Review the Q4 plan'), await browser.point('.row', 'Send the board memo'))
    moves = await browser.eval(CALLS('tasks.move'))
    assert.deepEqual(moves.at(-1), { id: 't-plan', state: null, order: ['t-plan', 't-memo'] })
    assert.deepEqual((await browser.eval<Record<string, string[]>>(SECTIONS)).todo, ['t-plan', 't-memo'], 'the new order shows, and stays after the reload')

    // Onto the header of the closed Done section: it lands there and Done opens.
    await browser.drag(await browser.point('.row', 'Send the board memo'), await browser.point('.group-head', 'Done', true))
    moves = await browser.eval(CALLS('tasks.move'))
    assert.deepEqual(moves.at(-1), { id: 't-memo', state: 'done', order: ['t-memo', 't-notes'] })
    sections = await browser.eval(SECTIONS)
    assert.deepEqual(sections.done, ['t-memo', 't-notes'])
    const memo = await browser.eval<{ status: string; done_at: string | null }>(`(({ status, done_at }) => ({ status, done_at }))(window.__tasks.find((t) => t.id === 't-memo'))`)
    assert.equal(memo.status, 'done', 'dropped on Done: completed, as scripts using the CLI see it')
    assert.ok(memo.done_at)

    // Escape cancels a drag: nothing moves.
    const before = (await browser.eval<unknown[]>(CALLS('tasks.move'))).length
    await browser.drag(await browser.point('.row', 'Review the Q4 plan'), await browser.point('.row', 'Finalize the release notes'), { escape: true })
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.move'))).length, before)
    assert.equal(await browser.eval(`document.querySelectorAll('.drag-ghost').length`), 0)

    // The status menu on a row's dot: no dragging needed.
    await browser.click(await browser.point('.row .status-button'))
    assert.equal(await browser.eval(`!!document.querySelector('.menu')`), true)
    await browser.click(await browser.point('.menu-item', 'Pending'))
    const updates = await browser.eval<{ id: string; patch: { state: string } }[]>(CALLS('tasks.update'))
    assert.deepEqual(updates.at(-1), { id: 't-plan', patch: { state: 'pending' }, undo: 'Pending on "Review the Q4 plan"' })
    assert.ok((await browser.eval<Record<string, string[]>>(SECTIONS)).pending.includes('t-plan'))
    // It stays open for the next change (quick triage); Esc closes it.
    assert.equal(await browser.eval(`!!document.querySelector('.menu')`), true)
    await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await sleep(80)
    assert.equal(await browser.eval(`!!document.querySelector('.menu')`), false)

    await browser.shot('sidebar-after')
    // Statuses: drag Cancelled by its grip to the top.
    await browser.eval(`(document.querySelector('.more-button').click(), document.querySelector('[data-statuses]').click())`)
    await sleep(100)
    await browser.shot('sidebar-statuses')
    await browser.drag(await browser.point('.status-row[data-status-row="cancelled"] .grip', '', true), await browser.point('.status-row', ''))
    const ops = await browser.eval<{ op: string; id: string; index: number }[]>(CALLS('tasks.statuses'))
    assert.deepEqual(ops.at(-1), { op: 'move', id: 'cancelled', index: 0 })
    assert.equal(await browser.eval(`document.querySelector('.status-row input').value`), 'Cancelled')

    // ---- The board ----
    await browser.load(`${base}/board`, 1400, 800)
    await browser.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Board').click()`)
    await sleep(100)
    await browser.shot('board')
    await browser.drag(await browser.point('.card', 'Reply to Alice'), await browser.point('.column[data-section="pending"] .column-head', '', true))
    moves = await browser.eval(CALLS('tasks.move'))
    assert.deepEqual(moves.at(-1), { id: 't-alice', state: 'pending', order: ['t-alice', 't-pack'] }, 'a column header: above its first card')
    const alice = await browser.eval<{ status: string; held_at: string | null }>(`(({ status, held_at }) => ({ status, held_at }))(window.__tasks.find((t) => t.id === 't-alice'))`)
    assert.equal(alice.status, 'hold')
    // Within a column: "Review the Q4 plan" to the top of To Do.
    await browser.drag(await browser.point('.card', 'Review the Q4 plan'), await browser.point('.card', 'Send the board memo'))
    moves = await browser.eval(CALLS('tasks.move'))
    assert.deepEqual(moves.at(-1), { id: 't-plan', state: null, order: ['t-plan', 't-memo'] })
    assert.deepEqual(await browser.eval(`[...document.querySelectorAll('.column[data-section="todo"] .card')].map((c) => c.dataset.id)`), ['t-plan', 't-memo'])
  } finally {
    await browser.close()
    server.close()
  }
})

/** Sets a select or checkbox in the open details pane the way a person does, by its label. */
const SET = (label: string, value: string | boolean) => `(() => {
  const el = document.querySelector('.details [aria-label=${JSON.stringify(label)}]') ?? [...document.querySelectorAll('.details label.check-line')].find((l) => l.textContent.includes(${JSON.stringify(label)}))?.querySelector('input')
  if (!el) throw new Error('no field ' + ${JSON.stringify(label)})
  if (el.type === 'checkbox') { if (el.checked !== ${JSON.stringify(value)}) el.click() }
  else if (el.tagName === 'INPUT') { el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input')) }
  else { el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change')) }
})()`

test('the send-to-project form: Work in a new worktree or a new branch in the checkout, with its base; what was chosen last is where it starts', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const button = (text: string) => `(() => { const b = [...document.querySelectorAll('.details button')].find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!b) throw new Error('no button ' + ${JSON.stringify(text)}); b.click() })()`
  const field = (label: string) => browser.eval<string | null>(`document.querySelector('.details [aria-label=${JSON.stringify(label)}]')?.value ?? null`)
  const hint = () => browser.eval<string>(`document.querySelector('.details .bot-box .hint')?.textContent ?? ''`)
  try {
    await browser.load(`http://127.0.0.1:${port}/sidebar`, 380, 1100)
    await browser.click(await browser.point('.row', 'Review the Q4 plan'))
    await browser.eval(button('Send to the project…'))
    await sleep(200)
    // planning chose nothing yet: a new worktree, and no base to choose.
    assert.deepEqual([await field('Work in'), await field('Base branch')], ['worktree', null])
    assert.match(await hint(), /A new workspace \(a Git worktree and branch of planning\)/)
    // A new branch in its checkout: the base is dev, main the other choice.
    await browser.eval(SET('Work in', 'branch'))
    await sleep(50)
    assert.deepEqual([await field('Base branch'), await browser.eval(`[...document.querySelectorAll('.details [aria-label="Base branch"] option')].map((o) => o.value)`)], ['dev', ['main', 'dev']])
    assert.match(await hint(), /starts in planning's checkout \(planning\), told to check it has no uncommitted changes \(and stop if it has\), then start a new branch off dev/)
    await browser.eval(SET('Base branch', 'main'))
    await browser.eval(button('Send to planning'))
    await sleep(250)
    assert.deepEqual((await browser.eval<Record<string, unknown>[]>(CALLS('tasks.sendToProject'))).at(-1), { id: 't-plan', agent: 'claude', notes: true, state: 'in-progress', open: false, by: 'panel', mode: 'branch', base: 'main' })
    assert.match(await browser.eval<string>(`document.querySelector('.notice')?.textContent ?? ''`), /Started claude in planning's checkout \(planning\), to work on a new branch t-plan-ws off main\./)
    assert.match(await browser.eval<string>(`document.querySelector('.details')?.textContent ?? ''`), /t-plan-ws off main in planning · claude/)
  } finally {
    await browser.close()
    server.close()
  }
})

test('the send form, every chat, Then, instruction and notes choice, sends what Orca takes; picking and merging', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  try {
    await browser.load(`http://127.0.0.1:${port}/sidebar`, 380, 1100)
    // What 0.4.2 sent with an empty instruction; this stand-in refuses it as Orca does.
    assert.equal(await browser.eval(`orca.plugin.request('tasks.send', { id: 't-layers', bot: 'Orca', type: 'handoff', chat: 'home', note: undefined, notes: true, state: null, by: 'board' }).then(() => 'sent', (e) => e.message)`), 'input: Invalid input')
    await browser.click(await browser.point('.row', 'Load the sample data'))
    const button = (text: string) => `(() => { const b = [...document.querySelectorAll('.details button')].find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!b) throw new Error('no button ' + ${JSON.stringify(text)}); b.click() })()`
    let sends = 0
    for (const chat of ['home', 'new', 'last']) {
      for (const then of ['', 'todo', 'in-progress', 'pending']) {
        for (const note of ['', 'Check progress']) {
          for (const notes of [true, false]) {
            await browser.eval(button('Send'))
            await sleep(120)
            await browser.eval(SET('Kind', 'handoff'))
            await browser.eval(SET('Chat', chat))
            await browser.eval(SET('Then', then))
            await browser.eval(SET('Instruction for the bot', note))
            await browser.eval(SET('Include the notes', notes))
            await sleep(30)
            await browser.eval(button('Send to Orca'))
            await sleep(150)
            sends += 1
            const label = JSON.stringify({ chat, then, note, notes })
            const errors = await browser.eval<string[]>(`[...document.querySelectorAll('.notice.error')].map((n) => n.textContent)`)
            assert.deepEqual(errors, [], label)
            const sent = await browser.eval<Record<string, unknown>[]>(CALLS('tasks.send'))
            assert.equal(sent.length, sends, label)
            const expected: Record<string, unknown> = { id: 't-layers', bot: 'Orca', type: 'handoff', chat, notes, state: then || null, by: 'panel' }
            if (note) expected.note = note
            assert.deepEqual(sent.at(-1), expected, label)
          }
        }
      }
    }
    // Yi's choice: a status message to the Home Chat, nothing else; Then starts at In Progress.
    await browser.eval(button('Send'))
    await sleep(120)
    assert.equal(await browser.eval(`document.querySelector('.details [aria-label="Then"]').value`), 'in-progress', 'Then starts at In Progress')
    await browser.eval(SET('Kind', 'status'))
    assert.equal(await browser.eval(`[...document.querySelectorAll('.details [aria-label="Chat"] option')].some((o) => o.value === 'new')`), false, 'no new chat for a status message')
    await browser.eval(button('Send to Orca'))
    await sleep(150)
    assert.deepEqual((await browser.eval<Record<string, unknown>[]>(CALLS('tasks.send'))).at(-1), { id: 't-layers', bot: 'Orca', type: 'status', chat: 'home', notes: true, state: 'in-progress', by: 'panel' })

    // Cmd-click picks tasks; Merge… opens the confirm step; Merge folds them into the kept one.
    await browser.eval(`document.querySelector('[aria-label="Close details"]')?.click()`)
    await sleep(100)
    for (const title of ['Reply to Alice', 'Review the Q4 plan']) {
      const at = await browser.point('.row', title)
      await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 4 })
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 4 })
      await sleep(120)
    }
    assert.deepEqual(await browser.eval(`[...document.querySelectorAll('.row.picked')].map((r) => r.dataset.id)`), ['t-alice', 't-plan'])
    await browser.eval(`[...document.querySelectorAll('.picked-bar button')].find((b) => b.textContent.includes('Merge')).click()`)
    await sleep(120)
    assert.match(await browser.eval<string>(`document.querySelector('.pane.merge').textContent`), /Merge 2 tasks/)
    await browser.shot('sidebar-merge')
    await browser.eval(`[...document.querySelectorAll('.pane.merge button')].find((b) => b.textContent.startsWith('Merge into')).click()`)
    await sleep(200)
    const merges = await browser.eval<Record<string, unknown>[]>(CALLS('tasks.merge'))
    assert.deepEqual(merges.at(-1), { keep: 't-alice', ids: ['t-plan'], due: 'earliest', priority: 'highest', created: 'earliest' })
    const plan = await browser.eval<{ state: string; merged_into: string }>(`(({ state, merged_into }) => ({ state, merged_into }))(window.__tasks.find((t) => t.id === 't-plan'))`)
    assert.deepEqual(plan, { state: 'cancelled', merged_into: 't-alice' })
    assert.match(await browser.eval<string>(`document.querySelector('.notice').textContent`), /Merged 1 task into "Reply to Alice"/)
  } finally {
    await browser.close()
    server.close()
  }
})

test('keys in the sidebar and on the board: move, open, tick, Esc closes from the top, typing is left alone', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const VK: Record<string, number> = { Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38, ' ': 32 }
  const key = async (name: string, modifiers = 0) => {
    const printable = name.length === 1
    // Only letters, Space, / and ? are typed here; each with its real key code (Linux Chrome reads it).
    const code = printable ? (name === ' ' ? 'Space' : name === '?' || name === '/' ? 'Slash' : `Key${name.toUpperCase()}`) : name
    const vk = VK[name] ?? (name === '?' || name === '/' ? 191 : name.toUpperCase().charCodeAt(0))
    await browser.send('Input.dispatchKeyEvent', { type: printable ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers, ...(printable ? { text: name } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers })
    await sleep(80)
  }
  const cursor = () => browser.eval<string | null>(`document.querySelector('.row.cursor, .card.cursor')?.dataset.id ?? null`)
  const pane = () => browser.eval<string | null>(`document.querySelector('.details .pane-title')?.value ?? null`)
  try {
    await browser.load(`http://127.0.0.1:${port}/sidebar`, 380, 1000)
    // J/K move a cursor through the list without opening anything (the details would hide it).
    await key('j')
    assert.deepEqual([await cursor(), await pane()], ['t-alice', null])
    await key('ArrowDown')
    await key('j')
    assert.equal(await cursor(), 't-plan')
    await key('k')
    assert.equal(await cursor(), 't-memo')
    // Enter opens it; J then moves the open details; Esc closes them and keeps the cursor.
    await key('Enter')
    assert.equal(await pane(), 'Send the board memo')
    await key('j')
    assert.equal(await pane(), 'Review the Q4 plan', 'the open details follow')
    await key('Escape')
    assert.deepEqual([await pane(), await cursor()], [null, 't-plan'])
    // X ticks the task under the cursor.
    await key('x')
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.setDone'))).at(-1), { id: 't-plan', done: true, undo: 'Done on "Review the Q4 plan"' })
    await key(' ')
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.setDone'))).at(-1), { id: 't-plan', done: false, undo: 'Reopen on "Review the Q4 plan"' }, 'Space too')

    // In quick add the keys are typing: nothing moves, nothing is ticked, Esc keeps the text.
    const ticks = (await browser.eval<unknown[]>(CALLS('tasks.setDone'))).length
    await key('n')
    assert.equal(await browser.eval(`document.activeElement?.getAttribute('aria-label')`), 'New task')
    for (const k of ['x', 'j', 'k', ' ', 'v', '?', '/']) await key(k, k === '?' ? 8 : 0)
    assert.equal(await browser.eval(`document.activeElement.value`), 'xjk v?/')
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.setDone'))).length, ticks)
    assert.deepEqual([await cursor(), await pane()], ['t-plan', null])
    await key('Escape')
    assert.deepEqual(await browser.eval(`[document.activeElement === document.body, document.querySelector('[aria-label="New task"]').value]`), [true, 'xjk v?/'])
    await browser.eval(`document.querySelector('[aria-label="New task"]').value = ''`)

    // Esc in the notes: what was typed is saved, then the details close.
    await key('Enter')
    await browser.eval(`document.querySelector('.details [aria-label="Notes"]').focus()`)
    for (const k of ['o', 'k']) await key(k)
    assert.equal(await browser.eval(`document.querySelector('.details [aria-label="Notes"]').value`), 'ok')
    await key('Escape')
    await sleep(100)
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.update'))).at(-1), { id: 't-plan', patch: { notes: 'ok' } })
    assert.equal(await pane(), null)
    // Cmd/Ctrl+Enter saves the notes and leaves the pane open.
    await key('Enter')
    await browser.eval(`document.querySelector('.details [aria-label="Notes"]').focus()`)
    await key('z')
    await key('Enter', 2)
    await sleep(100)
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.update'))).at(-1), { id: 't-plan', patch: { notes: 'okz' } })
    assert.equal(await pane(), 'Review the Q4 plan')

    // The send form: Esc closes it before the details; with an instruction typed, it asks first.
    await browser.eval(`[...document.querySelectorAll('.details button')].find((b) => b.textContent.includes('Send to a bot')).click()`)
    await sleep(150)
    await browser.eval(`document.querySelector('.details [aria-label="Instruction for the bot"]').focus()`)
    await key('h')
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.bot-box')`), true, 'a typed instruction is not dropped on the first Esc')
    assert.match(await browser.eval<string>(`document.querySelector('.notice').textContent`), /Press Esc \(or the mouse back button\) again to discard it/)
    await key('Escape')
    assert.deepEqual([await browser.eval(`!!document.querySelector('.bot-box')`), await pane()], [false, 'Review the Q4 plan'], 'the second Esc closes the form, not the details')
    await browser.eval(`[...document.querySelectorAll('.details button')].find((b) => b.textContent.includes('Send to a bot')).click()`)
    await sleep(150)
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.bot-box')`), false, 'nothing typed: one Esc closes it')
    await key('Escape')
    assert.equal(await pane(), null)
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.send'))).length, 0, 'nothing was sent')

    // ? lists the shortcuts; Esc hides them. The menu closes on Esc before anything else.
    await key('?', 8)
    assert.match(await browser.eval<string>(`document.querySelector('.shortcuts')?.textContent ?? ''`), /Move between tasks[\s\S]*Esc/)
    await browser.shot('sidebar-shortcuts')
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.shortcuts')`), false)
    await browser.click(await browser.point('.row .status-button'))
    await key('Enter')
    assert.equal(await browser.eval(`!!document.querySelector('.menu')`), true)
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.menu')`), false)

    // The board: the same keys over the cards, / searches and V switches the view.
    await browser.load(`http://127.0.0.1:${port}/board`, 1400, 800)
    await key('v')
    assert.equal(await browser.eval(`!!document.querySelector('.board')`), true)
    await key('j')
    assert.equal(await cursor(), 't-alice')
    await key('Enter')
    assert.equal(await pane(), 'Reply to Alice')
    await key('Escape')
    assert.equal(await pane(), null)
    await key('/')
    assert.equal(await browser.eval(`document.activeElement?.getAttribute('aria-label')`), 'Search tasks')
    await key('Escape')
    await key('?', 8)
    assert.match(await browser.eval<string>(`document.querySelector('.shortcuts').textContent`), /List or board/)
  } finally {
    await browser.close()
    server.close()
  }
})

test('the mouse back and forward buttons: back closes the task, then goes back a view; the page never navigates away', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  // The thumb buttons as a mouse sends them: button 3 (back) and 4 (forward), pressed and released.
  const thumb = async (which: 'back' | 'forward', at = { x: 200, y: 300 }) => {
    const buttons = which === 'back' ? 8 : 16
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none', buttons: 0 })
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: which, buttons, clickCount: 1 })
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: which, buttons: 0, clickCount: 1 })
    await sleep(150)
  }
  const pane = () => browser.eval<string | null>(`document.querySelector('.details .pane-title')?.value ?? null`)
  const shown = () => browser.eval<string>(`document.querySelector('[aria-label="Show"]').value`)
  const setShow = (value: string) => browser.eval(`(() => { const el = document.querySelector('[aria-label="Show"]'); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change')) })()`)
  // Every event of those buttons is stopped by the page (defaultPrevented), so the browser does
  // not take it as "go back" in the frame. (The page's listener comes first on the window, in the
  // capture phase, and stops it there: this one is beside it.)
  const listen = `window.__thumb = []; for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick']) window.addEventListener(type, (e) => { if (e.button > 2) window.__thumb.push([type, e.button, e.defaultPrevented]) }, true)`
  // One press of the back button as only some of its events, sent to the row under the pointer:
  // what a frame gets when the others are lost on the way.
  const partial = async (types: string[], button = 3) => {
    await browser.eval(`(() => {
      const el = document.querySelector('.row') ?? document.body
      for (const type of ${JSON.stringify(types)}) {
        const Kind = type.startsWith('pointer') ? PointerEvent : MouseEvent
        el.dispatchEvent(new Kind(type, { button: ${button}, buttons: type.endsWith('down') ? ${button === 3 ? 8 : 16} : 0, bubbles: true, cancelable: true, composed: true, pointerType: 'mouse' }))
      }
    })()`)
    // Release events this close to a step count as the same press.
    await sleep(450)
  }
  const cmd = async (key: string, code: string, keyCode: number) => {
    await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers: 4 })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers: 4 })
    await sleep(150)
  }
  const base = `http://127.0.0.1:${port}`
  try {
    // about:blank is the entry before the page: a back that got through would land there.
    await browser.load(`${base}/sidebar`, 380, 1000)
    const href = await browser.eval<string>('location.href')
    const entries = await browser.eval<number>('history.length')
    await browser.eval(listen)
    await browser.click(await browser.point('.row', 'Send the board memo'))
    assert.equal(await pane(), 'Send the board memo')
    await thumb('back')
    assert.equal(await pane(), null, 'back closes the open task, as Esc does')
    // Every event of the press is stopped. (The page cancels pointerdown, so Chrome sends no
    // mousedown and mouseup after it; auxclick comes on some platforms only.)
    const seen = await browser.eval<[string, number, boolean][]>('window.__thumb')
    assert.deepEqual(seen.filter(([type]) => type.startsWith('pointer')), [['pointerdown', 3, true], ['pointerup', 3, true]])
    assert.ok(seen.every(([, , prevented]) => prevented), JSON.stringify(seen))
    await thumb('forward')
    assert.equal(await pane(), 'Send the board memo', 'forward opens it again')
    await thumb('back')

    // The view before: the Show filter, step by step.
    await setShow('today')
    await setShow('overdue')
    assert.equal(await shown(), 'overdue')
    await thumb('back')
    assert.equal(await shown(), 'today')
    await thumb('back')
    assert.equal(await shown(), 'all')
    await thumb('back')
    assert.equal(await shown(), 'all', 'nothing before: nothing happens')
    await thumb('forward')
    assert.equal(await shown(), 'today')
    await thumb('back')
    assert.equal(await shown(), 'all')

    // The send form closes before the details; a typed instruction is not dropped on the first back.
    await browser.click(await browser.point('.row', 'Load the sample data'))
    await browser.eval(`[...document.querySelectorAll('.details button')].find((b) => b.textContent.includes('Send to a bot')).click()`)
    await sleep(150)
    await browser.eval(`(() => { const el = document.querySelector('.details [aria-label="Instruction for the bot"]'); el.value = 'Check'; el.dispatchEvent(new Event('input')) })()`)
    await thumb('back')
    assert.equal(await browser.eval(`!!document.querySelector('.bot-box')`), true)
    assert.match(await browser.eval<string>(`document.querySelector('.notice').textContent`), /again to discard it/)
    await thumb('back')
    assert.deepEqual([await browser.eval(`!!document.querySelector('.bot-box')`), await pane()], [false, 'Load the sample data'])
    await thumb('back')
    assert.equal(await pane(), null)

    // Whichever events of a press arrive, one press is one step back.
    await setShow('today')
    await setShow('overdue')
    await setShow('upcoming')
    await partial(['pointerdown', 'pointerup'])
    assert.equal(await shown(), 'overdue', 'the pointer events alone')
    await partial(['mousedown', 'mouseup', 'auxclick'])
    assert.equal(await shown(), 'today', 'the mouse events alone, auxclick after them not a second step')
    await partial(['auxclick'])
    assert.equal(await shown(), 'all', 'auxclick alone')
    await partial(['pointerdown', 'pointerup'], 4)
    assert.equal(await shown(), 'today', 'the forward button, as pointer events')

    // Cmd+[ and Cmd+] (what Logi Options+ and other mouse software send on macOS), Cmd+Left.
    await setShow('overdue')
    await cmd('[', 'BracketLeft', 219)
    assert.equal(await shown(), 'today', 'Cmd+[')
    await cmd(']', 'BracketRight', 221)
    assert.equal(await shown(), 'overdue', 'Cmd+]')
    await cmd('ArrowLeft', 'ArrowLeft', 37)
    assert.equal(await shown(), 'today', 'Cmd+Left')
    await cmd('[', 'BracketLeft', 219)
    assert.equal(await shown(), 'all')

    // The Browser Back key (some mice and keyboards send it) is the same back.
    await setShow('upcoming')
    await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'BrowserBack', code: 'BrowserBack', windowsVirtualKeyCode: 166 })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'BrowserBack', code: 'BrowserBack', windowsVirtualKeyCode: 166 })
    await sleep(150)
    assert.equal(await shown(), 'all')
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.send'))).length, 0, 'nothing was sent')
    assert.deepEqual([await browser.eval('location.href'), await browser.eval('history.length')], [href, entries], 'still the same page, and no history entries added')

    // The board: list or board is a view too.
    await browser.load(`${base}/board`, 1400, 800)
    await browser.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Board').click()`)
    await sleep(100)
    assert.equal(await browser.eval(`!!document.querySelector('.board')`), true)
    await browser.click(await browser.point('.card', 'Reply to Alice'))
    assert.equal(await pane(), 'Reply to Alice')
    await thumb('back', { x: 700, y: 20 })
    assert.equal(await pane(), null)
    await thumb('back', { x: 700, y: 20 })
    assert.equal(await browser.eval(`!!document.querySelector('.board')`), false, 'back to the list')
    await thumb('forward', { x: 700, y: 20 })
    assert.equal(await browser.eval(`!!document.querySelector('.board')`), true)
    assert.equal(await browser.eval('location.pathname'), '/board')
  } finally {
    await browser.close()
    server.close()
  }
})

test('duplicates in the Triage with AI review: their rows first, Merge, Edit (the task to keep, due, priority), Done, Delete the copies after a question, ⌘Z puts a merge back, Accept all shown never merges; the In Progress dot pulses', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const KEY = 'merge:t-memo'
  const row = () => browser.eval<string>(`document.querySelector('.triage-row[data-id="${KEY}"]')?.textContent ?? ''`)
  const inRow = (label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('.triage-row[data-id="${KEY}"] button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no ${label}'); b.click() })()`)
  const press = (label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click() })()`)
  const key = async (name: string, mods = 0) => {
    const code = name.length === 1 ? `Key${name.toUpperCase()}` : name
    const text = name.length === 1 && !(mods & 6) ? name : null
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: name.length === 1 ? name.toUpperCase().charCodeAt(0) : 13, modifiers: mods, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers: mods })
    await sleep(200)
  }
  const merges = async () => (await browser.eval<{ items: { id: string; merge?: Record<string, unknown> }[] }[]>(CALLS('tasks.applyTriage'))).flatMap((c) => c.items.filter((i) => i.merge).map((i) => i.merge))
  const task = (id: string) => browser.eval<{ state: string; merged_into?: string } | null>(`window.__tasks.find((t) => t.id === '${id}') ?? null`)
  try {
    await browser.load(`${base}/sidebar`, 380, 1100)
    // The In Progress dot pulses; the others stay still; with less motion asked for, it too.
    const pulse = (id: string) => browser.eval<string>(`getComputedStyle(document.querySelector('[data-id="${id}"] .status-button .dot')).animationName`)
    assert.equal(await pulse('t-layers'), 'dot-pulse')
    assert.equal(await pulse('t-alice'), 'none')
    assert.equal(await pulse('t-pack'), 'none', 'Pending stays still')
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    assert.equal(await pulse('t-layers'), 'none', 'prefers-reduced-motion: no animation')
    await browser.send('Emulation.setEmulatedMedia', { features: [] })

    // One run: the duplicates first, then the changes.
    await browser.eval(`window.__merges = true`)
    await press('Triage with AI')
    await sleep(500)
    assert.deepEqual(await browser.eval(`[...document.querySelectorAll('.triage-row')].map((r) => r.dataset.id)`), [KEY, 't-alice', 't-memo', 't-plan'])
    assert.match(await browser.eval<string>(`document.querySelector('.triage-bar').textContent`), /^1 duplicate group · 3 suggestions for 3 To Do tasks/)
    assert.match(await row(), /Merge into "Send the board memo"88%Keep"Send the board memo"Fold in"Review the Q4 plan"/)
    assert.match(await row(), /Both are about sending the board the Q4 memo\./)
    await browser.shot('sidebar-duplicates')
    assert.deepEqual(await merges(), [], 'nothing merged yet')

    // Edit: keep the other task, its own priority; Merge as edited merges as set up.
    await inRow('Edit')
    await sleep(100)
    await browser.eval(`(() => { const [keep, , priority] = document.querySelectorAll('.triage-row[data-id="${KEY}"] .merge-edit select'); keep.value = 't-plan'; keep.dispatchEvent(new Event('change')); })()`)
    await sleep(50)
    await browser.eval(`(() => { const [, , priority] = document.querySelectorAll('.triage-row[data-id="${KEY}"] .merge-edit select'); priority.value = 'keep'; priority.dispatchEvent(new Event('change')) })()`)
    await sleep(50)
    await inRow('Merge as edited')
    await sleep(300)
    assert.deepEqual((await merges()).at(-1), { keep: 't-plan', others: ['t-memo'], mode: 'merge', due: 'earliest', priority: 'keep', based_on: (await merges()).at(-1)?.based_on })
    assert.equal((await task('t-memo'))?.merged_into, 't-plan')
    assert.match(await row(), /Merge into "Review the Q4 plan".*✓ Merged/)
    // ⌘Z: both tasks back, the row waits again (as set up).
    await key('z', 4)
    assert.equal((await task('t-memo'))?.merged_into ?? null, null)
    assert.match(await browser.eval<string>(`document.querySelector('.notice').textContent`), /Undid: Merge as edited into "Review the Q4 plan"/)
    assert.doesNotMatch(await row(), /✓ Merged/)

    // Delete: asks once in the row; ⌫ again deletes the copy, not the task kept; ⌘Z puts it back.
    await browser.eval(`document.querySelector('.triage-row[data-id="${KEY}"]').focus()`)
    await key('Backspace')
    assert.match(await row(), /Delete "Send the board memo" without merging\? Undo last triage puts it back\./)
    await key('Backspace')
    assert.deepEqual([(await merges()).at(-1)?.mode, await task('t-memo'), (await task('t-plan'))?.state], ['delete', null, 'todo'])
    assert.match(await row(), /Copies deleted/)
    await key('z', 4)
    assert.equal((await task('t-memo'))?.state, 'todo')

    // X: merged, then the task kept marked done.
    await browser.eval(`document.querySelector('.triage-row[data-id="${KEY}"]').focus()`)
    await key('x')
    assert.equal((await merges()).at(-1)?.mode, 'done')
    assert.deepEqual([(await task('t-plan'))?.state, (await task('t-memo'))?.merged_into], ['done', 't-plan'])
    assert.match(await row(), /✓ Merged, done/)
    await key('z', 4)

    // A change accepted on the kept task leaves its group mergeable (the review's own change).
    await browser.eval(`[...document.querySelectorAll('.triage-row[data-id="t-memo"] button')].find((b) => b.textContent.startsWith('Accept')).click()`)
    await sleep(300)
    assert.doesNotMatch(await row(), /Changed since/)
    await inRow('Merge')
    await sleep(300)
    assert.match(await row(), /✓ Merged/)
    assert.equal((await task('t-memo'))?.merged_into, 't-plan', 'as set up in its editor before')
    // Undo last triage: the group's row waits again.
    await press('Undo last triage')
    await sleep(300)
    assert.doesNotMatch(await row(), /✓ Merged/)
    assert.equal((await task('t-memo'))?.merged_into ?? null, null)

    // Accept all shown takes the change rows only, never a merge.
    const before = (await merges()).length
    await press('Accept all shown')
    await sleep(300)
    assert.equal((await merges()).length, before)
    assert.deepEqual((await browser.eval<{ items: { id: string }[] }[]>(CALLS('tasks.applyTriage'))).at(-1)?.items.map((i) => i.id).sort(), ['t-alice', 't-memo', 't-plan'])

    // The button while a run goes: the run goes on (only Cancel or Esc stops it).
    await browser.eval(`window.__triageMode = 'slow'`)
    await press('Run again')
    await sleep(100)
    await browser.eval(`document.querySelector('.triage-ai').click()`)
    await sleep(100)
    assert.deepEqual(await browser.eval(CALLS('tasks.cancelTriage')), [])
    assert.match(await browser.eval<string>(`document.querySelector('.ai-triage').textContent`), /Asking Claude Code/)
    await press('Cancel')
  } finally {
    await browser.close()
    server.close()
  }
})

test('the Triage with AI review at every width: no sideways scroll, the title on one line with Close beside it, the scope one line under it, the actions on a row of their own, the summary and Accept all wrapping whole', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  try {
    // One run per surface, looked at in each width (the review lays itself out by its own width).
    for (const [page, widths] of [['sidebar', [300, 380, 420]], ['board', [760, 1280]]] as const) {
      await browser.load(`${base}/${page}?demo`, widths[0], 900)
      // A long source on a duplicate is cut short, never the row wider.
      await browser.eval(`window.orca.plugin.request('tasks.update', { id: 't-tlsdup01', patch: { source: 'https://tracker.example.com/online-store/issues/412-renew-the-shop-certificate-before-it-expires' } })`)
      await sleep(100)
      await browser.eval(`document.querySelector('.triage-ai').click()`)
      await until(browser, `!!document.querySelector('.triage-row[data-id="t-audit001"] .triage-actions')`)
      await browser.eval(`[...document.querySelectorAll('.triage-row[data-id="t-audit001"] button')].find((b) => b.firstChild.textContent.trim() === 'Accept').click()`)
      await until(browser, `!!document.querySelector('.triage-tools')`)
      for (const width of widths) {
        await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
        await sleep(50)
        const at = `${page} ${width} px`
        assert.equal(await noSidewaysScroll(browser), true, `${at}: no sideways scroll`)
        const title = await rectOf(browser, '.triage-head h2')
        const scope = await rectOf(browser, '.triage-scope')
        const tools = await rectOf(browser, '.triage-tools')
        const close = await rectOf(browser, '.triage-head > .btn')
        assert.ok(title.height < 24, `${at}: the title on one line (${title.height} px)`)
        assert.ok(scope.height < 20 && scope.top >= title.bottom - 1, `${at}: the scope on one line under the title`)
        assert.ok(Math.abs(close.top - title.top) < 8 && close.right <= width, `${at}: Close beside the title`)
        assert.ok(tools.top > scope.top, `${at}: the actions on a row of their own`)
        const buttons = await browser.eval<number[]>(`[...document.querySelectorAll('.triage-head .btn, .triage-bar .btn, .triage-row .triage-actions .btn')].map((b) => b.getBoundingClientRect().height)`)
        assert.ok(buttons.every((h) => h < 30), `${at}: no button wraps inside itself`)
        const summary = await rectOf(browser, '.triage-summary')
        const all = await rectOf(browser, '.triage-bar .btn')
        assert.ok(all.right <= width && (all.left >= summary.right - 1 || all.top >= summary.bottom - 2), `${at}: Accept all shown beside the summary or under it`)
        const source = await browser.eval<{ cut: boolean; right: number; row: number }>(`(() => { const e = [...document.querySelectorAll('.merge-tasks .hint')].find((x) => x.textContent.startsWith('https://')); return { cut: e.scrollWidth > e.clientWidth, right: e.getBoundingClientRect().right, row: e.closest('.triage-row').getBoundingClientRect().right } })()`)
        assert.ok(source.right <= source.row && (width > 420 || source.cut), `${at}: the long source cut short inside its row`)
      }
    }
  } finally {
    await browser.close()
    server.close()
  }
})

test('the top area: two rows in the sidebar, one row on a wide board (its title from 1440 px), two below 1100 px; ⋯ holds the order, grouping, Statuses and the shortcuts', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const rows = (selector: string) => browser.eval<number>(`new Set([...document.querySelectorAll('${selector}')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().top / 10))).size`)
  const menu = () => browser.eval<string[]>(`[...document.querySelectorAll('.more-menu .menu-item')].map((b) => b.textContent.trim())`)
  try {
    await browser.load(`${base}/sidebar`, 380, 800)
    assert.equal(await browser.eval(`document.querySelectorAll('.header .header-row').length`), 2)
    assert.equal(await browser.eval(`!!document.querySelector('.header .header-row:first-child .quick-add') && !!document.querySelector('.header .header-row:first-child [data-board-open]')`), true, 'quick add and Board on the first row')
    assert.equal(await browser.eval(`document.querySelector('.header').getBoundingClientRect().height < 90`), true)
    await browser.eval(`document.querySelector('.more-button').click()`)
    assert.deepEqual(await menu(), ['●Manual as you drag themO', '○Smart overdue and due first', '☐Group by project', 'Statuses and start reminders…', '?Keyboard shortcuts?'])
    await browser.eval(`document.querySelector('.more-menu [data-by-project]').click()`)
    await sleep(100)
    assert.equal(await browser.eval(`!!document.querySelector('.more-menu')`), true, 'the menu stays open for the next choice')
    assert.equal(await browser.eval(`document.querySelector('.more-menu [data-by-project]').getAttribute('aria-checked')`), 'true')
    await browser.eval(`document.querySelector('.more-menu [data-shortcuts]').click()`)
    await sleep(100)
    assert.equal(await browser.eval(`[!!document.querySelector('.more-menu'), !!document.querySelector('.notice.shortcuts')].join()`), 'false,true')
    // The board: one row from 1100 px, the title from 1440 px; two rows below.
    for (const [width, oneRow, title] of [[1500, true, true], [1280, true, false], [900, false, false]] as const) {
      await browser.load(`${base}/board`, width, 800)
      await sleep(100)
      assert.deepEqual(await browser.eval(`[document.documentElement.hasAttribute('data-one-row'), !!document.querySelector('.toolbar > .title').offsetParent]`), [oneRow, title], `${width} px`)
      assert.equal(await rows('.toolbar > .quick-add, .toolbar > .search, .toolbar > .triage-ai, .toolbar > .more-button'), oneRow ? 1 : 2, `${width} px`)
    }
    await browser.eval(`document.querySelector('.more-button').click()`)
    assert.deepEqual(await menu(), ['●Manual as you drag themO', '○Smart overdue and due first', 'Statuses and start reminders…', '?Keyboard shortcuts?'], 'no grouping on the board')
  } finally {
    await browser.close()
    server.close()
  }
})

test('hover quick actions: an icon per status at the right edge, shown on hover or focus, a click moves the task without opening it; P and C', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const quick = (id: string) => `document.querySelector('[data-id="${id}"] .quick')`
  // The icons fade in and out (120ms): wait until the fade has finished.
  const shown = async (id: string) => {
    const opacity = () => browser.eval<string>(`getComputedStyle(${quick(id)}).opacity`)
    for (let i = 0; i < 20; i += 1) {
      const value = await opacity()
      if (value === '0' || value === '1') return value
      await sleep(50)
    }
    return opacity()
  }
  const icons = (id: string) => browser.eval<[string, string][]>(`[...${quick(id)}.querySelectorAll('button')].map((b) => [b.dataset.status ?? 'more', b.title])`)
  const hover = async (id: string) => {
    const at = await browser.point(`[data-id="${id}"]`, '', true)
    await browser.mouse('mouseMoved', at.x, at.y, 0)
    await sleep(250)
  }
  const button = async (id: string, status: string) => {
    const at = await browser.eval<{ x: number; y: number }>(`(() => { const r = ${quick(id)}.querySelector('${status === 'more' ? '.more' : `[data-status="${status}"]`}').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
    await browser.click(at)
  }
  const pane = () => browser.eval<string | null>(`document.querySelector('.details .pane-title')?.value ?? null`)
  const updates = () => browser.eval<{ id: string; patch: Record<string, unknown> }[]>(CALLS('tasks.update'))
  const key = async (name: string) => {
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0), text: name })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0) })
    await sleep(150)
  }
  try {
    await browser.load(`${base}/sidebar`, 380, 1000)
    await browser.mouse('mouseMoved', 5, 5, 0)
    assert.equal(await shown('t-alice'), '0', 'hidden until hovered: the rows stay clean')
    const title = `document.querySelector('[data-id="t-alice"] .row-title').getBoundingClientRect().width + ',' + document.querySelector('[data-id="t-alice"]').getBoundingClientRect().height`
    const before = await browser.eval<string>(title)
    await hover('t-alice')
    assert.equal(await shown('t-alice'), '1')
    assert.equal(await shown('t-memo'), '0', 'only the hovered row')
    assert.equal(await browser.eval<string>(title), before, 'laid over the row: nothing moves')
    // To Do: every other status, in order, named as the person named them (▷ In Progress opens
    // the send menu, tested below); then "…".
    assert.deepEqual(await icons('t-alice'), [['in-progress', 'Send to a bot or a project…'], ['pending', 'Pending'], ['done', 'Done'], ['cancelled', 'Cancelled'], ['more', 'More']])
    await browser.shot('sidebar-quick')

    // ✓ Done: moved, not opened.
    await button('t-alice', 'done')
    assert.deepEqual((await updates()).at(-1), { id: 't-alice', patch: { state: 'done' }, undo: 'Done on "Reply to Alice"' })
    assert.equal(await pane(), null, 'a click on an icon does not open the task')
    // The clock: Pending (on hold), not opened.
    await hover('t-memo')
    await button('t-memo', 'pending')
    assert.deepEqual((await updates()).at(-1), { id: 't-memo', patch: { state: 'pending' }, undo: 'Pending on "Send the board memo"' })
    assert.equal(await browser.eval(`window.__tasks.find((t) => t.id === 't-memo').status`), 'hold')
    assert.equal(await pane(), null)

    // "…": the other actions; Send to a bot… opens the task with its send form.
    await hover('t-plan')
    await button('t-plan', 'more')
    assert.deepEqual(await browser.eval(`[...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent)`), ['Open', 'Send to a bot…', 'Send to the project…', 'Merge…', 'Pick for a merge'])
    await browser.eval(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Send to a bot…').click()`)
    await sleep(200)
    assert.deepEqual([await pane(), await browser.eval(`!!document.querySelector('.bot-box')`)], ['Review the Q4 plan', true])
    await browser.eval(`document.querySelector('[aria-label="Close details"]').click()`)
    await sleep(100)

    // Keyboard focus shows them too; P puts the task under the cursor on hold, C cancels, C again reopens.
    await browser.mouse('mouseMoved', 5, 5, 0)
    await key('j')
    const cursor = await browser.eval<string>(`document.querySelector('.row.cursor').dataset.id`)
    assert.equal(await shown(cursor), '1', 'shown on keyboard focus')
    const named = await browser.eval<string>(`window.__tasks.find((t) => t.id === '${cursor}').title`)
    await key('p')
    assert.deepEqual((await updates()).at(-1), { id: cursor, patch: { state: 'pending' }, undo: `Pending on "${named}"` })
    await key('c')
    assert.deepEqual((await updates()).at(-1), { id: cursor, patch: { state: 'cancelled' }, undo: `Cancelled on "${named}"` })
    await key('c')
    assert.deepEqual((await updates()).at(-1), { id: cursor, patch: { state: 'todo' }, undo: `To Do on "${named}"` })
    assert.equal(await pane(), null)

    // The board's cards: three icons (Done, ▷ send, Pending first); the rest under "…".
    await browser.load(`${base}/board`, 1400, 800)
    await browser.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Board').click()`)
    await sleep(100)
    await hover('t-plan')
    assert.equal(await shown('t-plan'), '1')
    assert.deepEqual(await icons('t-plan'), [['in-progress', 'Send to a bot or a project…'], ['pending', 'Pending'], ['done', 'Done'], ['more', 'More']])
    await browser.shot('board-quick')
    await button('t-plan', 'more')
    assert.ok((await browser.eval<string[]>(`[...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent)`)).includes('Move to Cancelled'))
    await browser.eval(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Move to Cancelled').click()`)
    await sleep(150)
    assert.deepEqual((await updates()).at(-1), { id: 't-plan', patch: { state: 'cancelled' }, undo: 'Cancelled on "Review the Q4 plan"' })
    await hover('t-alice')
    await button('t-alice', 'done')
    assert.deepEqual((await updates()).at(-1), { id: 't-alice', patch: { state: 'done' }, undo: 'Done on "Reply to Alice"' })
    assert.equal(await pane(), null, 'not opened on the board either')
  } finally {
    await browser.close()
    server.close()
  }
})

test('the send menu (▷): bots and projects in one click, without opening the task; Esc, a click elsewhere, the keyboard; a task with a bot keeps the plain move', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const hover = async (id: string) => {
    const at = await browser.point(`[data-id="${id}"]`, '', true)
    await browser.mouse('mouseMoved', at.x, at.y, 0)
    await sleep(250)
  }
  const sendButton = async (id: string) => {
    await hover(id)
    const at = await browser.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-id="${id}"] .quick [data-send]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
    await browser.click(at)
    await sleep(150)
  }
  const choices = () => browser.eval<string[]>(`[...document.querySelectorAll('.send-menu [data-send-to]')].map((b) => b.dataset.sendTo)`)
  const groups = () => browser.eval<string[]>(`[...document.querySelectorAll('.send-menu .menu-label')].map((x) => x.textContent)`)
  const workIn = () => browser.eval<string[]>(`[...document.querySelectorAll('.send-menu [data-send-mode]')].map((b) => b.dataset.sendMode + ':' + b.getAttribute('aria-checked'))`)
  const focused = () => browser.eval<string | null>(`document.activeElement?.dataset.sendTo ?? (document.activeElement?.dataset.id ? 'row:' + document.activeElement.dataset.id : document.activeElement?.className ?? null)`)
  const open = () => browser.eval<boolean>(`!!document.querySelector('.send-menu')`)
  const pane = () => browser.eval<string | null>(`document.querySelector('.details .pane-title')?.value ?? null`)
  const notice = () => browser.eval<string>(`document.querySelector('.notice')?.textContent ?? ''`)
  const task = (id: string) => browser.eval<{ state: string; handoffs: unknown[]; workspaces?: unknown[] }>(`window.__tasks.find((t) => t.id === '${id}')`)
  const key = async (name: string, code = name) => {
    // Enter as a keyboard types it (with its character), so a focused button is pressed.
    await browser.send('Input.dispatchKeyEvent', { type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: { Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38 }[name] ?? 0, ...(name === 'Enter' ? { text: '\r' } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: { Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38 }[name] ?? 0 })
    await sleep(150)
  }
  try {
    await browser.load(`${base}/sidebar`, 380, 1000)

    // ▷ opens the menu by the button; the task stays closed. Bots, then the projects: the task's
    // own first (planning), then the other Git projects (not the folder one); then the plain move.
    await sendButton('t-plan')
    assert.equal(await open(), true)
    assert.equal(await pane(), null, 'the task is not opened')
    assert.deepEqual(await groups(), ['Bots', 'Projects'])
    assert.deepEqual(await choices(), ['bot:Orca', 'project:planning', 'project:website', 'none'])
    assert.match(await browser.eval<string>(`document.querySelector('[data-send-to="project:planning"]').textContent`), /planningthis project/)
    assert.deepEqual(await workIn(), ['worktree:true', 'branch:false'], 'Work in: what planning chose last, a new worktree')
    assert.equal(await focused(), 'bot:Orca', 'the keyboard starts on the first bot')

    // Arrows move, Esc closes and gives the keyboard back to the row; nothing was sent.
    await key('ArrowDown')
    assert.equal(await focused(), 'project:planning')
    await key('ArrowUp')
    assert.equal(await focused(), 'bot:Orca')
    await key('Escape')
    assert.deepEqual([await open(), await focused(), await pane()], [false, 'row:t-plan', null])

    // A click elsewhere closes it too.
    await sendButton('t-plan')
    await browser.click({ x: 190, y: 980 })
    assert.equal(await open(), false)

    // Enter picks: a project. The worker is asked for that project's last choices, then starts a
    // workspace there with them (Claude Code at first) and moves the task to In Progress.
    await sendButton('t-plan')
    await key('ArrowDown')
    await key('ArrowDown')
    assert.equal(await focused(), 'project:website')
    await key('Enter')
    await sleep(300)
    assert.equal(await open(), false)
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.projectOffer'))).at(-1), { id: 't-plan', project: 'website' })
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.sendToProject'))).at(-1), { id: 't-plan', agent: 'claude', notes: true, state: 'in-progress', open: false, by: 'panel', project: 'website', mode: 'worktree' })
    assert.match(await notice(), /Started claude in a new workspace of website, t-plan-ws\. The task is In Progress\./)
    assert.equal((await task('t-plan')).state, 'in-progress')
    assert.equal(await pane(), null, 'still not opened')
    assert.equal(await focused(), 'row:t-plan', 'the keyboard is back on the row')

    // Work in: a new branch in its checkout. Each project is listed once per base branch, the one
    // it starts at first (dev, else main); the menu stays open. A click sends with that base.
    await sendButton('t-pack')
    await browser.click(await browser.point('.send-menu [data-send-mode="branch"]', '', true))
    await sleep(100)
    assert.equal(await open(), true, 'choosing Work in keeps the menu open')
    assert.deepEqual(await workIn(), ['worktree:false', 'branch:true'])
    assert.deepEqual(await choices(), ['bot:Orca', 'project:planning@dev', 'project:planning@main', 'project:website@main', 'none'])
    assert.match(await browser.eval<string>(`document.querySelector('[data-send-to="project:planning@dev"]').textContent`), /planningoff dev/)
    await browser.click(await browser.point('.send-menu [data-send-to="project:planning@main"]', '', true))
    await sleep(300)
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.sendToProject'))).at(-1), { id: 't-pack', agent: 'claude', notes: true, state: 'in-progress', open: false, by: 'panel', project: 'planning', mode: 'branch', base: 'main' })
    assert.match(await notice(), /Started claude in planning's checkout \(planning\), to work on a new branch t-pack-ws off main\./)

    // A click picks: a bot, to its Home Chat as a handoff, then In Progress.
    await sendButton('t-alice')
    await sleep(100)
    await browser.click(await browser.point('.send-menu [data-send-to="bot:Orca"]', '', true))
    await sleep(300)
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.send'))).at(-1), { id: 't-alice', bot: 'Orca', type: 'handoff', chat: 'home', notes: true, state: 'in-progress', by: 'panel' })
    assert.match(await notice(), /Sent to Orca in its Home Chat\. The task is In Progress\./)
    assert.equal((await task('t-alice')).handoffs.length, 1)

    // "Only move to In Progress": no send.
    const sends = (await browser.eval<unknown[]>(CALLS('tasks.send'))).length
    await sendButton('t-memo')
    await browser.click(await browser.point('.send-menu [data-send-to="none"]', '', true))
    await sleep(200)
    assert.equal((await task('t-memo')).state, 'in-progress')
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.send'))).length, sends)

    // A task a bot has keeps the plain ▷: it moves the task, no menu. (t-alice, taken back to To Do.)
    await browser.eval(`window.orca.plugin.request('tasks.update', { id: 't-alice', patch: { state: 'todo' } })`)
    await sleep(300)
    await hover('t-alice')
    assert.equal(await browser.eval(`!!document.querySelector('[data-id="t-alice"] .quick [data-send]')`), false)
    await browser.eval(`document.querySelector('[data-id="t-alice"] .quick [data-status="in-progress"]').click()`)
    await sleep(200)
    assert.equal(await open(), false)
    assert.equal((await task('t-alice')).state, 'in-progress')

    // The board's cards, from demo data: the project's bot first, then Orca; the task's project
    // first. online-store chose a branch in place last time, so Work in starts there: its bases,
    // dev first; docs-site has only main; mobile-app has no checkout in Orca. Dark too.
    await browser.load(`${base}/board?demo&theme=dark`, 1280, 800)
    await browser.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Board').click()`)
    await sleep(200)
    await sendButton('t-round01')
    await sleep(100)
    assert.deepEqual(await choices(), ['bot:online-store', 'bot:Orca', 'bot:docs-site', 'project:online-store@dev', 'project:online-store@main', 'project:docs-site@main', 'project:mobile-app', 'none'])
    assert.deepEqual(await workIn(), ['worktree:false', 'branch:true'])
    assert.equal(await browser.eval(`document.querySelector('[data-send-to="project:mobile-app"]').disabled`), true, 'no checkout: no branch in place')
    assert.equal(await pane(), null)
    await browser.shot('board-send-menu')
    await key('Escape')
    assert.deepEqual([await open(), await focused()], [false, 'row:t-round01'])
  } finally {
    await browser.close()
    server.close()
  }
})

test('the back/forward diagnostics: off by default; switched on, the start line, the thumb buttons and the Back keys go to the worker\'s log, nothing else', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  type Logged = { start?: { surface: string; views: string[]; events: string[] }; entries?: Record<string, unknown>[]; dropped?: number }
  const logged = async () => {
    await sleep(400)
    return browser.eval<Logged[]>(CALLS('tasks.navLog'))
  }
  const entries = async () => (await logged()).flatMap((c) => c.entries ?? [])
  try {
    // Off by default: the thumb button and Cmd+[ go back, and nothing is sent to the log.
    await browser.load(`${base}/sidebar`, 380, 1000)
    const quiet = await browser.point('.row', 'Reply to Alice', true)
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: quiet.x, y: quiet.y, button: 'back', buttons: 8, clickCount: 1 })
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: quiet.x, y: quiet.y, button: 'back', buttons: 0, clickCount: 1 })
    await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '[', code: 'BracketLeft', windowsVirtualKeyCode: 219, modifiers: 4 })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '[', code: 'BracketLeft', windowsVirtualKeyCode: 219, modifiers: 4 })
    assert.deepEqual(await logged(), [], 'off unless switched on')

    // Switched on (?debug-nav; agentTasksDebugNav(true) or the plugin setting do the same).
    await browser.load(`${base}/sidebar?debug-nav`, 380, 1000)
    const first = await logged()
    assert.equal(first.length, 1, 'once at the start')
    assert.equal((first[0] as { debug?: boolean }).debug, true)
    assert.deepEqual(first[0].start?.views, ['list', 'details', 'statuses', 'menus'])
    assert.deepEqual(first[0].start?.events.slice(0, 7), ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick', 'keydown', 'wheel'])
    assert.equal((first[0].start as unknown as { surface: string }).surface, 'sidebar')

    // A left click and typing are not logged.
    await browser.click(await browser.point('.row', 'Send the board memo'))
    await browser.eval(`document.querySelector('[aria-label="Close details"]').click()`)
    await browser.eval(`document.querySelector('.quick-add .input')?.focus()`)
    await browser.send('Input.insertText', { text: 'hello [' })
    await browser.eval(`document.activeElement.blur()`)
    assert.deepEqual(await entries(), [])

    // The back button, pressed over a row: its pointer events (the page cancels pointerdown, so
    // Chrome sends no mouse events after it), what the page did with each, and where.
    const at = await browser.point('.row', 'Reply to Alice', true)
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none', buttons: 0 })
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'back', buttons: 8, clickCount: 1 })
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'back', buttons: 0, clickCount: 1 })
    const thumb = (await entries()).filter((e) => e.type === 'pointerdown' || e.type === 'pointerup')
    assert.deepEqual(
      thumb.map((e) => [e.surface, e.view, e.type, e.button, e.buttons, e.pointerType, e.mods, e.target, e.taken]),
      [
        ['sidebar', 'list', 'pointerdown', 3, 8, 'mouse', '', 'row', 'stopped'],
        ['sidebar', 'list', 'pointerup', 3, 0, 'mouse', '', 'row', 'back']
      ]
    )

    // Cmd+[ (what Logi Options+ can send) and Orca's own Cmd+Alt+Left, with what the page did.
    const cmd = async (key: string, code: string, keyCode: number, modifiers: number) => {
      await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers })
    }
    await cmd('[', 'BracketLeft', 219, 4)
    await cmd('ArrowLeft', 'ArrowLeft', 37, 4 | 1)
    const keys = (await entries()).filter((e) => e.type === 'keydown')
    assert.deepEqual(keys.map((e) => [e.key, e.code, e.mods, e.taken]), [
      ['[', 'BracketLeft', 'meta', 'back'],
      ['ArrowLeft', 'ArrowLeft', 'meta+alt', 'none']
    ])

    // A sideways swipe of wheel events: one line for the burst.
    for (let i = 0; i < 6; i += 1) await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: -120, deltaY: 0 })
    const wheels = (await entries()).filter((e) => e.type === 'wheel')
    assert.equal(wheels.length, 1)
    assert.equal(wheels[0].deltaX, -120)
  } finally {
    await browser.close()
    server.close()
  }
})

test('order and start: manual or smart per view, a drop in smart order only moves the status, the Start field and chip, the start reminder switch', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const setSelect = (label: string, value: string) =>
    browser.eval(`(() => { const s = document.querySelector('select[aria-label="${label}"]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')) })()`)
  const setInput = (label: string, value: string) =>
    browser.eval(`(() => { const s = document.querySelector('input[aria-label="${label}"]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')) })()`)
  // The order is in ⋯ (since 1.0.0): its checked item, read with the menu open, then closed.
  const ORDER = `(() => { document.querySelector('.more-button').click(); const v = document.querySelector('.more-menu [aria-checked="true"][data-order]').dataset.order; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return v })()`
  const setOrder = (mode: string) => browser.eval(`(() => { document.querySelector('.more-button').click(); document.querySelector('.more-menu [data-order="${mode}"]').click(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })()`)
  try {
    await browser.load(`${base}/board`, 1280, 800)
    assert.equal(await browser.eval(ORDER), 'manual', 'manual order to start with')
    // Manual: drag "Review the Q4 plan" to the top of To Do.
    await browser.drag(await browser.point('.row', 'Review the Q4 plan'), await browser.point('.row', 'Reply to Alice'))
    assert.deepEqual((await browser.eval<Record<string, string[]>>(SECTIONS)).todo, ['t-plan', 't-alice', 't-memo'])

    // Smart: due on the run date first, then by priority; the drag order is not used.
    await setOrder('smart')
    await sleep(100)
    assert.deepEqual((await browser.eval<Record<string, string[]>>(SECTIONS)).todo, ['t-alice', 't-memo', 't-plan'])
    assert.equal(await browser.eval(`!!document.querySelector('.more-menu')`), false, 'Esc closes the menu')
    const moves = (await browser.eval<unknown[]>(CALLS('tasks.move'))).length
    // Within its status: nothing moves, and the bar says how to place it.
    await browser.drag(await browser.point('.row', 'Review the Q4 plan'), await browser.point('.row', 'Reply to Alice'))
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.move'))).length, moves)
    assert.match(await browser.eval<string>(`document.querySelector('.notice').textContent`), /Choose Manual order to drag a task into place/)
    // To another status: the status changes, and the task goes to the end of that status's manual
    // order, wherever it was dropped.
    await browser.drag(await browser.point('.row', 'Send the board memo'), await browser.point('.row', 'Load the sample data'))
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.move'))).at(-1), { id: 't-memo', state: 'in-progress', order: ['t-layers', 't-memo'] })

    // Each view keeps its own order: the board's columns are still manual.
    await browser.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Board').click()`)
    await sleep(100)
    assert.equal(await browser.eval(ORDER), 'manual')
    await browser.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'List').click()`)
    await sleep(100)
    assert.equal(await browser.eval(ORDER), 'smart')
    // Back to manual with O: the dragged order is still there.
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'o', code: 'KeyO', text: 'o' })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'o', code: 'KeyO' })
    await sleep(100)
    assert.equal(await browser.eval(ORDER), 'manual')
    assert.match(await browser.eval<string>(`document.querySelector('.notice').textContent`), /Order: manual/)
    assert.deepEqual((await browser.eval<Record<string, string[]>>(SECTIONS)).todo, ['t-plan', 't-alice'])

    // The Start field: a day, then the chip on the row; a start after the due day is refused.
    await browser.click(await browser.point('.row', 'Review the Q4 plan'))
    await setInput('Start day', '2026-11-25')
    await sleep(200)
    assert.deepEqual((await browser.eval<{ id: string; patch: unknown }[]>(CALLS('tasks.update'))).at(-1), { id: 't-plan', patch: { start: '2026-11-25', start_time: null } })
    assert.equal(await browser.eval(`document.querySelector('[data-id="t-plan"] .chip.start').textContent`), 'starts tomorrow')
    // (The stand-in's clock stands still, so the task's updated_at does too: open it again to redraw.)
    await browser.click(await browser.point('.row', 'Review the Q4 plan'))
    assert.equal(await browser.eval(`document.querySelector('input[aria-label="Due day"]').min`), '2026-11-25', 'the due picker starts at the start day')
    await setInput('Start time', '09:30')
    await sleep(200)
    assert.equal(await browser.eval(`document.querySelector('[data-id="t-plan"] .chip.start').textContent`), 'starts tomorrow 09:30')
    await setInput('Start day', '2026-11-28')
    await sleep(200)
    assert.match(await browser.eval<string>(`document.querySelector('.notice.error').textContent`), /after the due day/)
    assert.equal(await browser.eval(`window.__tasks.find((t) => t.id === 't-plan').start`), '2026-11-25')
    await browser.eval(`document.querySelector('[aria-label="Clear the start"]').click()`)
    await sleep(200)
    assert.equal(await browser.eval(`!!document.querySelector('[data-id="t-plan"] .chip.start')`), false)

    // Start reminders: in Statuses, on to start with; off goes to the worker.
    await browser.eval(`(document.querySelector('.more-button').click(), document.querySelector('[data-statuses]').click())`)
    await sleep(200)
    assert.equal(await browser.eval(`document.querySelector('input[aria-label="Start reminders"]').checked`), true)
    await browser.eval(`document.querySelector('input[aria-label="Start reminders"]').click()`)
    await sleep(200)
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.reminders'))).at(-1), { start: false })
    assert.equal(await browser.eval(`document.querySelector('input[aria-label="Start reminders"]').checked`), false)
  } finally {
    await browser.close()
    server.close()
  }
})

test('the board layout follows its width: stacked details at 700 px, docked at 1400, no sideways page scroll, keys work', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const press = async (key: string, code: string, keyCode: number, modifiers = 0, text?: string) => {
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers })
    await sleep(150)
  }
  const rect = (selector: string) => rectOf(browser, selector)
  try {
    await browser.load(`${base}/board`, 700, 900)
    assert.deepEqual(await browser.eval(`[document.documentElement.classList.contains('adaptive'), document.documentElement.dataset.details, document.documentElement.hasAttribute('data-quick-inline')]`), [true, 'stacked', false])
    assert.equal(await browser.eval(`!!document.querySelector('[data-full], [aria-label*="full screen" i]')`), false, 'no full-screen mode to switch')

    // Stacked: the list stays above the details, both showing.
    await browser.click(await browser.point('.row', 'Send the board memo'))
    const main = await rect('.main')
    const pane = await rect('.details')
    assert.ok(main.height > 150 && pane.height > 150, `${main.height} ${pane.height}`)
    assert.ok(pane.top >= main.bottom - 1, 'the details are below the list, not over it')
    assert.equal(await noSidewaysScroll(browser), true)
    // The board's five columns scroll inside the board, not the page.
    await browser.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Board').click()`)
    await sleep(100)
    assert.equal(await noSidewaysScroll(browser), true)
    assert.ok(await browser.eval<boolean>(`document.querySelector('.board').scrollWidth > document.querySelector('.board').clientWidth`), 'the columns scroll sideways inside the board')
    assert.equal(await browser.eval(`getComputedStyle(document.querySelector('.column')).minWidth`), '220px')

    // Esc closes the details; Cmd+[ goes back to the list; N puts the cursor in quick add.
    await press('Escape', 'Escape', 27)
    assert.equal(await browser.eval(`!!document.querySelector('.pane')`), false)
    await press('[', 'BracketLeft', 219, 4)
    assert.equal(await browser.eval(`document.querySelector('.row') !== null`), true, 'back to the list')
    await press('n', 'KeyN', 78, 0, 'n')
    assert.equal(await browser.eval(`document.activeElement?.getAttribute('aria-label')`), 'New task')
    await browser.eval(`document.activeElement.blur()`)

    // Wider: the details docked beside the list, a third of the width; quick add in the toolbar.
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
    await sleep(200)
    await browser.click(await browser.point('.row', 'Send the board memo'))
    assert.deepEqual(await browser.eval(`[document.documentElement.dataset.details, document.documentElement.hasAttribute('data-quick-inline')]`), ['docked', false])
    const wideMain = await rect('.main')
    const widePane = await rect('.details')
    assert.ok(widePane.left >= wideMain.right - 1 && Math.abs(widePane.right - widePane.left - 467) <= 2, `${widePane.left} ${widePane.right} ${wideMain.right}`)
    assert.equal(await noSidewaysScroll(browser), true)

    // The sidebar keeps its own narrow layout.
    await browser.load(`${base}/sidebar`, 380, 900)
    assert.equal(await browser.eval(`document.documentElement.classList.contains('adaptive')`), false)
  } finally {
    await browser.close()
    server.close()
  }
})

test('where the board opens: Board opens the place chosen last, ▾ lists the floating workspace (recommended) and the main area; the first-time step; the rename hint', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const notice = () => browser.eval<string>(`document.querySelector('.header-notice .notice')?.textContent ?? ''`)
  try {
    await browser.load(`${base}/sidebar`, 380, 900)
    // The menu: the floating workspace first, marked recommended and chosen to start with.
    await browser.eval(`document.querySelector('[aria-label="Where to open the board"]').click()`)
    await sleep(200)
    assert.deepEqual(
      await browser.eval(`[...document.querySelectorAll('.place-menu .place-item')].map((b) => [b.dataset.place, b.querySelector('.menu-name').textContent, b.classList.contains('current')])`),
      [['floating', 'Floating workspace (recommended)', true], ['main', 'Main area', false]]
    )
    assert.match(await browser.eval<string>(`document.querySelector('.place-menu .menu-hint').textContent`), /No board there yet\. In the floating workspace, press \+ and choose Open Handoff Board\./)
    // First time: the floating workspace is shown, and the one step is in the bar.
    await browser.eval(`document.querySelector('.place-menu [data-place="floating"]').click()`)
    await sleep(200)
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.openBoardFloating'))).length, 1)
    assert.match(await notice(), /full window\. No board there yet\. In the floating workspace, press \+ and choose Open Handoff Board\. It stays there\./)
    // A board there: shown again from Board, and said so.
    await browser.eval(`window.__floating = ['untitled.agenttasks']`)
    await browser.eval(`document.querySelector('[data-board-open]').click()`)
    await sleep(200)
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.openBoardFloating'))).length, 2)
    assert.match(await notice(), /The board is one of its tabs\./)
    assert.equal(await browser.eval(`!!document.querySelector('.rename-hint')`), false, 'the rename hint is the board\'s, not the sidebar\'s')
    // Orca would not show it (open already, or switched off): said so.
    await browser.eval(`window.__floatingShown = false`)
    await browser.eval(`document.querySelector('[data-board-open]').click()`)
    await sleep(200)
    assert.match(await notice(), /did not open the floating workspace/)
    // The main area, chosen in the menu, is what Board opens from then on.
    await browser.eval(`document.querySelector('[aria-label="Where to open the board"]').click()`)
    await sleep(100)
    await browser.eval(`document.querySelector('.place-menu [data-place="main"]').click()`)
    await sleep(200)
    await browser.eval(`document.querySelector('[data-board-open]').click()`)
    await sleep(200)
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.openBoard'))).length, 2)
    assert.equal(await browser.eval(`document.querySelector('.header-notice .notice').classList.contains('error')`), true, 'the main area could not open it: an error')
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.openBoardFloating'))).length, 3)
    assert.equal((await browser.eval<{ input: { set?: { place?: string } } }[]>(`window.__calls.filter((c) => c.name === 'tasks.uiState')`)).at(-1)?.input.set?.place, 'main', 'remembered')

    // The board: the rename hint while the floating workspace's board is untitled, until dismissed.
    await browser.load(`${base}/board`, 1280, 800)
    assert.equal(await browser.eval(`!!document.querySelector('.rename-hint')`), false, 'no hint without an untitled board there')
    await browser.load(`${base}/board?floating=${encodeURIComponent('Handoff Board.agenttasks')}`, 1280, 800)
    await sleep(100)
    assert.equal(await browser.eval(`!!document.querySelector('.rename-hint')`), false, 'no hint for a board already named')
    await browser.load(`${base}/board?floating=untitled.agenttasks`, 1280, 800)
    await sleep(100)
    assert.match(await browser.eval<string>(`document.querySelector('.rename-hint').textContent`), /tab in the floating workspace is called untitled\.agenttasks\. To name it Handoff Board: double-click the name on the tab/)
    // Renamed in Orca: gone when the person comes back to the board.
    await browser.eval(`window.__floating = ['Handoff Board.agenttasks']; window.dispatchEvent(new Event('focus'))`)
    await sleep(150)
    assert.equal(await browser.eval(`!!document.querySelector('.rename-hint')`), false, 'renamed: no hint')
    await browser.eval(`window.__floating = ['untitled.agenttasks']; window.dispatchEvent(new Event('focus'))`)
    await sleep(150)
    assert.equal(await browser.eval(`!!document.querySelector('.rename-hint')`), true)
    await browser.eval(`document.querySelector('[aria-label="Dismiss the hint"]').click()`)
    await sleep(100)
    assert.equal(await browser.eval(`!!document.querySelector('.rename-hint')`), false)
    assert.equal((await browser.eval<{ input: { set?: { hintDismissed?: boolean } } }[]>(`window.__calls.filter((c) => c.name === 'tasks.uiState')`)).at(-1)?.input.set?.hintDismissed, true, 'remembered')
  } finally {
    await browser.close()
    server.close()
  }
})

// The README's screenshots and the plugin page's cover and screenshots, from the made-up tasks in
// test/demo-data.ts (`?demo`) and a light and a dark theme (`?theme=`). Runs only when asked:
test('quick triage: the status menu sets priority, start and due and stays open; in the sidebar, the open task and the board; the keys', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  /** A key press with its real key code: letters, digits, Esc. */
  const key = async (name: string) => {
    const printable = name.length === 1
    const code = !printable ? name : /\d/.test(name) ? `Digit${name}` : `Key${name.toUpperCase()}`
    const vk = name === 'Escape' ? 27 : name.toUpperCase().charCodeAt(0)
    await browser.send('Input.dispatchKeyEvent', { type: printable ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, ...(printable ? { text: name } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk })
    await sleep(100)
  }
  /** The middle of the first element matching `selector`. */
  const at = (selector: string) =>
    browser.eval<{ x: number; y: number }>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('nothing matches ' + ${JSON.stringify(selector)}); el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  const updates = () => browser.eval<{ id: string; patch: Record<string, unknown> }[]>(CALLS('tasks.update'))
  const lastUpdate = async () => (await updates()).at(-1)
  const menuOpen = () => browser.eval<boolean>(`!!document.querySelector('.triage-menu')`)
  const task = (id: string) => browser.eval<Record<string, unknown>>(`(({ priority, start, due, state, due_time }) => ({ priority, start, due, state, due_time }))(window.__tasks.find((t) => t.id === ${JSON.stringify(id)}))`)
  const armed = () => browser.eval<string | null>(`document.querySelector('.triage-row.armed')?.getAttribute('aria-label') ?? null`)
  try {
    // ---- The sidebar, with the mouse: priority, then start, then due, then status, one menu ----
    await browser.load(`${base}/sidebar`, 380, 1000)
    await browser.click(await at('[data-id="t-plan"] .status-button'))
    assert.equal(await menuOpen(), true)
    // Every one-click day shows its date and weekday (the stand-in's run date is Tue 2026-11-24).
    assert.deepEqual(
      await browser.eval(`[...document.querySelectorAll('.triage-row[aria-label="Due"] .pill')].map((b) => b.textContent)`),
      ['1Wed 2026-11-25', '2Thu 2026-11-26', '3Fri 2026-11-27', 'MMon 2026-11-30', 'WTue 2026-12-01', '0Clear']
    )
    assert.equal(await browser.eval(`document.querySelector('.triage-row[aria-label="Due"] .triage-value').textContent`), 'Thu 2026-11-26', 'the due day it has, written out')
    await browser.click(await browser.point('.triage-menu .pill', 'High'))
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { priority: 'high' }, undo: 'Priority high on "Review the Q4 plan"' })
    assert.equal(await menuOpen(), true, 'the menu stays open for the next change')
    assert.equal(await browser.eval(`document.querySelector('[aria-label="Priority High"]').classList.contains('current')`), true)
    // Start days after the due day (Thu 2026-11-26) cannot be picked, and say why.
    assert.deepEqual(await browser.eval(`[...document.querySelectorAll('.triage-row[aria-label="Start"] .pill:disabled')].map((b) => b.getAttribute('aria-label'))`), ['Start Fri 2026-11-27', 'Start Mon 2026-11-30', 'Start Tue 2026-12-01', 'Clear the start'])
    assert.match(await browser.eval<string>(`document.querySelector('[aria-label="Start Fri 2026-11-27"]').title`), /after the due day/)
    await browser.click(await at('.triage-menu [aria-label="Start Wed 2026-11-25"]'))
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { start: '2026-11-25', start_time: null }, undo: 'Start Wed 2026-11-25 on "Review the Q4 plan"' })
    await browser.click(await at('.triage-menu [aria-label="Due Tue 2026-12-01"]'))
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { due: '2026-12-01', due_time: null }, undo: 'Due Tue 2026-12-01 on "Review the Q4 plan"' })
    await browser.click(await browser.point('.triage-menu .menu-item', 'In Progress'))
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { state: 'in-progress' }, undo: 'In Progress on "Review the Q4 plan"' })
    assert.equal(await menuOpen(), true, 'a status too keeps it open')
    assert.deepEqual(await task('t-plan'), { priority: 'high', start: '2026-11-25', due: '2026-12-01', state: 'in-progress', due_time: null })
    assert.equal(await browser.eval(`document.querySelector('.triage-row[aria-label="Start"] .triage-value').textContent`), 'Wed 2026-11-25')
    await browser.shot('sidebar-triage')
    // The row shows it at once: under In Progress, with its chips.
    assert.ok((await browser.eval<Record<string, string[]>>(SECTIONS))['in-progress'].includes('t-plan'))
    assert.match(await browser.eval<string>(`document.querySelector('.row[data-id="t-plan"]').textContent`), /! high/)
    // The date picker: a day picked there is set like the others.
    await browser.eval(`(() => { const i = document.querySelector('.triage-menu input[data-field="due"]'); i.value = '2026-12-31'; i.dispatchEvent(new Event('change')) })()`)
    await sleep(150)
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { due: '2026-12-31', due_time: null }, undo: 'Due Thu 2026-12-31 on "Review the Q4 plan"' })
    // A field emptied while a segment is retyped clears nothing (Clear or 0 does).
    const count = (await updates()).length
    await browser.eval(`(() => { const i = document.querySelector('.triage-menu input[data-field="due"]'); i.value = ''; i.dispatchEvent(new Event('change')) })()`)
    await sleep(150)
    assert.equal((await updates()).length, count)
    // The arrows move between the entries and never land in a date field, where they would step the day.
    for (let i = 0; i < 30; i += 1) {
      await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
      assert.notEqual(await browser.eval(`document.activeElement?.tagName`), 'INPUT', `ArrowDown ${i + 1}`)
    }
    assert.equal((await updates()).length, count)
    // A reload while a date field has the focus leaves the field (and its calendar) alone.
    await browser.eval(`document.querySelector('.triage-menu input[data-field="start"]').focus()`)
    await browser.eval(`orca.plugin.request('tasks.update', { id: 't-memo', patch: { notes: 'x' } })`)
    await sleep(200)
    assert.equal(await browser.eval(`document.activeElement?.dataset.field`), 'start')
    // A day picked there shows in the menu (and its choices check against it) once the field is left.
    await browser.eval(`(() => { const i = document.activeElement; i.value = '2026-11-27'; i.dispatchEvent(new Event('change')) })()`)
    await sleep(200)
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { start: '2026-11-27', start_time: null }, undo: 'Start Fri 2026-11-27 on "Review the Q4 plan"' })
    await browser.eval(`document.activeElement.blur()`)
    await sleep(100)
    assert.equal(await browser.eval(`document.querySelector('.triage-row[aria-label="Start"] .triage-value').textContent`), 'Fri 2026-11-27')
    assert.equal(await browser.eval(`document.querySelector('[aria-label="Start Fri 2026-11-27"]').classList.contains('current')`), true)
    await key('Escape')
    assert.equal(await menuOpen(), false)
    // Clicking elsewhere closes it too.
    await browser.click(await at('[data-id="t-plan"] .status-button'))
    await browser.click({ x: 5, y: 995 })
    assert.equal(await menuOpen(), false)

    // ---- The open task: the dot beside its status opens the same menu ----
    await browser.click(await browser.point('.row', 'Reply to Alice'))
    await browser.click(await at('.details .status-button'))
    assert.equal(await menuOpen(), true)
    await browser.click(await at('.triage-menu [aria-label="Clear the due day"]'))
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { due: null, due_time: null }, undo: 'No due day on "Reply to Alice"' })
    assert.equal(await browser.eval(`document.querySelector('.details [aria-label="Due day"]').value`), '', 'the details show it')
    await browser.shot('sidebar-triage-details')
    await key('Escape')
    await browser.eval(`document.querySelector('[aria-label="Close details"]').click()`)
    await sleep(100)

    // ---- The keys ----
    await browser.load(`${base}/sidebar`, 380, 1000)
    await key('j')
    assert.equal(await browser.eval(`document.querySelector('.row.cursor')?.dataset.id`), 't-alice')
    const before = (await updates()).length
    await key('2')
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { priority: 'high' }, undo: 'Priority high on "Reply to Alice"' }, '2: high, without opening anything')
    assert.equal(await menuOpen(), false)
    await key('t')
    assert.equal(await menuOpen(), true, 'T opens the menu')
    await key('3')
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { priority: 'medium' }, undo: 'Priority medium on "Reply to Alice"' })
    await key('d')
    assert.equal(await armed(), 'Due', 'D arms the due row')
    await key('w')
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { due: '2026-12-01', due_time: null }, undo: 'Due Tue 2026-12-01 on "Reply to Alice"' })
    assert.equal(await armed(), null, 'one day per D')
    await key('s')
    await key('m')
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { start: '2026-11-30', start_time: null }, undo: 'Start Mon 2026-11-30 on "Reply to Alice"' })
    await key('s')
    await key('p')
    assert.equal(await browser.eval(`document.activeElement?.dataset.field`), 'start', 'S P: the start date picker has the focus')
    // Esc closes the browser's calendar first, where it opened, then the menu.
    await key('Escape')
    if (await menuOpen()) await key('Escape')
    assert.equal(await menuOpen(), false)
    assert.deepEqual((await updates()).length, before + 4)
    // D on the task opens the menu with the due row armed; Esc disarms first, then closes.
    await key('d')
    assert.deepEqual([await menuOpen(), await armed()], [true, 'Due'])
    await key('Escape')
    assert.deepEqual([await menuOpen(), await armed()], [true, null])
    await key('d')
    await key('0')
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { due: null, due_time: null }, undo: 'No due day on "Reply to Alice"' })
    // X, P and C in the menu, as on the task.
    await key('p')
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { state: 'pending' }, undo: 'Pending on "Reply to Alice"' })
    await key('p')
    assert.deepEqual(await lastUpdate(), { id: 't-alice', patch: { state: 'todo' }, undo: 'To Do on "Reply to Alice"' })
    await key('x')
    assert.deepEqual((await browser.eval<unknown[]>(CALLS('tasks.setDone'))).at(-1), { id: 't-alice', done: true, undo: 'Done on "Reply to Alice"' })
    assert.equal(await menuOpen(), true)
    await key('t')
    assert.equal(await menuOpen(), false, 'T closes it again')
    assert.deepEqual(await task('t-alice'), { priority: 'medium', start: '2026-11-30', due: null, state: 'done', due_time: null })
    // A start after the due day is refused before anything is sent, with the reason.
    await key('j')
    assert.equal(await browser.eval(`document.querySelector('.row.cursor')?.dataset.id`), 't-memo')
    const sent = (await updates()).length
    await key('s')
    await key('w')
    assert.equal((await updates()).length, sent)
    assert.match(await browser.eval<string>(`document.querySelector('.notice.error').textContent`), /Not set: the start day \(2026-12-01\) is after the due day \(2026-11-25\)/)
    await key('Escape')

    // ---- The board: the card's dot ----
    await browser.load(`${base}/board`, 1400, 800)
    await key('v')
    await browser.click(await at('.card[data-id="t-plan"] .status-button'))
    assert.equal(await menuOpen(), true)
    await browser.click(await browser.point('.triage-menu .pill', 'Urgent'))
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { priority: 'urgent' }, undo: 'Priority urgent on "Review the Q4 plan"' })
    await browser.click(await at('.triage-menu [aria-label="Due Mon 2026-11-30"]'))
    assert.deepEqual(await lastUpdate(), { id: 't-plan', patch: { due: '2026-11-30', due_time: null }, undo: 'Due Mon 2026-11-30 on "Review the Q4 plan"' })
    assert.equal(await menuOpen(), true)
    assert.ok(await browser.eval(`document.querySelector('.card[data-id="t-plan"]').classList.contains('menu-open')`), 'its card stays marked')
    await browser.shot('board-triage')
    // The board's keys: the cursor, then S 1.
    await key('Escape')
    await key('j')
    const cursor = await browser.eval<string>(`document.querySelector('.card.cursor').dataset.id`)
    await key('s')
    await key('1')
    const named = await browser.eval<string>(`window.__tasks.find((t) => t.id === '${cursor}').title`)
    assert.deepEqual(await lastUpdate(), { id: cursor, patch: { start: '2026-11-25', start_time: null }, undo: `Start Wed 2026-11-25 on "${named}"` })
  } finally {
    await browser.close()
    server.close()
  }
})

test('Triage with AI: the action on To Do, the review list, accept one without moving the rows, edit, skip, accept all shown, undo; cancel, timeout and Claude Code missing', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const review = () => browser.eval<string>(`document.querySelector('.ai-triage')?.textContent ?? ''`)
  const rows = () => browser.eval<string[]>(`[...document.querySelectorAll('.triage-row')].map((r) => r.dataset.id)`)
  const inRow = (id: string, label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('.triage-row[data-id="${id}"] button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no ${label} on ${id}'); b.click() })()`)
  const press = (label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click() })()`)
  const escape = async () => {
    await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await sleep(100)
  }
  try {
    await browser.load(`${base}/sidebar`, 380, 1000)
    // One button, in the top area.
    assert.deepEqual(await browser.eval(`[...document.querySelectorAll('.triage-ai')].map((b) => [b.closest('.header') !== null, b.getAttribute('aria-label')])`), [[true, 'Triage with AI']])
    await press('Triage with AI')
    assert.match(await review(), /Asking Claude Code which open tasks look like duplicates, and about the 3 tasks in To Do…/)
    assert.match(await review(), /0:0\d/, 'the time taken shows while it runs')
    await sleep(500)
    assert.match(await review(), /3 suggestions for 3 To Do tasks · 0 accepted\. Nothing changes until you accept\./)
    assert.match(await browser.eval<string>(`document.querySelector('.triage-row[data-id="t-alice"]').textContent`), /PriorityNone→HighStart—→Tue 2026-11-24/)
    assert.match(await review(), /Suggests Cancelled: only if you confirm\./)
    assert.match(await review(), /1 part of the answer dropped by the checks/)
    assert.deepEqual(await browser.eval(CALLS('tasks.applyTriage')), [], 'nothing changed before accepting')
    const order = await rows()
    // Task keys do nothing to the tasks behind the review.
    for (const key of ['x', '1', 'c']) {
      await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: `Key${key.toUpperCase()}`, text: key })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: `Key${key.toUpperCase()}` })
    }
    await sleep(100)
    assert.deepEqual([...(await browser.eval<unknown[]>(CALLS('tasks.setDone'))), ...(await browser.eval<unknown[]>(CALLS('tasks.update')))], [], 'no task changed by a key')

    // Accept one: only that task, and the rows stay where they are.
    const applied = async () => (await browser.eval<{ items: { id: string; changes: unknown }[] }[]>(CALLS('tasks.applyTriage'))).map((c) => c.items.map((i) => [i.id, i.changes]))
    await inRow('t-memo', 'Accept')
    await sleep(200)
    assert.deepEqual(await applied(), [[['t-memo', { start: '2026-11-25' }]]])
    assert.deepEqual(await rows(), order, 'accepting does not reorder the list')
    assert.match(await browser.eval<string>(`document.querySelector('.triage-row[data-id="t-memo"]').textContent`), /✓ Accepted/)
    assert.match(await browser.eval<string>(`window.__tasks.find((t) => t.id === 't-memo').notes`), /AI triage Tue 2026-11-24: start Wed 2026-11-25/)
    assert.match(await review(), /1 accepted/)

    // Skip one; the close flag is never part of Accept all.
    await inRow('t-plan', 'Skip')
    await sleep(50)
    assert.match(await browser.eval<string>(`document.querySelector('.triage-row[data-id="t-plan"]').textContent`), /Skipped/)
    // Edit one: the priority as the person chose.
    await inRow('t-alice', 'Edit')
    await sleep(50)
    await browser.eval(`(() => { const s = document.querySelector('.triage-row[data-id="t-alice"] select'); s.value = 'urgent'; s.dispatchEvent(new Event('change')) })()`)
    assert.match(await review(), /Accept all shown \(0\)/, 'a row being edited is not taken by Accept all')
    await inRow('t-alice', 'Accept as edited')
    await sleep(200)
    assert.deepEqual((await applied()).at(-1), [['t-alice', { priority: 'urgent', start: '2026-11-24' }]])
    assert.deepEqual(await rows(), order)
    await browser.shot('sidebar-ai-triage')
    // Everything cleared in Edit: nothing is sent, the row is skipped.
    const before = (await applied()).length
    await inRow('t-plan', 'Edit')
    await sleep(50)
    await browser.eval(`(() => { const s = document.querySelector('.triage-row[data-id="t-plan"] select'); s.value = ''; s.dispatchEvent(new Event('change')) })()`)
    await inRow('t-plan', 'Accept as edited')
    await sleep(100)
    assert.equal((await applied()).length, before)
    assert.match(await browser.eval<string>(`document.querySelector('.triage-row[data-id="t-plan"]').textContent`), /Skipped/)

    // Undo last triage: both accepted rows wait again; then Accept all shown takes them, not the skipped one.
    await press('Undo last triage')
    await sleep(200)
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.undoTriage'))).length, 1)
    assert.match(await browser.eval<string>(`document.querySelector('.notice')?.textContent ?? ''`), /Put back 2 tasks as they were before Triage with AI/)
    assert.equal(await browser.eval(`window.__tasks.find((t) => t.id === 't-memo').start ?? null`), null)
    await press('Accept all shown (2)')
    await sleep(200)
    const all = (await applied()).at(-1) ?? []
    assert.deepEqual(all.map(([id]) => id).sort(), ['t-alice', 't-memo'], 'the waiting rows, as edited, not the skipped one')
    assert.deepEqual(all.find(([id]) => id === 't-alice')?.[1], { priority: 'urgent', start: '2026-11-24' })
    assert.deepEqual(await rows(), order)
    await inRow('t-plan', 'Restore')
    await inRow('t-plan', 'Mark Cancelled')
    await sleep(200)
    assert.deepEqual((await applied()).at(-1), [['t-plan', { priority: 'low', state: 'cancelled' }]], 'closing only when the person confirms')
    // Esc closes the review.
    await escape()
    assert.equal(await review(), '')

    // Cancel while it runs: the worker is told, nothing changes.
    await browser.eval(`window.__triageMode = 'slow'`)
    await press('Triage with AI')
    await sleep(100)
    await press('Cancel')
    await sleep(150)
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.cancelTriage'))).length, 1)
    assert.match(await browser.eval<string>(`document.querySelector('.notice')?.textContent ?? ''`), /Triage with AI was cancelled\. Nothing changed\./)
    assert.equal(await review(), '')

    // Claude Code missing, and too slow: what happened and what to do, with Try again.
    await browser.eval(`window.__triageMode = 'missing'`)
    await press('Triage with AI')
    await sleep(400)
    assert.match(await review(), /Claude Code is not available.*was not found.*Install it/s)
    await browser.eval(`window.__triageMode = 'timeout'`)
    await press('Try again')
    await sleep(400)
    assert.match(await review(), /Claude Code took too long.*did not answer within 180 s.*--limit 20/s)
    await browser.shot('sidebar-ai-triage-timeout')
    await browser.eval(`window.__triageMode = null`)
    await escape()

    // The board: the one button in the toolbar (none on the columns), the review in place of the columns.
    await browser.load(`${base}/board`, 1400, 900)
    await press('Board')
    await sleep(100)
    assert.deepEqual(await browser.eval(`[...document.querySelectorAll('.triage-ai')].map((b) => [b.closest('.toolbar') !== null, b.textContent.trim()])`), [[true, 'Triage with AI']])
    assert.equal(await browser.eval(`document.querySelectorAll('.column-head button').length`), 0)
    await press('Triage with AI')
    await sleep(400)
    assert.equal((await rows()).length, 3)
  } finally {
    await browser.close()
    server.close()
  }
})

test('Triage with AI comes back: a run going when the panel is left shows again then its review; decisions are kept; Close stays closed; the header offers the waiting rows; a task changed meanwhile', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const review = () => browser.eval<string>(`document.querySelector('.ai-triage')?.textContent ?? ''`)
  const row = (id: string) => browser.eval<string>(`document.querySelector('.triage-row[data-id="${id}"]')?.textContent ?? ''`)
  const inRow = (id: string, label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('.triage-row[data-id="${id}"] button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no ${label} on ${id}'); b.click() })()`)
  const press = (label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click() })()`)
  const header = () => browser.eval<string[]>(`[...document.querySelectorAll('.triage-ai')].map((b) => b.getAttribute('aria-label'))`)
  // Leaving the panel and coming back: the page is loaded again; the worker (and what it keeps) stays.
  const comeBack = async (surface = 'sidebar') => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: surface === 'sidebar' ? 380 : 1400, height: 1000, deviceScaleFactor: 1, mobile: false })
    await browser.send('Page.navigate', { url: `${base}/${surface}?keep` })
    for (let i = 0; i < 100 && !(await browser.eval<boolean>(`!!document.querySelector('.row, .card, .ai-triage')`).catch(() => false)); i += 1) await sleep(50)
    await sleep(300)
  }
  try {
    await browser.load(`${base}/sidebar?keep`, 380, 1000)
    // 1. A run going: leaving does not stop it; coming back shows its progress, then its review.
    await browser.eval(`window.__triageDelay = 1500`)
    await press('Triage with AI')
    await sleep(200)
    assert.match(await review(), /Asking Claude Code which open tasks look like duplicates, and about the 3 tasks in To Do…/)
    await comeBack()
    assert.match(await review(), /Asking Claude Code which open tasks look like duplicates, and about the 3 tasks in To Do…/, 'the run going shows again')
    assert.deepEqual(await browser.eval(CALLS('tasks.cancelTriage')), [], 'leaving cancels nothing')
    assert.deepEqual(await browser.eval(CALLS('tasks.suggestTriage')), [], 'it does not start another run')
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.awaitTriage'))).length, 1, 'it follows the run going')
    await sleep(1600)
    assert.match(await review(), /3 suggestions for 3 To Do tasks · 0 accepted/)

    // 2. Decisions are kept: accepted, skipped, edited, waiting, as left; in the board too.
    await inRow('t-memo', 'Accept')
    await sleep(200)
    await inRow('t-plan', 'Skip')
    await inRow('t-alice', 'Edit')
    await sleep(100)
    await comeBack()
    assert.match(await row('t-memo'), /✓ Accepted/)
    assert.match(await row('t-plan'), /Skipped/)
    assert.equal(await browser.eval(`!!document.querySelector('.triage-row[data-id="t-alice"] .triage-edit')`), true, 'the row being edited is open again')
    assert.match(await review(), /1 accepted/)
    await comeBack('board')
    assert.match(await row('t-plan'), /Skipped/, 'the board shows the same review')
    await inRow('t-alice', 'Cancel')
    await sleep(100)

    // 3. Close: it does not come back by itself, and the To Do header offers the waiting row.
    await press('Close')
    await sleep(100)
    await comeBack()
    assert.equal(await review(), '', 'a closed review stays closed')
    assert.deepEqual(await header(), ['Triage with AI: review, 1 waiting'])
    assert.equal(await browser.eval(`document.querySelector('.triage-ai .triage-count')?.textContent`), '1')
    await press('Triage with AI: review, 1 waiting')
    await sleep(200)
    assert.match(await row('t-memo'), /✓ Accepted/)
    assert.match(await row('t-plan'), /Skipped/)
    await comeBack()
    assert.match(await review(), /1 accepted/, 'shown again from the header, it comes back again')

    // 4. A task changed meanwhile: its suggestion is stale, nothing waits, so the review does not
    //    come back and the header offers a run instead.
    await browser.eval(`window.orca.plugin.request('tasks.update', { id: 't-alice', patch: { title: 'Reply to Alice about the date' } })`)
    await sleep(100)
    assert.match(await row('t-alice'), /Changed since.*left as it is/s)
    assert.equal(await browser.eval(`[...document.querySelectorAll('.triage-row[data-id="t-alice"] button')].length`), 0, 'nothing to accept on a stale row')
    assert.match(await review(), /Accept all shown \(0\)/)
    await comeBack()
    assert.equal(await review(), '', 'nothing waits: it does not come back')
    assert.deepEqual(await header(), ['Triage with AI'])

    // 5. Once every row is decided, it does not come back either.
    await browser.eval(`sessionStorage.clear()`)
    await comeBack()
    await browser.eval(`window.__triageDelay = 50`)
    await press('Triage with AI')
    await sleep(300)
    await press('Accept all shown')
    await sleep(200)
    assert.match(await review(), /3 accepted/)
    await comeBack()
    assert.equal(await review(), '')
    assert.deepEqual(await header(), ['Triage with AI'])
  } finally {
    await browser.close()
    server.close()
  }
})

test('In Progress in the triage review: a Status row with why, Edit can leave the move out, Accept all shown takes it, ⌘Z puts the task back in To Do', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const row = (id: string) => browser.eval<string>(`document.querySelector('.triage-row[data-id="${id}"]')?.textContent ?? ''`)
  const press = (label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click() })()`)
  const key = async (name: string, mods = 0) => {
    const code = name.length === 1 ? `Key${name.toUpperCase()}` : name
    const text = name.length === 1 && !(mods & 6) ? name : null
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: name.length === 1 ? name.toUpperCase().charCodeAt(0) : 13, modifiers: mods, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers: mods })
    await sleep(200)
  }
  const stateOf = (id: string) => browser.eval<string>(`window.__tasks.find((t) => t.id === '${id}').state`)
  const applied = () => browser.eval<{ items: { id: string; changes?: Record<string, string> }[] }[]>(CALLS('tasks.applyTriage'))
  try {
    await browser.load(`${base}/sidebar`, 420, 1000)
    await browser.eval(`window.__triagePlan = { 't-alice': { changes: { start: '2026-11-24', state: 'in-progress' }, progress_reason: 'Its start day has come and the reply is half written.', reason: 'Work on it is under way.', confidence: 0.8 } }`)
    await press('Triage with AI')
    await sleep(500)
    const lines = () => browser.eval<string[]>(`[...document.querySelectorAll('.triage-row[data-id="t-alice"] .change')].map((c) => c.textContent)`)
    assert.deepEqual(await lines(), ['Start—→Tue 2026-11-24', 'StatusTo Do→In ProgressIts start day has come and the reply is half written.'])
    assert.match(await row('t-alice'), /Work on it is under way\./)
    // Edit: the move is a checkbox, on as suggested; off, the row keeps the rest.
    await browser.eval(`document.querySelector('.triage-row[data-id="t-alice"]').focus()`)
    await key('e')
    const box = `[...document.querySelectorAll('.triage-row[data-id="t-alice"] .check-line')].find((l) => l.textContent === 'Move to In Progress').querySelector('input')`
    assert.equal(await browser.eval(`${box}.checked`), true)
    await browser.eval(`(() => { const b = ${box}; b.checked = false; b.dispatchEvent(new Event('change')) })()`)
    await key('Escape')
    // Accept all shown takes it with the other change rows, in one write.
    await press('Accept all shown')
    await sleep(200)
    const all = (await applied()).at(-1)?.items ?? []
    assert.deepEqual(all.find((i) => i.id === 't-alice')?.changes, { start: '2026-11-24', state: 'in-progress' }, 'Esc left the editor without its edit')
    assert.equal(await stateOf('t-alice'), 'in-progress')
    assert.match(await row('t-alice'), /✓ Accepted/)
    // ⌘Z: back in To Do, the row waits again.
    await key('z', 4)
    assert.equal(await stateOf('t-alice'), 'todo')
    assert.doesNotMatch(await row('t-alice'), /✓ Accepted/)
  } finally {
    await browser.close()
    server.close()
  }
})

test('In Progress on a triage row: the button and I move the task there at once, the row shows it, ⌘Z puts it back with a notice; never on a duplicate row', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const row = (id: string) => browser.eval<string>(`document.querySelector('.triage-row[data-id="${id}"]')?.textContent ?? ''`)
  const buttons = (id: string) => browser.eval<string[]>(`[...document.querySelectorAll('.triage-row[data-id="${id}"] .triage-actions button')].map((b) => b.textContent)`)
  const press = (label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click() })()`)
  const key = async (name: string, mods = 0) => {
    const code = name.length === 1 ? `Key${name.toUpperCase()}` : name
    const text = name.length === 1 && !(mods & 6) ? name : null
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: name.length === 1 ? name.toUpperCase().charCodeAt(0) : 13, modifiers: mods, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers: mods })
    await sleep(200)
  }
  const stateOf = (id: string) => browser.eval<string>(`window.__tasks.find((t) => t.id === '${id}').state`)
  try {
    await browser.load(`${base}/sidebar`, 420, 1000)
    await browser.eval(`window.__merges = true`)
    await press('Triage with AI')
    await sleep(500)
    assert.deepEqual(await buttons('t-alice'), ['AcceptA', 'EditE', 'SkipS', 'DoneX', 'In ProgressI', 'Delete⌫'])
    assert.ok(!(await buttons('merge:t-memo')).some((b) => b.startsWith('In Progress')), 'not on a duplicate row')
    // The button: the task moves at once, the row says so and has nothing left to press.
    await browser.eval(`[...document.querySelectorAll('.triage-row[data-id="t-alice"] button')].find((b) => b.textContent.startsWith('In Progress')).click()`)
    await sleep(300)
    assert.equal(await stateOf('t-alice'), 'in-progress')
    assert.match(await row('t-alice'), /✓ In Progress/)
    assert.deepEqual(await buttons('t-alice'), [])
    assert.equal(await browser.eval(`getComputedStyle(document.querySelector('.triage-row[data-id="t-alice"] .changes')).opacity`), '0.5', 'its suggested changes dimmed: not applied')
    assert.equal(await browser.eval(`window.__tasks.find((t) => t.id === 't-alice').notes`), '', 'no AI triage line')
    // ⌘Z: back in To Do, the notice names it, the row waits again.
    await key('z', 4)
    assert.equal(await stateOf('t-alice'), 'todo')
    assert.match(await browser.eval<string>(`document.querySelector('.notice').textContent`), /Undid: In Progress on "Reply to Alice"/)
    assert.doesNotMatch(await row('t-alice'), /✓ In Progress/)
    // I on the focused row does the same.
    await browser.eval(`document.querySelector('.triage-row[data-id="t-plan"]').focus()`)
    await key('i')
    assert.equal(await stateOf('t-plan'), 'in-progress')
    assert.match(await row('t-plan'), /✓ In Progress/)
  } finally {
    await browser.close()
    server.close()
  }
})

test('Delete in the triage review: asks once in the row, Keep it and Esc keep the task, Accept all shown never deletes, undo puts the task back in its place, and a deleted row comes back as deleted', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const row = (id: string) => browser.eval<string>(`document.querySelector('.triage-row[data-id="${id}"]')?.textContent ?? ''`)
  const inRow = (id: string, label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('.triage-row[data-id="${id}"] button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no ${label} on ${id}'); b.click() })()`)
  const press = (label: string) => browser.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click() })()`)
  const ids = () => browser.eval<string[]>(`window.__tasks.map((t) => t.id)`)
  const applied = async () => (await browser.eval<{ items: { id: string; delete?: boolean }[] }[]>(CALLS('tasks.applyTriage'))).map((c) => c.items.map((i) => `${i.id}${i.delete ? ':delete' : ''}`))
  try {
    await browser.load(`${base}/sidebar?keep`, 420, 1000)
    const order = await ids()
    await press('Triage with AI')
    await sleep(500)
    // The AI's flag: shown with its reason; only the person's press deletes.
    assert.match(await row('t-plan'), /Looks safe to delete: Another plan replaced it\. Delete below if you agree\./)
    // Delete asks once, in the row; Keep it keeps the task.
    await inRow('t-alice', 'Delete')
    await sleep(50)
    assert.match(await row('t-alice'), /Delete "Reply to Alice"\? Undo last triage puts it back\./)
    assert.equal(await browser.eval(`document.activeElement?.firstChild?.textContent`), 'Delete task', 'the confirm takes the focus')
    await inRow('t-alice', 'Keep it')
    await sleep(50)
    assert.doesNotMatch(await row('t-alice'), /Delete "Reply to Alice"\?/)
    // Esc answers No before it closes the review.
    await inRow('t-alice', 'Delete')
    await sleep(50)
    await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await sleep(100)
    assert.doesNotMatch(await row('t-alice'), /Delete "Reply to Alice"\?/)
    assert.notEqual(await row('t-alice'), '', 'the review is still shown')
    assert.deepEqual(await applied(), [], 'nothing deleted by asking')
    // Delete task: the task goes, the row says Deleted.
    await inRow('t-alice', 'Delete')
    await sleep(50)
    await inRow('t-alice', 'Delete task')
    await sleep(200)
    assert.deepEqual(await applied(), [['t-alice:delete']])
    assert.equal((await ids()).includes('t-alice'), false)
    assert.match(await row('t-alice'), /Deleted/)
    // Leaving and coming back while rows still wait: the deleted row is shown as deleted.
    await browser.send('Page.navigate', { url: `${base}/sidebar?keep` })
    await sleep(600)
    assert.match(await row('t-alice'), /Deleted/)
    // Accept all shown never deletes, also the task the AI flagged.
    await press('Accept all shown')
    await sleep(200)
    assert.deepEqual((await applied()).at(-1)?.sort(), ['t-memo', 't-plan'])
    assert.equal((await ids()).includes('t-plan'), true)
    // Undo last triage: the deleted task back in its place, with the run's other changes undone.
    await press('Undo last triage')
    await sleep(200)
    assert.deepEqual(await ids(), order)
    assert.doesNotMatch(await row('t-alice'), /Deleted/)
    assert.equal(await browser.eval(`window.__tasks.find((t) => t.id === 't-memo').start ?? null`), null)
  } finally {
    await browser.close()
    server.close()
  }
})

test('the Triage with AI review by keys: move past decided rows, accept, edit with the quick-triage keys, skip and restore, done, delete with its confirm, the whole run behind a confirm, not while typing; after coming back and on the board', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const VK: Record<string, number> = { Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35, Delete: 46, Backspace: 8 }
  /** A key press with its real key code; `shift` holds Shift. */
  const key = async (name: string, shift = false) => {
    const printable = name.length === 1
    const code = !printable ? name : /\d/.test(name) ? `Digit${name}` : `Key${name.toUpperCase()}`
    const vk = VK[name] ?? name.toUpperCase().charCodeAt(0)
    const modifiers = shift ? 8 : 0
    // Enter carries its text, as a real keyboard's does: a focused button takes it as a press.
    const text = printable ? name : name === 'Enter' ? '\r' : null
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers })
    await sleep(120)
  }
  const focused = () => browser.eval<string | null>(`document.querySelector('.triage-row.focused')?.dataset.id ?? null`)
  const hasFocus = () => browser.eval<string | null>(`document.activeElement?.closest('.triage-row')?.dataset.id ?? null`)
  const row = (id: string) => browser.eval<string>(`document.querySelector('.triage-row[data-id="${id}"]')?.textContent ?? ''`)
  const keysOn = (selector: string) => browser.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((k) => k.textContent)`)
  const items = async () => (await browser.eval<{ items: { id: string; changes?: unknown; done?: boolean; delete?: boolean }[] }[]>(CALLS('tasks.applyTriage'))).map((c) => c.items.map((i) => [i.id, i.delete ? 'delete' : i.done ? 'done' : i.changes]))
  const task = (id: string) => browser.eval<{ state: string; priority: string } | null>(`window.__tasks.find((t) => t.id === '${id}') ?? null`)
  try {
    await browser.load(`${base}/sidebar?keep`, 420, 1100)
    await browser.eval(`document.querySelector('.triage-ai').click()`)
    await sleep(600)
    // Each key shows beside its button; with no row focused, a line says how to start.
    assert.deepEqual(await keysOn('.triage-row[data-id="t-alice"] .triage-actions kbd'), ['A', 'E', 'S', 'X', 'I', '⌫'])
    assert.deepEqual(await keysOn('.triage-head kbd'), ['Esc'], 'Close; Undo last triage shows U once there is something to undo')
    assert.deepEqual(await keysOn('.triage-bar kbd'), ['⇧A'])
    assert.match(await browser.eval<string>(`document.querySelector('.triage-keys')?.textContent ?? ''`), /↓ or J picks a row/)
    assert.equal(await focused(), null)

    // Moving: J and K, the arrows, Home and End; the rows never move.
    const order = await browser.eval<string[]>(`[...document.querySelectorAll('.ai-triage .triage-row')].map((r) => r.dataset.id)`)
    assert.deepEqual(order, ['t-alice', 't-memo', 't-plan'])
    await key('j')
    assert.deepEqual([await focused(), await hasFocus()], ['t-alice', 't-alice'], 'a visible ring, and the keyboard focus')
    assert.equal(await browser.eval(`!!document.querySelector('.triage-keys')`), false, 'the starting line goes once a row is focused')
    await key('k')
    assert.equal(await focused(), 't-alice', 'stays at the top')
    await key('ArrowDown')
    assert.equal(await focused(), 't-memo')
    await key('End')
    assert.equal(await focused(), 't-plan')
    await key('Home')
    assert.equal(await focused(), 't-alice')

    // Not while typing: in quick add, A is a letter.
    await browser.eval(`document.querySelector('input[aria-label="New task"]').focus()`)
    const box = await browser.eval<string>(`document.activeElement?.tagName ?? ''`)
    assert.equal(box, 'INPUT')
    await key('a')
    await key('x')
    assert.deepEqual(await items(), [], 'nothing accepted or marked done while typing')
    await key('Escape')
    assert.notEqual(await row('t-alice'), '', 'Esc in the box leaves it; the review stays')
    await browser.eval(`document.querySelector('.ai-triage .triage-row[data-id="t-alice"]').focus()`)

    // E: the editor, changed with the quick-triage keys, Enter accepts it.
    await key('e')
    assert.equal(await browser.eval(`!!document.querySelector('.triage-row[data-id="t-alice"] .triage-edit')`), true)
    assert.deepEqual(await keysOn('.triage-row[data-id="t-alice"] .triage-edit > label > kbd'), ['1 2 3 4 0', 'S', 'D'])
    await key('1')
    assert.equal(await browser.eval(`document.querySelector('.triage-row[data-id="t-alice"] select').value`), 'urgent')
    await key('d')
    assert.equal(await browser.eval(`document.querySelector('.triage-edit label.armed')?.textContent`), 'DDue')
    assert.match(await browser.eval<string>(`document.querySelector('.triage-days')?.textContent ?? ''`), /1Wed 2026-11-25.*MMon 2026-11-30.*Ppick a day.*0as it is/)
    await key('m')
    assert.equal(await browser.eval(`document.querySelector('.triage-row[data-id="t-alice"] input[data-field="due"]').value`), '2026-11-30')
    assert.equal(await browser.eval(`!!document.querySelector('.triage-days')`), false, 'a day used up D')
    await key('s')
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.triage-edit label.armed')`), false, 'Esc unmarks the date row first')
    assert.equal(await browser.eval(`!!document.querySelector('.triage-row[data-id="t-alice"] .triage-edit')`), true, 'and keeps the editor')
    await key('s')
    await key('0')
    assert.equal(await browser.eval(`document.querySelector('.triage-row[data-id="t-alice"] input[data-field="start"]').value`), '', '0 clears the field')
    await key('x')
    assert.deepEqual(await items(), [], 'X is not an edit: nothing marked done from the editor')
    await key('Enter')
    await sleep(150)
    assert.deepEqual(await items(), [[['t-alice', { priority: 'urgent', due: '2026-11-30' }]]])
    assert.match(await row('t-alice'), /✓ Accepted/)
    assert.equal(await focused(), 't-memo', 'on to the next waiting row')

    // S skips and moves on; K goes back past the accepted row to the skipped one; S restores it.
    await key('s')
    assert.match(await row('t-memo'), /Skipped/)
    assert.equal(await focused(), 't-plan')
    await key('k')
    assert.equal(await focused(), 't-memo')
    await key('k')
    assert.equal(await focused(), 't-memo', 'never onto the accepted row')
    await key('s')
    assert.doesNotMatch(await row('t-memo'), /Skipped/)
    assert.equal(await focused(), 't-memo', 'restoring keeps the focus')

    // X: the task to Done at once; the row says so.
    await key('x')
    await sleep(150)
    assert.deepEqual((await items()).at(-1), [['t-memo', 'done']])
    assert.equal((await task('t-memo'))?.state, 'done')
    assert.match(await row('t-memo'), /✓ Done/)
    assert.equal(await focused(), 't-plan')
    assert.doesNotMatch(await row('t-plan'), /Mark Done/, 'a Cancelled flag keeps its button; Done has its own')

    // Leaving and coming back: the review as it was, its keys working.
    await browser.send('Page.navigate', { url: `${base}/sidebar?keep` })
    await sleep(800)
    assert.match(await row('t-memo'), /✓ Done/, 'shown done after coming back')
    assert.match(await row('t-alice'), /✓ Accepted/)
    await key('j')
    assert.equal(await focused(), 't-plan', 'the only row left to decide')

    // Delete asks once; Esc keeps it; Backspace twice deletes.
    await key('Delete')
    assert.match(await row('t-plan'), /Delete "Review the Q4 plan"\?/)
    const asked = (await items()).length
    await key('a')
    assert.equal((await items()).length, asked, 'while it asks, A does nothing')
    await key('Escape')
    assert.doesNotMatch(await row('t-plan'), /Delete "Review the Q4 plan"\?/)
    assert.notEqual(await row('t-plan'), '', 'Esc kept the task and the review')
    await key('Backspace')
    await key('Backspace')
    await sleep(150)
    assert.deepEqual((await items()).at(-1), [['t-plan', 'delete']])
    assert.match(await row('t-plan'), /Deleted/)

    // U: Undo last triage, asked first; Esc says no, U again says yes.
    assert.deepEqual([...(await keysOn('.triage-head > .btn kbd')), ...(await keysOn('.triage-tools kbd')).slice(-1)], ['Esc', 'U'])
    await key('u')
    assert.match(await browser.eval<string>(`document.querySelector('.run-question')?.textContent ?? ''`), /Undo last triage\?/)
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.run-question')`), false)
    assert.deepEqual(await browser.eval(CALLS('tasks.undoTriage')), [], 'nothing undone by asking')
    assert.notEqual(await row('t-plan'), '', 'the review stays')
    await key('u')
    await key('u')
    await sleep(200)
    assert.equal((await browser.eval<unknown[]>(CALLS('tasks.undoTriage'))).length, 1)
    assert.equal((await task('t-memo'))?.state, 'todo', 'the task marked done is back in To Do')
    assert.ok(await task('t-plan'), 'the deleted task is back')
    for (const id of ['t-alice', 't-memo', 't-plan']) assert.doesNotMatch(await row(id), /✓|Deleted/, `${id} waits again`)

    // Shift+A: Accept all shown, asked first; Enter says yes.
    await key('A', true)
    assert.match(await browser.eval<string>(`document.querySelector('.run-question')?.textContent ?? ''`), /Accept all 3 shown\?/)
    const before = (await items()).length
    await sleep(50)
    assert.equal(await browser.eval(`document.activeElement?.closest('.run-question') !== null`), true, 'the question has the keyboard')
    assert.equal((await items()).length, before, 'nothing accepted by asking')
    await key('Enter')
    await sleep(200)
    assert.deepEqual(((await items()).at(-1) ?? []).map(([id]) => id).sort(), ['t-alice', 't-memo', 't-plan'])

    // Esc closes the review, as Close does.
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.ai-triage')`), false)
    await browser.eval(`sessionStorage.clear()`)

    // On the board: the same keys.
    await browser.load(`${base}/board`, 1280, 900)
    await browser.eval(`document.querySelector('.triage-ai').click()`)
    await sleep(600)
    await key('ArrowDown')
    assert.equal(await focused(), 't-alice')
    await key('a')
    await sleep(150)
    assert.deepEqual(await items(), [[['t-alice', { priority: 'high', start: '2026-11-24' }]]])
    assert.equal(await focused(), 't-memo')
    await key('Escape')
    assert.equal(await browser.eval(`!!document.querySelector('.ai-triage')`), false)
  } finally {
    await browser.close()
    server.close()
  }
})

test('⌘Z in the Triage with AI review: each action taken back one at a time and redone, Accept all shown as one, a deleted task back exactly, never while typing; after coming back and on the board', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const VK: Record<string, number> = { Escape: 27, Enter: 13, ArrowDown: 40, Delete: 46 }
  /** A key press with its real key code; `mods`: 2 Ctrl, 4 Cmd, 8 Shift. */
  const key = async (name: string, mods = 0) => {
    const printable = name.length === 1
    const code = !printable ? name : `Key${name.toUpperCase()}`
    const vk = VK[name] ?? name.toUpperCase().charCodeAt(0)
    const text = printable && !(mods & 6) ? name : name === 'Enter' ? '\r' : null
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods })
    await sleep(200)
  }
  const undo = () => key('z', 4)
  const redo = () => key('z', 4 | 8)
  const row = (id: string) => browser.eval<string>(`document.querySelector('.triage-row[data-id="${id}"]')?.textContent ?? ''`)
  const task = (id: string) => browser.eval<Record<string, unknown> | null>(`window.__tasks.find((t) => t.id === '${id}') ?? null`)
  const notice = () => browser.eval<string>(`document.querySelector('.notice')?.textContent ?? ''`)
  const steps = () => browser.eval<unknown[]>(CALLS('tasks.undoTriageStep'))
  try {
    await browser.load(`${base}/sidebar?keep`, 420, 1100)
    const before = { alice: await task('t-alice'), memo: await task('t-memo'), plan: await task('t-plan') }
    const order = await browser.eval<string[]>(`window.__tasks.map((t) => t.id)`)
    await browser.eval(`document.querySelector('.triage-ai').click()`)
    await sleep(600)
    // Three actions: accept, skip, done.
    await key('j')
    await key('a')
    await key('s')
    await key('x')
    assert.match(await row('t-alice'), /✓ Accepted/)
    assert.match(await row('t-memo'), /Skipped/)
    assert.match(await row('t-plan'), /✓ Done/)
    assert.match(await browser.eval<string>(`document.querySelector('.triage-head')?.textContent ?? ''`), /Undo(⌘Z|Ctrl\+Z)/, 'the Undo button shows its key')

    // ⌘Z three times: the last first, each task and row as it was.
    await undo()
    assert.doesNotMatch(await row('t-plan'), /✓ Done/)
    assert.deepEqual(await task('t-plan'), before.plan, 'Done taken back: the task exactly as it was')
    assert.match(await notice(), /Undid: Done on "Review the Q4 plan"\.Redo/)
    await undo()
    assert.doesNotMatch(await row('t-memo'), /Skipped/, 'the skip taken back')
    assert.match(await notice(), /Undid: Skip on "Send the board memo"/)
    await undo()
    assert.doesNotMatch(await row('t-alice'), /✓ Accepted/)
    assert.deepEqual(await task('t-alice'), before.alice, 'the accept taken back, its notes line too')
    assert.match(await notice(), /Undid: Accept on "Reply to Alice"/)
    const calls = (await steps()).length
    await undo()
    assert.match(await notice(), /Nothing to undo/, 'nothing left: it says so')
    assert.equal((await steps()).length, calls + 1)

    // ⇧⌘Z: the last taken back first; Redo in the notice does the same.
    await redo()
    assert.match(await row('t-alice'), /✓ Accepted/)
    assert.match(await notice(), /Redid: Accept on "Reply to Alice"\.Undo/)
    await browser.eval(`[...document.querySelectorAll('.notice button')].find((b) => b.textContent.startsWith('Undo')).click()`)
    await sleep(200)
    assert.doesNotMatch(await row('t-alice'), /✓ Accepted/, 'Undo in the notice')
    await key('y', 2)
    assert.match(await row('t-alice'), /✓ Accepted/, 'Ctrl+Y redoes')

    // Never while typing: in quick add, ⌘Z is the box's own.
    await browser.eval(`document.querySelector('input[aria-label="New task"]').focus()`)
    const typed = (await steps()).length
    await undo()
    assert.equal((await steps()).length, typed, 'no step taken back from a field')
    assert.match(await row('t-alice'), /✓ Accepted/)
    await key('Escape')
    await browser.eval(`document.querySelector('.triage-row[data-id="t-plan"]').focus()`)

    // A deleted task: back exactly, at its place.
    await key('Delete')
    await key('Delete')
    assert.equal(await task('t-plan'), null)
    await undo()
    assert.deepEqual(await task('t-plan'), before.plan, 'back exactly: id, fields, notes')
    assert.deepEqual(await browser.eval<string[]>(`window.__tasks.map((t) => t.id)`), order, 'at its place')
    assert.doesNotMatch(await row('t-plan'), /Deleted/)

    // Accept all shown is one action: one ⌘Z takes back the whole batch.
    await key('A', 8)
    await key('Enter')
    assert.match(await row('t-memo'), /✓ Accepted/)
    assert.match(await row('t-plan'), /✓ Accepted/)
    await undo()
    assert.match(await notice(), /Undid: Accept all shown \(2 tasks\)/)
    assert.deepEqual([await task('t-memo'), await task('t-plan')], [before.memo, before.plan])
    assert.match(await row('t-alice'), /✓ Accepted/, 'the action before it stays')

    // Leaving and coming back: the history is kept, and the board reads the same one.
    await browser.send('Page.navigate', { url: `${base}/sidebar?keep` })
    await sleep(800)
    assert.match(await browser.eval<string>(`document.querySelector('.triage-head')?.textContent ?? ''`), /Redo/, 'Redo is still offered after coming back')
    await browser.send('Page.navigate', { url: `${base}/board?keep` })
    await sleep(800)
    assert.match(await row('t-alice'), /✓ Accepted/, 'the board reopens the same review')
    await redo()
    assert.match(await row('t-memo'), /✓ Accepted/, 'the batch redone on the board')
    assert.match(await row('t-plan'), /✓ Accepted/)
    await undo()
    assert.doesNotMatch(await row('t-memo'), /✓ Accepted/, 'and taken back again')
    await undo()
    assert.doesNotMatch(await row('t-alice'), /✓ Accepted/, 'then the action before it, made in the sidebar')
    assert.deepEqual(await browser.eval<Record<string, unknown>[]>(`window.__tasks.filter((t) => ['t-alice', 't-memo', 't-plan'].includes(t.id))`), [before.alice, before.memo, before.plan])
    // Back in the sidebar: what the board took back can be redone there.
    await browser.send('Page.navigate', { url: `${base}/sidebar?keep` })
    await sleep(800)
    await redo()
    assert.match(await row('t-alice'), /✓ Accepted/, 'redone in the sidebar')
    await browser.eval(`sessionStorage.clear()`)
  } finally {
    await browser.close()
    server.close()
  }
})

test('⌘Z on the list: the status menu\'s changes taken back and again one at a time, never over another change or while typing; after coming back and on the board', { skip: chromePath ? false : 'no Chrome found (set CHROME_BIN)' }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  /** A key press with its real key code; `mods`: 2 Ctrl, 4 Cmd, 8 Shift. */
  const key = async (name: string, mods = 0) => {
    const code = /\d/.test(name) ? `Digit${name}` : name.length === 1 ? `Key${name.toUpperCase()}` : name
    const vk = name === 'Escape' ? 27 : name.toUpperCase().charCodeAt(0)
    const text = name.length === 1 && !(mods & 6) ? name : null
    await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text } : {}) })
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods })
    await sleep(250)
  }
  const undo = () => key('z', 4)
  const redo = () => key('z', 4 | 8)
  const task = (id: string) => browser.eval<Record<string, unknown> | null>(`window.__tasks.find((t) => t.id === '${id}') ?? null`)
  const notice = () => browser.eval<string>(`document.querySelector('.notice')?.textContent ?? ''`)
  const steps = async () => (await browser.eval<unknown[]>(CALLS('tasks.stepList'))).length
  try {
    await browser.load(`${base}/sidebar?keep`, 380, 1000)
    const before = await task('t-alice')
    // Two changes from quick triage on the task under the cursor: priority, then Done.
    await key('j')
    assert.equal(await browser.eval(`document.querySelector('.row.cursor')?.dataset.id`), 't-alice')
    await key('2')
    await key('x')
    assert.deepEqual([(await task('t-alice'))?.priority, (await task('t-alice'))?.state], ['high', 'done'])
    // ⌘Z: the last first.
    await undo()
    assert.equal((await task('t-alice'))?.state, 'todo')
    assert.equal((await task('t-alice'))?.priority, 'high', 'only that step')
    assert.match(await notice(), /Undid: Done on "Reply to Alice"\.Redo/)
    await undo()
    assert.deepEqual(await task('t-alice'), before, 'exactly as it was')
    assert.match(await notice(), /Undid: Priority high on "Reply to Alice"/)
    await undo()
    assert.match(await notice(), /Nothing to undo on the list/)
    // ⇧⌘Z, and Redo in the notice.
    await redo()
    assert.equal((await task('t-alice'))?.priority, 'high')
    assert.match(await notice(), /Redid: Priority high on "Reply to Alice"\.Undo/)
    await browser.eval(`[...document.querySelectorAll('.notice button')].find((b) => b.textContent.startsWith('Undo')).click()`)
    await sleep(250)
    assert.equal((await task('t-alice'))?.priority, 'none', 'Undo in the notice')
    await key('y', 2)
    assert.equal((await task('t-alice'))?.priority, 'high', 'Ctrl+Y redoes')

    // Never over another change: an edit in the details (not a step) after it.
    await browser.eval(`window.orca.plugin.request('tasks.update', { id: 't-alice', patch: { tags: ['mail'] } })`)
    await sleep(200)
    await undo()
    assert.match(await notice(), /Could not undo Priority high on "Reply to Alice": it changed since, so it is left as it is\./)
    assert.deepEqual([(await task('t-alice'))?.priority, (await task('t-alice'))?.tags], ['high', ['mail']])

    // Not while typing: in quick add, ⌘Z is the box's own.
    await browser.eval(`document.querySelector('input[aria-label="New task"]').focus()`)
    const typed = await steps()
    await undo()
    assert.equal(await steps(), typed, 'no step taken from a field')
    await key('Escape')

    // Kept by the worker: after coming back, and on the board.
    await browser.eval(`document.querySelector('.row[data-id="t-memo"]').focus()`)
    const memo = await task('t-memo')
    await key('4')
    assert.equal((await task('t-memo'))?.priority, 'low')
    await browser.send('Page.navigate', { url: `${base}/sidebar?keep` })
    await sleep(800)
    await undo()
    assert.deepEqual(await task('t-memo'), memo, 'taken back after coming back')
    await browser.send('Page.navigate', { url: `${base}/board?keep` })
    await sleep(800)
    await redo()
    assert.equal((await task('t-memo'))?.priority, 'low', 'the board redoes what the sidebar took back')
    assert.match(await notice(), /Redid: Priority low on "Send the board memo"/)
    await browser.eval(`sessionStorage.clear()`)
  } finally {
    await browser.close()
    server.close()
  }
})

// AGENT_TASKS_README_SHOTS=docs/screenshots npm run test:browser
const README_SHOTS = process.env.AGENT_TASKS_README_SHOTS
test('README screenshots, from demo data', { skip: !chromePath ? 'no Chrome found (set CHROME_BIN)' : !README_SHOTS ? 'set AGENT_TASKS_README_SHOTS=<folder> to take them' : false }, async () => {
  const { server, port } = await serve()
  const browser = await Browser.open()
  const base = `http://127.0.0.1:${port}`
  const save = (name: string) => browser.capture(join(README_SHOTS as string, `${name}.png`))
  const clickButton = (scope: string, text: string) => clickButtonIn(browser, scope, text)
  try {
    for (const theme of ['light', 'dark']) {
      // The board's columns.
      await browser.load(`${base}/board?demo&theme=${theme}`, 1280, 800)
      await clickButton('', 'Board')
      await sleep(300)
      await save(`board-${theme}`)
      // The list with a task's details open.
      await browser.load(`${base}/board?demo&theme=${theme}`, 1280, 800)
      await browser.click(await browser.point('.row', 'Fix the rounding in the checkout total'))
      await sleep(300)
      await save(`details-${theme}`)
      // Send to a bot, from the details.
      await clickButton('.details', 'Send to a bot')
      await sleep(400)
      await browser.eval(`document.querySelector('.bot-box').scrollIntoView({ block: 'end' })`)
      await sleep(100)
      await save(`send-${theme}`)
      // Send to the project, from the details: online-store chose a branch in place last time.
      await clickButton('.details', 'Cancel')
      await clickButton('.details', 'Send to the project')
      await sleep(400)
      await browser.eval(`document.querySelector('.bot-box').scrollIntoView({ block: 'end' })`)
      await sleep(100)
      await save(`send-project-${theme}`)
      // The sidebar panel.
      await browser.load(`${base}/sidebar?demo&theme=${theme}`, 380, 800)
      await sleep(300)
      await save(`sidebar-${theme}`)
      // ▷ on a row: the send menu.
      const row = await browser.point('.row', 'Fix the rounding in the checkout total', true)
      await browser.mouse('mouseMoved', row.x, row.y, 0)
      await sleep(250)
      await browser.click(
        await browser.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-id="t-round01"] .quick [data-send]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
      )
      await sleep(300)
      await save(`send-menu-${theme}`)
      // The list in smart order, with the start chips, then a task's Start field.
      await browser.load(`${base}/board?demo&theme=${theme}`, 1280, 800)
      await browser.eval(`(() => { document.querySelector('.more-button').click(); document.querySelector('.more-menu [data-order="smart"]').click(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })()`)
      await sleep(300)
      await save(`smart-order-${theme}`)
      await browser.click(await browser.point('.row', 'Plan the January launch'))
      await sleep(300)
      await save(`start-details-${theme}`)
      // The board fills a large surface (a maximised floating workspace): columns, details
      // docked; and a narrow one (a floating workspace beside other windows): details stacked.
      await browser.load(`${base}/board?demo&theme=${theme}`, 1600, 1000)
      await clickButton('', 'Board')
      await browser.eval(`(() => { document.querySelector('.more-button').click(); document.querySelector('.more-menu [data-order="smart"]').click(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })()`)
      await browser.click(await browser.point('.card', 'Plan the January launch'))
      await sleep(300)
      await save(`board-wide-${theme}`)
      await browser.load(`${base}/board?demo&theme=${theme}`, 700, 900)
      await browser.click(await browser.point('.row', 'Write the release notes'))
      await sleep(300)
      await save(`board-narrow-${theme}`)
      // Quick triage: the status menu of a row in the sidebar, and of a card on the board.
      await browser.load(`${base}/sidebar?demo&theme=${theme}`, 380, 900)
      await browser.eval(`document.querySelector('[data-id="t-notes001"] .status-button').click()`)
      await sleep(300)
      await save(`triage-sidebar-${theme}`)
      await browser.load(`${base}/board?demo&theme=${theme}`, 1400, 860)
      await clickButton('', 'Board')
      await browser.eval(`document.querySelector('.card[data-id="t-notes001"] .status-button').click()`)
      await sleep(300)
      await save(`triage-board-${theme}`)
      // Triage with AI: the one button, in the board's toolbar.
      const reviewRow = (id: string, label: string) => browser.eval(`[...document.querySelectorAll('.triage-row[data-id="${id}"] button')].find((b) => b.firstChild.textContent.trim() === ${JSON.stringify(label)}).click()`)
      const press = async (name: string) => {
        await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0), text: name })
        await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0) })
        await sleep(150)
      }
      await browser.load(`${base}/board?demo&theme=${theme}`, 1400, 860)
      await clickButton('', 'Board')
      await sleep(200)
      await browser.eval(`document.querySelector('.triage-ai').focus()`)
      await sleep(100)
      await save(`ai-triage-action-${theme}`)
      // The review: the duplicates first, one merged; then the changes, one accepted, one deleted,
      // one skipped, and the focused row's editor (E) waiting for a due day (D).
      await browser.load(`${base}/board?demo&theme=${theme}`, 1280, 1500)
      await browser.eval(`document.querySelector('.triage-ai').click()`)
      await sleep(600)
      await reviewRow('merge:t-tls00001', 'Merge')
      await sleep(300)
      await reviewRow('t-audit001', 'Accept')
      await sleep(300)
      await reviewRow('t-launch01', 'Skip')
      await sleep(100)
      await browser.eval(`document.querySelector('.triage-row[data-id="t-roadmap1"]').focus()`)
      await press('e')
      await press('d')
      await browser.eval(`window.scrollTo(0, 0); document.querySelector('.main, main')?.scrollTo?.(0, 0)`)
      await sleep(100)
      await save(`ai-triage-review-${theme}`)
      // Coming back to a run still going: its progress shows again.
      await browser.load(`${base}/board?demo&keep&theme=${theme}`, 1280, 700)
      await browser.eval(`window.__triageDelay = 60000`)
      await browser.eval(`document.querySelector('.triage-ai').click()`)
      await sleep(300)
      await browser.send('Page.navigate', { url: `${base}/board?demo&keep&theme=${theme}` })
      await sleep(2300)
      await save(`ai-triage-running-${theme}`)
      await browser.eval(`window.orca.plugin.request('tasks.cancelTriage')`)
      await browser.eval(`sessionStorage.clear()`)
      // Closed with rows waiting: the button offers them back.
      await browser.load(`${base}/board?demo&theme=${theme}`, 1400, 860)
      await clickButton('', 'Board')
      await sleep(200)
      await browser.eval(`document.querySelector('.triage-ai').click()`)
      await sleep(600)
      await reviewRow('t-audit001', 'Accept')
      await sleep(300)
      await clickButton('.ai-triage', 'Close')
      await sleep(300)
      await save(`ai-triage-waiting-${theme}`)
      // The sidebar's top area, with ⋯ open.
      await browser.load(`${base}/sidebar?demo&theme=${theme}`, 380, 560)
      await browser.eval(`document.querySelector('.more-button').click()`)
      await sleep(300)
      await save(`top-area-${theme}`)
      // The board's one-row toolbar, with ⋯ open (the plugin page wants 1280 × 800 at least).
      await browser.load(`${base}/board?demo&theme=${theme}`, 1280, 800)
      await clickButton('', 'Board')
      await browser.eval(`document.querySelector('.more-button').click()`)
      await sleep(300)
      await save(`top-area-board-${theme}`)
      // Where to open the board: ▾ beside the sidebar's Board button.
      await browser.load(`${base}/sidebar?demo&theme=${theme}`, 380, 800)
      await browser.eval(`document.querySelector('[aria-label="Where to open the board"]').click()`)
      await sleep(300)
      await save(`open-board-menu-${theme}`)
      // The board while the floating workspace's board tab is still called untitled.agenttasks.
      await browser.load(`${base}/board?demo&theme=${theme}&floating=untitled.agenttasks`, 1280, 800)
      await sleep(300)
      await save(`rename-hint-${theme}`)
    }
    // The plugin page's cover and first screenshots are docs/listing/listing.html (docs/listing/render.sh).
  } finally {
    await browser.close()
    server.close()
  }
})

// The README's demo, from demo data: AGENT_TASKS_DEMO_GIF=docs/screenshots/demo.gif npm run test:browser
// (needs ffmpeg). A bot adds three tasks, one goes to Claude Code in a new worktree, and Triage
// with AI merges a duplicate. A caption and a pointer are drawn into the page for the recording.
const DEMO_GIF = process.env.AGENT_TASKS_DEMO_GIF
test('README demo GIF, from demo data', { skip: !chromePath ? 'no Chrome found (set CHROME_BIN)' : !DEMO_GIF ? 'set AGENT_TASKS_DEMO_GIF=<file.gif> to record it' : false }, async () => {
  const frames = await mkdtemp(join(tmpdir(), 'agent-tasks-demo-'))
  const { server, port } = await serve()
  const browser = await Browser.open()
  const list: string[] = []
  let pointer = { x: 640, y: 420 }
  /** Saves what the page shows, held for `seconds`. */
  const frame = async (seconds: number) => {
    const file = join(frames, `${String(list.length / 2).padStart(4, '0')}.png`)
    await browser.capture(file)
    list.push(`file '${file}'`, `duration ${seconds}`)
  }
  const caption = (text: string) => browser.eval(`document.getElementById('demo-caption').textContent = ${JSON.stringify(text)}`)
  const place = (at: { x: number; y: number }) => browser.eval(`document.getElementById('demo-pointer').style.transform = 'translate(${at.x}px, ${at.y}px)'`)
  /** Moves the drawn pointer to `to` over a few frames, then clicks there. */
  const clickAt = async (to: { x: number; y: number }) => {
    const from = pointer
    for (let i = 1; i <= 5; i += 1) {
      await place({ x: Math.round(from.x + ((to.x - from.x) * i) / 5), y: Math.round(from.y + ((to.y - from.y) * i) / 5) })
      await frame(0.06)
    }
    pointer = to
    await frame(0.25)
    await browser.click(to)
  }
  // The tasks the bot brings in: taken out first, put back one at a time.
  const LATER = ['t-reply001', 't-tls00001', 't-replydu1']
  try {
    await browser.load(`http://127.0.0.1:${port}/board?demo&theme=dark`, 1280, 800)
    await clickButtonIn(browser, '', 'Board')
    await browser.eval(`(() => {
      window.__later = ${JSON.stringify(LATER)}.map((id) => { const at = window.__tasks.findIndex((t) => t.id === id); if (at === -1) throw new Error('no demo task ' + id); return window.__tasks.splice(at, 1)[0] })
      window.__changed()
      const style = document.createElement('style')
      style.textContent = '#demo-caption { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 2147483647; padding: 12px 22px; border-radius: 999px; background: #3b6cf6; color: #fff; font: 600 21px/1.2 system-ui, sans-serif; white-space: nowrap; box-shadow: 0 10px 30px rgba(0,0,0,.45) }' +
        '#demo-pointer { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; width: 22px; height: 30px; margin: -2px 0 0 -3px; filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)) }'
      document.head.append(style)
      const caption = document.createElement('div')
      caption.id = 'demo-caption'
      const pointer = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      pointer.id = 'demo-pointer'
      pointer.setAttribute('viewBox', '0 0 22 30')
      pointer.innerHTML = '<path d="M2 2v22l6-6 4 9 4-2-4-9h8z" fill="#fff" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/>'
      document.body.append(caption, pointer)
    })()`)
    await place(pointer)
    await sleep(300)
    // 1. A scheduled bot adds what it found in mail, the tracker and chat.
    await caption('A scheduled bot adds tasks from email, chat and trackers')
    await frame(1.4)
    for (let i = 0; i < LATER.length; i += 1) {
      await browser.eval(`window.__tasks.splice(${i}, 0, window.__later[${i}]); window.__changed()`)
      await sleep(350)
      await browser.eval(`${JSON.stringify(LATER.slice(0, i + 1))}.forEach((id) => { const card = document.querySelector('.card[data-id="' + id + '"]'); if (card) card.style.outline = '2px solid #2dd4bf' })`)
      await frame(0.9)
    }
    // 2. One board; hand a task to Claude Code in a new worktree.
    await caption('One board in Orca: hand any task to a bot or a coding agent')
    await frame(1.3)
    await clickAt(await browser.point('.card', 'Fix the rounding in the checkout total', true))
    await sleep(300)
    await frame(0.8)
    await clickAt(await browser.point('.details button', 'Send to the project', true))
    await sleep(400)
    await browser.eval(SET('Work in', 'worktree'))
    await browser.eval(`document.querySelector('.bot-box').scrollIntoView({ block: 'end' })`)
    await sleep(200)
    await caption('Start Claude Code on it in a new worktree')
    await frame(1.6)
    await clickAt(await browser.point('.details button', 'Send to online-store', true))
    await sleep(500)
    await caption('What the agent is doing comes back to the task')
    await frame(1.8)
    // 3. Triage with AI.
    for (const type of ['rawKeyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await sleep(300)
    await browser.eval(`window.__triageDelay = 900`)
    await caption('Triage with AI finds duplicates and plans the days')
    await clickAt(await browser.point('.triage-ai', '', true))
    await sleep(250)
    await frame(0.9)
    await until(browser, `!!document.querySelector('.triage-row[data-id="merge:t-reply001"]')`)
    await browser.eval(`document.querySelector('.triage-row[data-id="merge:t-reply001"]').scrollIntoView({ block: 'center' })`)
    await sleep(200)
    await frame(1.0)
    await caption('Nothing changes until you accept')
    await frame(1.2)
    await clickAt(await browser.point('.triage-row[data-id="merge:t-reply001"] button', 'Merge', true))
    await sleep(400)
    await caption('Merged: the same request from mail and chat, one task')
    await frame(1.6)
    // The end card.
    await caption('orca plugin install rickyking/orca-tasks')
    await frame(2.4)
    // The concat demuxer takes the last frame's duration only from a repeat of it.
    list.push(list.at(-2) as string)
    await writeFile(join(frames, 'list.txt'), new TextEncoder().encode(list.join('\n') + '\n'))
    const ffmpeg = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'), '-vf', 'scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle', '-fps_mode', 'vfr', '-loop', '0', DEMO_GIF as string], { encoding: 'utf8' })
    assert.equal(ffmpeg.status, 0, ffmpeg.stderr || 'ffmpeg did not run (is it installed?)')
  } finally {
    await browser.close()
    server.close()
    await rm(frames, { recursive: true, force: true })
  }
})
