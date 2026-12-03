// The sidebar's and the board's keys (keys.ts): what each press does, and that typing in a field
// is never taken as a shortcut.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keyAction, moveCursor, shortcutList, type KeyPress, type KeyScreen } from './keys.ts'

const SCREEN: KeyScreen = { sidebar: false, menu: false, help: false, form: null, triage: false, draft: false, armed: false, details: false, settings: false, picked: false }
const press = (key: string, more: Partial<KeyPress> = {}): KeyPress => ({ key, meta: false, ctrl: false, alt: false, shift: false, target: 'page', ...more })
const act = (key: string, more: Partial<KeyPress> = {}, screen: Partial<KeyScreen> = {}) => keyAction(press(key, more), { ...SCREEN, ...screen })

test('keys on the page: move, open, tick, add, search, view, help', () => {
  assert.deepEqual(act('j'), { leave: false, action: 'next' })
  assert.deepEqual(act('ArrowDown'), { leave: false, action: 'next' })
  assert.deepEqual(act('k'), { leave: false, action: 'previous' })
  assert.deepEqual(act('ArrowUp'), { leave: false, action: 'previous' })
  assert.equal(act('J').action, 'next', 'caps lock')
  assert.equal(act('Enter').action, 'open')
  assert.equal(act('Enter', { target: 'task' }).action, 'open', 'a focused row')
  assert.equal(act('x').action, 'toggle-done')
  assert.equal(act(' ').action, 'toggle-done')
  assert.equal(act(' ', { target: 'task' }).action, 'toggle-done')
  assert.equal(act('p').action, 'pending')
  assert.equal(act('c').action, 'cancel')
  assert.equal(act('P', { shift: true }).action, 'none')
  assert.equal(act('p', { meta: true }).action, 'none', 'Cmd+P is not P')
  assert.equal(act('n').action, 'quick-add')
  assert.equal(act('/').action, 'search', 'the board has a search box')
  assert.equal(act('/', {}, { sidebar: true }).action, 'quick-add', 'the sidebar has none: / adds')
  assert.equal(act('v').action, 'toggle-view')
  assert.equal(act('v', {}, { sidebar: true }).action, 'none', 'the sidebar is always a list')
  assert.equal(act('o').action, 'toggle-order', 'O: manual or smart order')
  assert.equal(act('o', {}, { sidebar: true }).action, 'toggle-order', 'in the sidebar too')
  assert.equal(act('O', { shift: true }).action, 'none')
  assert.equal(act('o', {}, { triage: true }).action, 'none', 'not over the Triage with AI review')
  assert.equal(act('?', { shift: true }).action, 'help')
  assert.equal(act('q').action, 'none')
  assert.equal(act('ArrowLeft').action, 'none')
})

test('typing in a field is never a shortcut', () => {
  for (const field of ['box', 'details', 'form', 'other'] as const) {
    for (const key of ['j', 'k', 'x', ' ', 'p', 'c', 'n', '/', 'v', '?', 'Enter', 'ArrowDown', 'ArrowUp', 'J', 'X']) {
      assert.deepEqual(act(key, { target: 'field', field }), { leave: false, action: 'none' }, `${key} in a ${field} field`)
      assert.deepEqual(act(key, { target: 'field', field }, { details: true, form: 'send' }), { leave: false, action: 'none' }, `${key} in a ${field} field, details open`)
    }
    assert.equal(act('Enter', { target: 'field', field, shift: true }).action, 'none')
  }
})

test('modifier chords and a focused button are left alone', () => {
  for (const key of ['j', 'k', 'x', 'n', 'v', 'Enter', 'ArrowDown'])
    for (const mod of [{ meta: true }, { ctrl: true }, { alt: true }]) assert.equal(act(key, mod).action, 'none', `${key} ${JSON.stringify(mod)}`)
  assert.equal(act('Enter', { target: 'button' }).action, 'none', 'Enter presses the button')
  assert.equal(act(' ', { target: 'button' }).action, 'none', 'Space presses the button')
  assert.equal(act('x', { target: 'button' }).action, 'toggle-done', 'other keys still work beside a button')
  assert.equal(act('j', {}, { menu: true }).action, 'none', 'the status menu has its own keys')
})

