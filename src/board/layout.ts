// The full-screen layout of the board (since 0.7.0): what a surface of a given width gets, from a
// narrow floating workspace (about 700 px) to a maximised one on a large monitor. Pure, so the
// rules are tested on their own; board.ts applies them as CSS variables and a data attribute.
//
// - The details pane is docked beside the list or the board from DOCK_MIN wide, a third of the
//   width (DETAILS_MIN to DETAILS_MAX); below that it is stacked under them, so neither covers
//   the other.
// - Board columns are at least COLUMN_MIN wide, more on wider surfaces, and share what is left;
//   when they do not fit, the board scrolls sideways inside itself, never the page.
// - Quick add sits in the toolbar's single row from INLINE_MIN wide, else on a row of its own.

/** Narrower than this, the details are stacked under the list or the board. */
export const DOCK_MIN = 900
/** From this wide, quick add joins the toolbar row. */
export const INLINE_MIN = 1280
export const DETAILS_MIN = 340
export const DETAILS_MAX = 480

export interface FullLayout {
  details: 'docked' | 'stacked'
  /** The docked details' width, in pixels; null when stacked. */
  detailsWidth: number | null
  /** The least width of a board column, in pixels. */
  columnMin: number
  /** Quick add in the toolbar row. */
  quickInline: boolean
}

/** The full-screen layout for a surface `width` pixels wide. */
export function fullLayout(width: number): FullLayout {
  const docked = width >= DOCK_MIN
  return {
    details: docked ? 'docked' : 'stacked',
    detailsWidth: docked ? Math.round(Math.min(DETAILS_MAX, Math.max(DETAILS_MIN, width / 3))) : null,
    columnMin: !docked ? 220 : width < 1600 ? 250 : 290,
    quickInline: width >= INLINE_MIN
  }
}
