// The Triage with AI review's keys (review-keys.ts), alone and as keys.ts reads them with the rest
// of the panel: each key, moving the focus past decided rows, the editor's quick-triage grammar,
// the confirms, nothing while typing, and no collision with the panel's other keys.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { escape, keyAction, shortcutList, type KeyPress, type KeyScreen } from './keys.ts'
import { afterAct, moveFocus, reviewKey, reviewShortcutList, type ReviewScreen } from './review-keys.ts'

const ROWS: ReviewScreen = { focused: true, editing: false, armed: null, confirming: false, asking: null }
const key = (k: string, review: Partial<ReviewScreen> = {}, shift = false) => reviewKey(k, shift, { ...ROWS, ...review })

const SCREEN: KeyScreen = { sidebar: false, menu: false, help: false, form: null, suggestions: false, triage: true, draft: false, armed: false, details: false, settings: false, picked: false, review: ROWS }
const press = (k: string, more: Partial<KeyPress> = {}): KeyPress => ({ key: k, meta: false, ctrl: false, alt: false, shift: false, target: 'task', ...more })
const act = (k: string, more: Partial<KeyPress> = {}, screen: Partial<KeyScreen> = {}) => keyAction(press(k, more), { ...SCREEN, ...screen })

test('review keys: move, accept, edit, skip, done, delete, the whole run', () => {
  assert.deepEqual(key('j'), { kind: 'move', to: 'next' })
  assert.deepEqual(key('ArrowDown'), { kind: 'move', to: 'next' })
  assert.deepEqual(key('k'), { kind: 'move', to: 'previous' })
  assert.deepEqual(key('ArrowUp'), { kind: 'move', to: 'previous' })
  assert.deepEqual(key('Home'), { kind: 'move', to: 'first' })
  assert.deepEqual(key('End'), { kind: 'move', to: 'last' })
  assert.deepEqual(key('J'), { kind: 'move', to: 'next' }, 'caps lock')
  assert.deepEqual(key('a'), { kind: 'accept' })
  assert.deepEqual(key('e'), { kind: 'edit' })
  assert.deepEqual(key('s'), { kind: 'skip' })
  assert.deepEqual(key('x'), { kind: 'done' })
  assert.deepEqual(key('Delete'), { kind: 'delete' })
  assert.deepEqual(key('Backspace'), { kind: 'delete' })
  assert.deepEqual(key('A', {}, true), { kind: 'run', question: 'accept-all' }, 'Shift+A: Accept all shown')
  assert.deepEqual(key('u'), { kind: 'run', question: 'undo' })
  for (const k of ['E', 'S', 'X', 'U']) assert.equal(key(k, {}, true), null, `Shift+${k} is not ${k}`)
  // Before a row has the ring, the row keys are left to the panel (X, S for the task open beside
  // the review); moving and the whole run's keys still work.
  for (const k of ['a', 'e', 's', 'x', 'Delete', 'Backspace']) assert.equal(key(k, { focused: false }), null, `${k} with no row focused`)
  assert.deepEqual(key('j', { focused: false }), { kind: 'move', to: 'next' })
  assert.deepEqual(key('u', { focused: false }), { kind: 'run', question: 'undo' })
  assert.deepEqual(key('A', { focused: false }, true), { kind: 'run', question: 'accept-all' })
  assert.equal(act('x', {}, { details: true, review: { ...ROWS, focused: false } }).action, 'toggle-done', 'X ticks the open task then')
  // What the review leaves to the rest of the panel.
  for (const k of ['n', '/', 't', 'd', '1', 'p', 'c', 'Enter', ' ']) assert.equal(key(k), null, k)
  assert.equal(act('?', {}, { review: { ...ROWS, editing: true } }).action, 'help', '? lists the keys, also from the editor')
})

test('a row asking "Delete …?": Enter, Delete or Backspace again deletes; the rest waits', () => {
  for (const k of ['Enter', 'Delete', 'Backspace']) assert.deepEqual(key(k, { confirming: true }), { kind: 'confirm' }, k)
  for (const k of ['a', 'e', 's', 'x', 'j', 'ArrowDown', 'u', '1']) assert.deepEqual(key(k, { confirming: true }), { kind: 'none' }, k)
  assert.equal(act('?', {}, { confirming: true, review: { ...ROWS, confirming: true } }).action, 'help', 'the shortcuts still open')
})