test('Esc closes from the top down: menu, shortcuts, form, details, Statuses, picked', () => {
  const all: Partial<KeyScreen> = { menu: true, help: true, form: 'send', details: true, settings: true, picked: true }
  assert.equal(act('Escape', {}, all).action, 'close-menu')
  assert.equal(act('Escape', {}, { ...all, menu: false }).action, 'close-help')
  assert.equal(act('Escape', {}, { ...all, menu: false, help: false }).action, 'close-form')
  assert.equal(act('Escape', {}, { form: 'merge', details: false }).action, 'close-form', 'the merge confirm step')
  assert.equal(act('Escape', {}, { details: true, settings: true, picked: true }).action, 'close-details')
  assert.equal(act('Escape', {}, { settings: true, picked: true }).action, 'close-settings')
  assert.equal(act('Escape', {}, { triage: true, confirming: true }).action, 'keep-task', 'a review row asking "Delete …?": No first')
  assert.equal(act('Escape', {}, { triage: true, confirming: true, details: true }).action, 'keep-task', 'also with the details open beside the review')
  assert.equal(act('Escape', {}, { triage: true }).action, 'close-triage')
  assert.equal(act('Escape', {}, { picked: true }).action, 'clear-picked')
  assert.deepEqual(act('Escape'), { leave: false, action: 'none' })
  assert.equal(act('Escape', { target: 'task' }, { details: true }).action, 'close-details')
  assert.equal(act('Escape', { target: 'button' }, { details: true }).action, 'close-details')
})

test('Esc never drops typed text without a word: a typed instruction asks once', () => {
  // A send form with an instruction typed: the first Esc warns, the second discards.
  assert.equal(act('Escape', {}, { form: 'send', draft: true, details: true }).action, 'warn-draft')
  assert.equal(act('Escape', {}, { form: 'project', draft: true, armed: true, details: true }).action, 'close-form')
  // In the instruction field itself: leave it, and warn.
  assert.deepEqual(act('Escape', { target: 'field', field: 'form' }, { form: 'send', draft: true, details: true }), { leave: true, action: 'warn-draft' })
  assert.deepEqual(act('Escape', { target: 'field', field: 'form' }, { form: 'send', draft: false, details: true }), { leave: true, action: 'close-form' }, 'nothing typed: it closes')
  // A details field saves as it is left (its blur handler), then the details close.
  assert.deepEqual(act('Escape', { target: 'field', field: 'details' }, { details: true }), { leave: true, action: 'close-details' })
  // Quick add and search keep what was typed and only lose the focus; so do Statuses' fields.
  assert.deepEqual(act('Escape', { target: 'field', field: 'box' }, { details: true }), { leave: true, action: 'none' })
  assert.deepEqual(act('Escape', { target: 'field', field: 'other' }, { settings: true }), { leave: true, action: 'none' })
})

test('Cmd/Ctrl+Enter saves a details field and sends a form', () => {
  assert.deepEqual(act('Enter', { target: 'field', field: 'details', meta: true }, { details: true }), { leave: true, action: 'save' })
  assert.deepEqual(act('Enter', { target: 'field', field: 'details', ctrl: true }, { details: true }), { leave: true, action: 'save' })
  assert.deepEqual(act('Enter', { target: 'field', field: 'form', meta: true }, { form: 'send' }), { leave: false, action: 'submit' })
  assert.equal(act('Enter', { target: 'field', field: 'box', meta: true }).action, 'none')
  assert.equal(act('Enter', { meta: true }).action, 'none', 'not on the page')
})

test('the cursor moves through the tasks shown and stops at the ends', () => {
  const order = ['a', 'b', 'c']
  assert.equal(moveCursor(order, null, 1), 'a')
  assert.equal(moveCursor(order, null, -1), 'c')
  assert.equal(moveCursor(order, 'a', 1), 'b')
  assert.equal(moveCursor(order, 'c', 1), 'c')
  assert.equal(moveCursor(order, 'a', -1), 'a')
  assert.equal(moveCursor(order, 'gone', 1), 'a', 'a task no longer shown starts over')
  assert.equal(moveCursor([], 'a', 1), null)
})

