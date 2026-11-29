// The full-screen layout's rules, by surface width. Plain node:test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DETAILS_MAX, DETAILS_MIN, DOCK_MIN, fullLayout, INLINE_MIN } from './layout.ts'

const CASES: { name: string; width: number; details: 'docked' | 'stacked'; detailsWidth: number | null; columnMin: number; quickInline: boolean }[] = [
  { name: 'a narrow floating workspace', width: 700, details: 'stacked', detailsWidth: null, columnMin: 220, quickInline: false },
  { name: 'just below the dock width', width: DOCK_MIN - 1, details: 'stacked', detailsWidth: null, columnMin: 220, quickInline: false },
  { name: 'at the dock width: the details at their least', width: DOCK_MIN, details: 'docked', detailsWidth: DETAILS_MIN, columnMin: 250, quickInline: false },
  { name: 'a laptop', width: 1280, details: 'docked', detailsWidth: 427, columnMin: 250, quickInline: false },
  { name: 'a maximised floating workspace on a large monitor', width: 2560, details: 'docked', detailsWidth: DETAILS_MAX, columnMin: 290, quickInline: true },
  { name: 'just below the inline width', width: INLINE_MIN - 1, details: 'docked', detailsWidth: 480, columnMin: 250, quickInline: false },
  { name: 'at the inline width', width: INLINE_MIN, details: 'docked', detailsWidth: 480, columnMin: 250, quickInline: true }
]

for (const c of CASES) {
  test(`full-screen layout: ${c.name} (${c.width} px)`, () => {
    assert.deepEqual(fullLayout(c.width), { details: c.details, detailsWidth: c.detailsWidth, columnMin: c.columnMin, quickInline: c.quickInline })
  })
}

test('full-screen layout: docked details always leave the list at least half the width', () => {
  for (let width = DOCK_MIN; width <= 4000; width += 37) {
    const layout = fullLayout(width)
    const details = layout.detailsWidth ?? 0
    assert.ok(details >= DETAILS_MIN && details <= DETAILS_MAX)
    assert.ok(width - details >= width / 2, `${width}`)
  }
})