test('the whole run asks first: Shift+A or U again, or Enter, says yes; the rest waits', () => {
  assert.deepEqual(key('Enter', { asking: 'accept-all' }), { kind: 'confirm' })
  assert.deepEqual(key('A', { asking: 'accept-all' }, true), { kind: 'run', question: 'accept-all' })
  assert.deepEqual(key('u', { asking: 'undo' }), { kind: 'run', question: 'undo' })
  for (const k of ['a', 'e', 's', 'x', 'Delete', 'j']) assert.deepEqual(key(k, { asking: 'accept-all' }), { kind: 'none' }, k)
  // Esc says No (keys.ts), before the editor or the review closes.
  assert.equal(escape({ ...SCREEN, review: { ...ROWS, asking: 'undo', editing: true } }), 'review-back', 'No to the question (board.ts answers it before the editor)')
})

test('in a row\'s editor: the quick-triage grammar, Enter or A accepts, the status keys do nothing', () => {
  const editing = { editing: true }
  assert.deepEqual(key('1', editing), { kind: 'change', step: { kind: 'priority', priority: 'urgent' } })
  assert.deepEqual(key('4', editing), { kind: 'change', step: { kind: 'priority', priority: 'low' } })
  assert.deepEqual(key('0', editing), { kind: 'change', step: { kind: 'priority', priority: 'none' } })
  assert.deepEqual(key('s', editing), { kind: 'change', step: { kind: 'arm', field: 'start' } }, 'S is the start in the editor, not Skip')
  assert.deepEqual(key('d', editing), { kind: 'change', step: { kind: 'arm', field: 'due' } })
  const armed = { editing: true, armed: 'due' as const }
  for (const k of ['1', '2', '3', 'm', 'w']) assert.deepEqual(key(k, armed), { kind: 'change', step: { kind: 'day', field: 'due', choice: k } }, k)
  assert.deepEqual(key('p', armed), { kind: 'change', step: { kind: 'pick', field: 'due' } })
  assert.deepEqual(key('0', armed), { kind: 'change', step: { kind: 'clear', field: 'due' } })
  assert.deepEqual(key('d', armed), { kind: 'change', step: { kind: 'arm', field: null } }, 'D again unmarks it')
  assert.deepEqual(key('Enter', editing), { kind: 'save' })
  assert.deepEqual(key('a', editing), { kind: 'save' })
  for (const k of ['x', 'p', 'c', 't', 'e', 'Delete', 'u']) assert.deepEqual(key(k, editing), { kind: 'none' }, k)
  for (const k of ['j', 'k', 'ArrowDown', 'Home']) assert.deepEqual(key(k, editing), { kind: 'none' }, `${k}: the ring stays on the open editor`)
  // Esc: back out of the editor (board.ts lets go of an armed date row first) before closing.
  assert.equal(escape({ ...SCREEN, review: { ...ROWS, editing: true, armed: 'start' } }), 'review-back')
  assert.equal(escape({ ...SCREEN, review: { ...ROWS, editing: true } }), 'review-back')
  assert.equal(escape({ ...SCREEN, review: ROWS }), 'close-triage', 'Esc closes the review as Close does')
})

test('the focus moves through the rows still to decide, never onto a decided one, and never reorders', () => {
  const order = ['a', 'b', 'c', 'd', 'e']
  // b is accepted and d deleted: they cannot be acted on. c is skipped (S restores it): it can.
  const rows = ['a', 'c', 'e']
  const waiting = ['a', 'e']
  assert.equal(moveFocus(order, rows, waiting, null, 'next'), 'a', 'from no focus, the first')
  assert.equal(moveFocus(order, rows, waiting, null, 'previous'), 'e', 'from no focus, up: the last')
  assert.equal(moveFocus(order, rows, waiting, 'a', 'next'), 'c', 'past the accepted row')
  assert.equal(moveFocus(order, rows, waiting, 'c', 'next'), 'e', 'past the deleted row')
  assert.equal(moveFocus(order, rows, waiting, 'e', 'next'), 'e', 'stays at the end')
  assert.equal(moveFocus(order, rows, waiting, 'a', 'previous'), 'a', 'stays at the start')
  assert.equal(moveFocus(order, rows, waiting, 'b', 'next'), 'c', 'from a row just decided, on to the next')
  assert.equal(moveFocus(order, rows, waiting, 'd', 'previous'), 'c')
  assert.equal(moveFocus(order, rows, waiting, 'c', 'first'), 'a', 'Home: the first waiting row')
  assert.equal(moveFocus(order, rows, waiting, 'a', 'last'), 'e', 'End: the last waiting row')
  assert.equal(moveFocus(order, ['c'], [], 'c', 'first'), null, 'none waiting: Home goes nowhere')
  assert.equal(moveFocus(order, [], [], 'b', 'next'), 'b', 'nothing left to decide: it stays')
  assert.deepEqual(order, ['a', 'b', 'c', 'd', 'e'], 'the order is never changed')
})