test('the shortcuts list matches the surface', () => {
  const board = shortcutList(false).map(([k]) => k)
  const sidebar = shortcutList(true).map(([k]) => k)
  for (const k of ['Esc', '?', 'Enter', 'Cmd/Ctrl+Enter']) {
    assert.ok(board.includes(k), k)
    assert.ok(sidebar.includes(k), k)
  }
  assert.ok(board.includes('V') && !sidebar.includes('V'))
  assert.ok(sidebar.includes('N  or  /'))
  assert.ok(shortcutList(true).some(([k, what]) => k.startsWith('▷') && /new worktree or a new branch/.test(what)), 'the send menu\'s Work in is under ?')
})

test('triage keys on a task: T opens the menu, S and D open it on a date row, 1 2 3 4 0 set the priority', () => {
  for (const target of ['page', 'task', 'button'] as const) {
    assert.deepEqual(act('t', { target }), { leave: false, action: 'triage', step: { kind: 'close' } }, target)
    assert.deepEqual(act('s', { target }), { leave: false, action: 'triage', step: { kind: 'arm', field: 'start' } }, target)
    assert.deepEqual(act('d', { target }), { leave: false, action: 'triage', step: { kind: 'arm', field: 'due' } }, target)
  }
  assert.equal(act('T').action, 'triage', 'caps lock')
  for (const key of ['T', 'S', 'D']) assert.equal(act(key, { shift: true }).action, 'none', `Shift+${key}`)
  assert.deepEqual(act('1'), { leave: false, action: 'triage', step: { kind: 'priority', priority: 'urgent' } })
  assert.deepEqual(act('2').step, { kind: 'priority', priority: 'high' })
  assert.deepEqual(act('3').step, { kind: 'priority', priority: 'medium' })
  assert.deepEqual(act('4').step, { kind: 'priority', priority: 'low' })
  assert.deepEqual(act('0', { target: 'task' }).step, { kind: 'priority', priority: 'none' })
  assert.deepEqual(act('1', { shift: true }).step, { kind: 'priority', priority: 'urgent' }, 'a layout whose digits need Shift')
  for (const key of ['5', '9', 'm', 'w']) assert.equal(act(key).action, 'none', key)
  // Never while typing, with a modifier (Cmd+1, Cmd+S, Ctrl+D belong to Orca), or with a menu open
  // (the triage menu reads these keys itself).
  for (const key of ['t', 's', 'd', '1', '0']) {
    assert.equal(act(key, { target: 'field', field: 'details' }, { details: true }).action, 'none', `${key} in a field`)
    for (const mod of [{ meta: true }, { ctrl: true }, { alt: true }]) assert.equal(act(key, mod).action, 'none', `${key} ${JSON.stringify(mod)}`)
    assert.equal(act(key, {}, { menu: true }).action, 'none', `${key} with the menu open`)
  }
})

test('the triage keys collide with none of the panel\'s other keys: each still does what it does', () => {
  const others: [string, string][] = [['j', 'next'], ['k', 'previous'], ['ArrowDown', 'next'], ['ArrowUp', 'previous'], ['Enter', 'open'], ['x', 'toggle-done'], [' ', 'toggle-done'], ['p', 'pending'], ['c', 'cancel'], ['n', 'quick-add'], ['/', 'search'], ['v', 'toggle-view'], ['?', 'help']]
  for (const [key, action] of others) assert.equal(act(key).action, action, key)
  assert.equal(act('Escape', {}, { details: true }).action, 'close-details')
  assert.equal(act('[', { meta: true }).action, 'back')
  assert.equal(act(']', { meta: true }).action, 'forward')
  const keys = shortcutList(false).map(([k]) => k)
  assert.ok(keys.includes('T') && keys.includes('1 2 3 4 0') && keys.some((k) => k.startsWith('S  or  D')), 'listed under ?')
})
