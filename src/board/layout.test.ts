// The board's layout rules, by surface width. Plain node:test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DETAILS_MAX, DETAILS_MIN, DOCK_MIN, boardLayout, ONE_ROW_MIN, TITLE_MIN } from './layout.ts'

const CASES: { name: string; width: number; details: 'docked' | 'stacked'; detailsWidth: number | null; columnMin: number; oneRow: boolean; title: boolean }[] = [
  { name: 'a narrow floating workspace', width: 700, details: 'stacked', detailsWidth: null, columnMin: 220, oneRow: false, title: false },
  { name: 'just below the dock width', width: DOCK_MIN - 1, details: 'stacked', detailsWidth: null, columnMin: 220, oneRow: false, title: false },
  { name: 'at the dock width: the details at their least', width: DOCK_MIN, details: 'docked', detailsWidth: DETAILS_MIN, columnMin: 250, oneRow: false, title: false },
  { name: 'a laptop', width: 1280, details: 'docked', detailsWidth: 427, columnMin: 250, oneRow: true, title: false },
  { name: 'a maximised floating workspace on a large monitor', width: 2560, details: 'docked', detailsWidth: DETAILS_MAX, columnMin: 290, oneRow: true, title: true },
  { name: 'just below one row', width: ONE_ROW_MIN - 1, details: 'docked', detailsWidth: 366, columnMin: 250, oneRow: false, title: false },
  { name: 'at one row', width: ONE_ROW_MIN, details: 'docked', detailsWidth: 367, columnMin: 250, oneRow: true, title: false },
  { name: 'just below the title width', width: TITLE_MIN - 1, details: 'docked', detailsWidth: 480, columnMin: 250, oneRow: true, title: false },
  { name: 'at the title width', width: TITLE_MIN, details: 'docked', detailsWidth: 480, columnMin: 250, oneRow: true, title: true }
]

for (const c of CASES) {
  test(`board layout: ${c.name} (${c.width} px)`, () => {
    assert.deepEqual(boardLayout(c.width), { details: c.details, detailsWidth: c.detailsWidth, columnMin: c.columnMin, oneRow: c.oneRow, title: c.title })
  })
}

test('board layout: docked details always leave the list at least half the width', () => {
  for (let width = DOCK_MIN; width <= 4000; width += 37) {
    const layout = boardLayout(width)
    const details = layout.detailsWidth ?? 0
    assert.ok(details >= DETAILS_MIN && details <= DETAILS_MAX)
    assert.ok(width - details >= width / 2, `${width}`)
  }
})
