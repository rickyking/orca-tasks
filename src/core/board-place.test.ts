// Where the board opens: the floating workspace's folder, board files, untitled names and what the
// person is told. Plain node:test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardFiles, defaultFloatingFolder, floatingMessage, floatingStatus, isUntitledBoard, renameHint } from './board-place.ts'

const FIRST_STEP = 'In the floating workspace, press + and choose Open Handoff Board. It stays there.'

test('the floating workspace folder: Orca user data on macOS and Linux, unknown elsewhere', () => {
  assert.equal(defaultFloatingFolder('darwin', '/home/me', {}), '/home/me/Library/Application Support/orca/floating-workspace')
  assert.equal(defaultFloatingFolder('linux', '/home/me', {}), '/home/me/.config/orca/floating-workspace')
  assert.equal(defaultFloatingFolder('linux', '/home/me', { XDG_CONFIG_HOME: '/cfg' }), '/cfg/orca/floating-workspace')
  assert.equal(defaultFloatingFolder('win32', 'C:\\Users\\me', {}), null)
})

test('board files: .agenttasks only, by name', () => {
  assert.deepEqual(boardFiles(['notes.md', 'untitled.agenttasks', 'Handoff Board.agenttasks', '.agenttasks', 'x.AgentTasks']), ['Handoff Board.agenttasks', 'untitled.agenttasks', 'x.AgentTasks'])
})

const UNTITLED: [string, boolean][] = [
  ['untitled.agenttasks', true],
  ['untitled-1.agenttasks', true],
  ['Untitled 2.agenttasks', true],
  ['Handoff Board.agenttasks', false],
  ['untitled notes.agenttasks', false],
  ['untitled.md', false]
]
for (const [name, untitled] of UNTITLED) {
  test(`untitled board name: ${name} → ${untitled}`, () => assert.equal(isUntitledBoard(name), untitled))
}

test('what the person is told after asking for the floating workspace', () => {
  const none: string[] = []
  const one = ['untitled.agenttasks']
  const unknown = null
  assert.equal(floatingMessage(true, none), `Opened Orca's floating workspace, full window. No board there yet. ${FIRST_STEP}`)
  assert.equal(floatingMessage(true, one), "Opened Orca's floating workspace, full window. The board is one of its tabs.")
  assert.equal(floatingMessage(true, unknown), `Opened Orca's floating workspace, full window. ${FIRST_STEP}`, 'a folder moved in Orca settings: the step, without claiming there is no board')
  assert.match(floatingMessage(false, one), /did not open the floating workspace: it is open already, or switched off/)
  assert.doesNotMatch(floatingMessage(false, one), /press \+/)
  assert.match(floatingMessage(false, none), /press \+ and choose Open Handoff Board/)
  for (const text of [floatingMessage(true, none), floatingMessage(false, unknown)]) assert.doesNotMatch(text, /\/|Library|\.config/, 'never a path')
  assert.deepEqual([floatingStatus(one), floatingStatus(none), floatingStatus(unknown)], ['The board is one of its tabs.', `No board there yet. ${FIRST_STEP}`, FIRST_STEP], 'the place menu says the same')
})

test('the rename hint names the tab and Orca\'s own ways to rename it', () => {
  const hint = renameHint('untitled.agenttasks')
  assert.match(hint, /called untitled\.agenttasks/)
  assert.match(hint, /double-click the name on the tab/)
  assert.match(hint, /right-click the tab, or the path above the board, and choose Rename/)
  assert.match(hint, /type Handoff Board and press Enter/)
})