test('after acting on a row the focus goes to the next waiting row, else the one before', () => {
  const order = ['a', 'b', 'c', 'd']
  assert.equal(afterAct(order, ['a', 'b', 'd'], 'b'), 'd', 'the next waiting, past one decided')
  assert.equal(afterAct(order, ['a', 'd'], 'd'), 'a', 'the last: back to the one before')
  assert.equal(afterAct(order, ['c'], 'c'), 'c', 'none other waits: it stays')
})

test('the review takes its keys only where it should: not while typing, not with a modifier, not over a menu or the details', () => {
  assert.deepEqual(act('a'), { leave: false, action: 'review', review: { kind: 'accept' } })
  assert.deepEqual(act('a', { target: 'page' }).review, { kind: 'accept' }, 'from the page too')
  assert.deepEqual(act('s', { target: 'button' }).review, { kind: 'skip' }, 'from a row\'s button')
  for (const field of ['box', 'details', 'form', 'other'] as const) {
    for (const k of ['a', 'e', 's', 'x', 'u', 'j', 'k', 'Delete', 'Backspace', 'Home', 'End', '1', 'ArrowDown']) {
      assert.deepEqual(act(k, { target: 'field', field }), { leave: false, action: 'none' }, `${k} typed in a ${field} field`)
      assert.deepEqual(act(k, { target: 'field', field }, { review: { ...ROWS, editing: true } }), { leave: false, action: 'none' }, `${k} typed in the editor's ${field} field`)
    }
  }
  for (const mod of [{ meta: true }, { ctrl: true }, { alt: true }]) for (const k of ['a', 'e', 's', 'x', 'u', 'Backspace']) assert.equal(act(k, mod).action, 'none', `${k} ${JSON.stringify(mod)}`)
  assert.equal(act('a', {}, { menu: true }).action, 'none', 'a menu reads its own keys')
  assert.equal(act('a', {}, { review: null }).action, 'none', 'not taking the keys (the focus in the details): A is nothing')
  assert.equal(act('s', {}, { review: null }).action, 'triage', 'there S is the open task\'s start, as before')
  assert.equal(act('Enter', { target: 'button' }).action, 'none', 'Enter presses the focused button (Delete task, Accept 3)')
  assert.equal(act('a', {}, { triage: false, review: null }).action, 'none', 'no review shown: A does nothing')
})

test('the review\'s keys collide with none of the panel\'s other keys', () => {
  // Keys the panel uses that the review leaves alone keep their meaning with the review shown.
  assert.equal(act('?').action, 'help')
  assert.equal(act('n').action, 'quick-add')
  assert.equal(act('/').action, 'search')
  assert.equal(act('Enter').action, 'open', 'Enter on a row opens its task, as on the list')
  assert.equal(act('[', { meta: true }).action, 'back')
  assert.equal(act('Escape').action, 'close-triage')
  // The review's own keys mean nothing else on the panel without it, apart from J K and the
  // arrows (the cursor), X (done) and S (the start), whose meaning in the review is the same kind
  // of thing for the row the focus is on.
  const outside = { triage: false, review: null }
  for (const k of ['a', 'e', 'u', 'Delete', 'Backspace', 'Home', 'End']) assert.equal(act(k, {}, outside).action, 'none', `${k} outside the review`)
  assert.equal(act('A', { shift: true }, outside).action, 'none', 'Shift+A outside the review')
  // Listed under ?, apart from the panel's own list, and each review key once.
  const listed = reviewShortcutList().map(([k]) => k)
  for (const k of ['↑ ↓  or  J K', 'A', 'E', 'S', 'X', 'Delete  or  ⌫', 'Shift+A', 'U', 'Esc']) assert.ok(listed.includes(k), k)
  assert.equal(new Set(listed).size, listed.length)
  assert.ok(shortcutList(false).some(([k, what]) => k === 'Esc' && /AI triage review/.test(what)))
})

