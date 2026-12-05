// The keys of the Triage with AI review: moving between its rows, acting on the focused row, the
// quick-triage grammar inside a row's editor, and the whole run's two actions, each behind a
// confirm. Pure, so the rules are tested without a browser (review-keys.test.ts); keys.ts asks
// here first while the review takes the keys, and board.ts applies what comes back.
//
// Keys, with the review shown and the focus not in a field or in the details beside it:
//   ↓ ↑  J K        the next or previous row that can still be acted on
//   Home End        the first or last waiting row
//   A               accept the focused row (merge a duplicate row)
//   E               edit it
//   S               skip it, or restore a skipped one
//   X               mark its task done (as the status menu's X)
//   I               move its task to In Progress
//   Delete ⌫        ask "Delete …?"; again (or Enter) deletes, Esc keeps it
//   Shift+A         Accept all shown, after a confirm (Shift+A again or Enter)
//   U               Undo last triage, after a confirm (U again or Enter)
//   Esc             close the review (after any question, edit or armed date row)
// In a row's editor (quick triage, triage.ts):
//   1 2 3 4 0       priority urgent, high, medium, low, none
//   S, D            start or due; then 1 2 3 M W a day, P the date picker, 0 clears the field
//   Enter, A        accept as edited

import { moveCursor } from './keys.ts'
import { triageKey, type DateField, type TriageStep } from './triage.ts'

/** Where the review is, for its keys. */
export interface ReviewScreen {
  /** A row has the review's focus (its ring): the row keys act on it. */
  focused: boolean
  /** The focused row's editor is open. */
  editing: boolean
  /** The date row S or D armed in that editor, or null. */
  armed: DateField | null
  /** A row asks "Delete …?". */
  confirming: boolean
  /** The whole run's question shown: Accept all shown, or Undo last triage. */
  asking: RunQuestion | null
}

export type RunQuestion = 'accept-all' | 'undo'

/** What a key does in the review. */
export type ReviewStep =
  | { kind: 'move'; to: 'next' | 'previous' | 'first' | 'last' }
  | { kind: 'accept' }
  | { kind: 'edit' }
  | { kind: 'skip' }
  | { kind: 'done' }
  | { kind: 'progress' }
  /** Ask "Delete …?" on the focused row, or delete when a row already asks. */
  | { kind: 'delete' }
  /** Enter: yes to the question shown (the row's Delete, or the whole run's). */
  | { kind: 'confirm' }
  /** Ask about the whole run, or yes when that question is already shown. */
  | { kind: 'run'; question: RunQuestion }
  /** A quick-triage change in the editor. */
  | { kind: 'change'; step: TriageStep }
  /** Accept the editor's changes. */
  | { kind: 'save' }
  /** Taken, but nothing to do (a question waits, or the editor is open): the rest of the
   *  panel does not act on it either. */
  | { kind: 'none' }

const NONE: ReviewStep = { kind: 'none' }

/** What `key` does in the review, or null for a key it leaves to the rest of the panel (N, /, and
 *  the task keys for the task open beside it). Modifier chords, typing in a field, Esc and ?
 *  never get here (keys.ts). */
export function reviewKey(key: string, shift: boolean, review: ReviewScreen): ReviewStep | null {
  const k = key.length === 1 ? key.toLowerCase() : key
  // A question waits for its answer: only yes, the same key again, and Esc (keys.ts) count.
  if (review.asking) {
    if (k === 'Enter') return { kind: 'confirm' }
    if (k === 'a' && shift) return { kind: 'run', question: 'accept-all' }
    if (k === 'u' && !shift) return { kind: 'run', question: 'undo' }
    return NONE
  }
  if (review.confirming) return k === 'Enter' || k === 'Delete' || k === 'Backspace' ? { kind: 'confirm' } : NONE
  if (review.editing) {
    // The ring stays on the open editor until it is accepted or left (Enter, Esc).
    if (k === 'Enter' || (k === 'a' && !shift)) return { kind: 'save' }
    // The status menu's grammar, without its status keys (X, P, C) and T: they are not edits.
    const step = triageKey(key, review.armed, shift)
    if (step && step.kind !== 'status' && step.kind !== 'close') return { kind: 'change', step }
    return NONE
  }
  if (!shift || k.length > 1) {
    const move = MOVES[k]
    if (move) return { kind: 'move', to: move }
  }
  if (k === 'a' && shift) return { kind: 'run', question: 'accept-all' }
  if (k === 'u' && !shift) return { kind: 'run', question: 'undo' }
  // The row keys need a row with the ring; before that they are left to the rest of the panel.
  if (!review.focused || (shift && k.length === 1)) return null
  switch (k) {
    case 'a':
      return { kind: 'accept' }
    case 'e':
      return { kind: 'edit' }
    case 's':
      return { kind: 'skip' }
    case 'x':
      return { kind: 'done' }
    case 'i':
      return { kind: 'progress' }
    case 'Delete':
    case 'Backspace':
      return { kind: 'delete' }
    default:
      return null
  }
}

