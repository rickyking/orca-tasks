// The review's action history for ⌘Z and ⇧⌘Z (triage-view.ts): what an apply adds, what undo and
// redo move between the lists, and that a 0.9.3 review (no history) reads as an empty one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appliedAction, emptyReview, markApplied, markRestored, patchReview, redoPatch, reviewOf, undoPatch, type ReviewAction, type TriageResult, type TriageReview } from './triage-view.ts'

const task = (id: string) => ({ id })

test('an apply is one action: only the rows it settled, with their rows before and after', () => {
  const review: TriageReview = { ...emptyReview(true), rows: { b: 'skipped', c: 'editing' } }
  const items = [{ id: 'a', changes: { priority: 'high' as const } }, { id: 'b', changes: { priority: 'low' as const } }, { id: 'c', done: true as const }, { id: 'd', delete: true as const }]
  const marks = markApplied(review, { applied: [task('a'), task('b')], done: [task('c')], deleted: [], skipped: [{ id: 'd', reason: 'it was deleted' }] })
  const action = appliedAction('Accept all shown (4 tasks)', review, items, marks) as ReviewAction
  assert.deepEqual(action.items.map((i) => i.id), ['a', 'b', 'c'], 'the refused one is not part of it')
  assert.deepEqual(action.rows, { a: { before: 'pending', after: 'accepted' }, b: { before: 'skipped', after: 'accepted' }, c: { before: 'pending', after: 'done' } }, 'an editor closed comes back waiting')
  assert.equal(appliedAction('Accept on "x"', review, [items[3]], markApplied(review, { applied: [], done: [], deleted: [], skipped: [{ id: 'd', reason: 'r' }] })), null, 'nothing applied: no action')
})

test('the history: a new action drops Redo; undo moves the last one to Redo and puts its rows back; redo moves it back', () => {
  const skip: ReviewAction = { label: 'Skip on "B"', items: [], rows: { b: { before: 'pending', after: 'skipped' } } }
  const done: ReviewAction = { label: 'Done on "C"', items: [{ id: 'c', done: true }], rows: { c: { before: 'pending', after: 'done' } } }
  let review = patchReview(emptyReview(true), { rows: { b: 'skipped' }, action: skip })
  review = patchReview(review, { rows: { c: 'done' }, action: done })
  assert.deepEqual(review.history?.map((a) => a.label), ['Skip on "B"', 'Done on "C"'])
  // ⌘Z twice: the last first, each row as it was.
  review = patchReview(review, undoPatch(review, done))
  assert.deepEqual([review.rows.c, review.history?.length, review.redo?.map((a) => a.label)], ['pending', 1, ['Done on "C"']])
  review = patchReview(review, undoPatch(review, skip))
  assert.deepEqual([review.rows.b, review.history, review.redo?.map((a) => a.label)], ['pending', [], ['Done on "C"', 'Skip on "B"']])
  // ⇧⌘Z: the last taken back first; a row-only action needs no apply.
  review = patchReview(review, redoPatch(review, skip))
  assert.deepEqual([review.rows.b, review.history?.map((a) => a.label), review.redo?.map((a) => a.label)], ['skipped', ['Skip on "B"'], ['Done on "C"']])
  review = patchReview(review, redoPatch(review, done, markApplied(review, { applied: [], done: [task('c')], deleted: [] })))
  assert.deepEqual([review.rows.c, review.history?.length, review.redo], ['done', 2, []])
  // A new action after an undo drops what Redo had.
  review = patchReview(review, undoPatch(review, done))
  review = patchReview(review, { rows: { b: 'pending' }, action: { label: 'Restore on "B"', items: [], rows: { b: { before: 'skipped', after: 'pending' } } } })
  assert.deepEqual(review.redo, [], 'Redo is gone once something else is done')
})

test('undo and redo that change nothing in the file: a task changed since is kept, and such an action leaves the lists', () => {
  const accept: ReviewAction = { label: 'Accept on "A"', items: [{ id: 'a', changes: { priority: 'high' } }], rows: { a: { before: 'pending', after: 'accepted' } } }
  let review = patchReview({ ...emptyReview(true), rows: { a: 'accepted' } }, { history: [accept] })
  const kept = patchReview(review, undoPatch(review, accept, ['a']))
  assert.deepEqual([kept.rows.a, kept.history, kept.redo], ['accepted', [], []], 'its task changed since: the row stays, nothing to redo')
  review = patchReview(review, undoPatch(review, accept))
  const failed = patchReview(review, redoPatch(review, accept, markApplied(review, { applied: [], done: [], deleted: [], skipped: [{ id: 'a', reason: 'it changed after the suggestion was made' }] })))
  assert.deepEqual([failed.rows.a, failed.history, failed.redo], ['pending', [], []], 'a redo that applied nothing is dropped, its row says why')
})

test('Undo last triage leaves nothing to step through; a review kept by 0.9.3 reads with no history', () => {
  const review = patchReview(emptyReview(true), { rows: { a: 'accepted' }, action: { label: 'Accept on "A"', items: [{ id: 'a', changes: { priority: 'high' } }], rows: { a: { before: 'pending', after: 'accepted' } } } })
  const after = patchReview(review, markRestored(review, ['a']))
  assert.deepEqual([after.rows.a, after.history, after.redo], ['pending', [], []])
  const old = reviewOf({ review: { open: true, rows: { a: 'skipped' }, edits: {}, failed: {} } } as unknown as TriageResult)
  assert.deepEqual([old.history, old.redo], [[], []])
  assert.deepEqual(patchReview(old, { rows: { b: 'skipped' } }).rows, { a: 'skipped', b: 'skipped' })
})

test('Redo takes again only the tasks ⌘Z put back', () => {
  const all: ReviewAction = { label: 'Accept all shown (2 tasks)', items: [{ id: 'a', changes: { priority: 'high' } }, { id: 'b', changes: { priority: 'low' } }], rows: { a: { before: 'pending', after: 'accepted' }, b: { before: 'pending', after: 'accepted' } } }
  const review = patchReview({ ...emptyReview(true), rows: { a: 'accepted', b: 'accepted' } }, { history: [all] })
  const after = patchReview(review, undoPatch(review, all, ['b']))
  assert.deepEqual([after.rows.a, after.rows.b], ['pending', 'accepted'], 'b changed since: its row stays')
  assert.deepEqual(after.redo?.[0].items.map((i) => i.id), ['a'])
  assert.deepEqual(Object.keys(after.redo?.[0].rows ?? {}), ['a'])
})