test('⌘Z and Ctrl+Z undo a review action, ⇧⌘Z, Ctrl+Shift+Z and Ctrl+Y redo it; in a field they stay the field\'s text undo', () => {
  assert.equal(act('z', { meta: true }).action, 'undo-step')
  assert.equal(act('z', { ctrl: true }).action, 'undo-step')
  assert.equal(act('Z', { meta: true, shift: true }).action, 'redo-step')
  assert.equal(act('z', { ctrl: true, shift: true }).action, 'redo-step')
  assert.equal(act('y', { ctrl: true }).action, 'redo-step')
  assert.equal(act('y', { meta: true }).action, 'none', 'Cmd+Y is not a redo')
  assert.equal(act('z', { meta: true, alt: true }).action, 'none')
  assert.equal(act('Ω', { meta: true, code: 'KeyZ' }).action, 'undo-step', 'by the physical key on another layout')
  for (const field of ['box', 'details', 'form', 'other'] as const) {
    assert.equal(act('z', { meta: true, target: 'field', field }).action, 'none', `⌘Z in a ${field} field is its text undo`)
    assert.equal(act('z', { ctrl: true, shift: true, target: 'field', field }).action, 'none')
  }
  assert.equal(act('z', { meta: true }, { review: { ...ROWS, asking: 'undo' } }).action, 'none', 'a question waits for its answer')
  assert.equal(act('z', { meta: true }, { review: { ...ROWS, confirming: true }, confirming: true }).action, 'none')
  assert.equal(act('z', { meta: true }, { review: null }).action, 'none', 'not while the focus is in the details beside the review')
  assert.equal(act('z', { meta: true }, { triage: false, review: null }).action, 'undo-step', 'no review shown: the list\'s own ⌘Z (since 0.9.6)')
  assert.ok(reviewShortcutList().some(([k]) => k.startsWith('⌘Z')) && reviewShortcutList().some(([k]) => k.startsWith('⇧⌘Z')), 'listed under ?')
})

test('the undo chord reads the letter typed (QWERTZ, AZERTY), and waits under the shortcuts, a form or the merge suggestions', () => {
  assert.equal(act('y', { ctrl: true, code: 'KeyZ' }).action, 'redo-step', 'QWERTZ: Ctrl+Y redoes, though its key sits where Z is on QWERTY')
  assert.equal(act('z', { ctrl: true, code: 'KeyY' }).action, 'undo-step', 'QWERTZ: Ctrl+Z undoes')
  assert.equal(act('w', { ctrl: true, code: 'KeyZ' }).action, 'none', 'AZERTY: Ctrl+W is not an undo')
  for (const on of [{ help: true }, { form: 'merge' as const }, { suggestions: true }]) assert.equal(act('z', { meta: true }, on).action, 'none', JSON.stringify(on))
})

test('⌘Z on the list and the board: the status menu\'s changes, never in a field, not over Statuses or a review', () => {
  const list = { triage: false, review: null }
  assert.equal(act('z', { meta: true, target: 'task' }, list).action, 'undo-step')
  assert.equal(act('z', { ctrl: true, target: 'page' }, list).action, 'undo-step')
  assert.equal(act('z', { meta: true, shift: true }, list).action, 'redo-step')
  assert.equal(act('y', { ctrl: true }, list).action, 'redo-step')
  for (const field of ['box', 'details', 'form', 'other'] as const) assert.equal(act('z', { meta: true, target: 'field', field }, list).action, 'none', `in a ${field} field: its text undo`)
  assert.equal(act('z', { meta: true }, { ...list, settings: true }).action, 'none', 'not over Statuses')
  assert.equal(act('z', { meta: true }, { ...list, menu: true }).action, 'none', 'not over a menu')
  assert.equal(act('z', { meta: true }, { triage: true, review: null }).action, 'none', 'a review shown but not taking the keys: neither undo')
  assert.ok(shortcutList(false).some(([k, what]) => k.startsWith('⌘Z') && /status menu/.test(what)), 'listed under ?')
})