const MOVES: Record<string, 'next' | 'previous' | 'first' | 'last'> = { j: 'next', ArrowDown: 'next', k: 'previous', ArrowUp: 'previous', Home: 'first', End: 'last' }

/**
 * Where the focus goes for a move: J/K and the arrows through the rows that can still be acted on
 * (`rows`: waiting, skipped or being edited, in the review's order, which never changes), stopping
 * at the ends; Home and End to the first and last waiting row (`waiting`). From no focus, or from a
 * row that cannot be acted on, the next goes to the first after it in `order`.
 */
export function moveFocus(order: readonly string[], rows: readonly string[], waiting: readonly string[], from: string | null, to: 'next' | 'previous' | 'first' | 'last'): string | null {
  if (to === 'first') return waiting[0] ?? null
  if (to === 'last') return waiting.at(-1) ?? null
  const step = to === 'next' ? 1 : -1
  if (rows.length === 0 || from === null || rows.includes(from) || !order.includes(from)) return moveCursor(rows, from, step) ?? from
  // From a row that cannot be acted on any more: the nearest one past it, else the last on that side.
  const at = order.indexOf(from)
  const side = rows.filter((id) => (order.indexOf(id) - at) * step > 0)
  return (step === 1 ? side[0] : side.at(-1)) ?? moveCursor(rows, null, step === 1 ? -1 : 1)
}

/** Where the focus goes after acting on the row `from`: the next waiting row after it, else the
 *  last one before it, else it stays. */
export function afterAct(order: readonly string[], waiting: readonly string[], from: string): string {
  const at = order.indexOf(from)
  const others = waiting.filter((id) => id !== from)
  return others.find((id) => order.indexOf(id) > at) ?? others.filter((id) => order.indexOf(id) < at).at(-1) ?? from
}

/** The review's keys, as the ? list and the README show them. */
export function reviewShortcutList(): [string, string][] {
  return [
    ['↑ ↓  or  J K', 'Move between the rows still to decide (Home, End: the first, the last waiting row)'],
    ['A', 'Accept the row (its priority, start, due, project, or a move to In Progress or on hold); on a duplicate row, merge its tasks into the one to keep'],
    ['E', 'Edit the row; in the editor 1 2 3 4 0 set the priority, S or D then 1 2 3 M W the start or due (P picks a day, 0 leaves it as it is), Enter accepts, Esc cancels. On a duplicate row: the task to keep, its due day and priority'],
    ['S', 'Skip the row, or restore a skipped one (a duplicate group skipped is not suggested again)'],
    ['X', 'Mark the task done; on a duplicate row, merge, then mark the kept task done'],
    ['I', 'Move the task to In Progress (not on a duplicate row, nor when it is In Progress already)'],
    ['Delete  or  ⌫', 'Delete the task (on a duplicate row, the other copies, without merging): asks once in the row; again or Enter deletes, Esc keeps it'],
    ['Shift+A', 'Accept all shown, after a confirm (Shift+A again or Enter)'],
    ['U', 'Undo last triage, after a confirm (U again or Enter)'],
    ['⌘Z  or  Ctrl+Z', 'Undo the last action in the review (accept, edit accepted, merge, skip or restore, done, In Progress, delete; Accept all shown is one), one at a time'],
    ['⇧⌘Z  or  Ctrl+Shift+Z, Ctrl+Y', 'Redo what ⌘Z took back'],
    ['Esc', 'Answer No, leave the editor, or close the review']
  ]
}
