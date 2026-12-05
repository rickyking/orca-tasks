// The board's layout for its width (since 0.7.0): what a surface of a given width gets, from a
// narrow floating workspace (about 700 px) to a maximised one on a large monitor. Pure, so the
// rules are tested on their own; board.ts applies them as CSS variables and a data attribute.
//
// - The details pane is docked beside the list or the board from DOCK_MIN wide, a third of the
//   width (DETAILS_MIN to DETAILS_MAX); below that it is stacked under them, so neither covers
//   the other.
// - Board columns are at least COLUMN_MIN wide, more on wider surfaces, and share what is left;
//   when they do not fit, the board scrolls sideways inside itself, never the page.
// - The toolbar is one row from ONE_ROW_MIN wide (since 1.0.0), else two: List | Board, quick add,
//   Triage with AI and ⋯ on the first, search, the filters and the counts on the second. The
//   "Handoff Board" title shows from TITLE_MIN wide.

/** Narrower than this, the details are stacked under the list or the board. */
export const DOCK_MIN = 900
/** From this wide, the toolbar is one row. */
export const ONE_ROW_MIN = 1100
/** From this wide, the toolbar starts with the "Handoff Board" title. */
export const TITLE_MIN = 1440
export const DETAILS_MIN = 340
export const DETAILS_MAX = 480

export interface BoardLayout {
  details: 'docked' | 'stacked'
  /** The docked details' width, in pixels; null when stacked. */
  detailsWidth: number | null
  /** The least width of a board column, in pixels. */
  columnMin: number
  /** The toolbar in one row. */
  oneRow: boolean
  /** The title at the toolbar's start. */
  title: boolean
}

/** The board's layout for a surface `width` pixels wide. */
export function boardLayout(width: number): BoardLayout {
  const docked = width >= DOCK_MIN
  return {
    details: docked ? 'docked' : 'stacked',
    detailsWidth: docked ? Math.round(Math.min(DETAILS_MAX, Math.max(DETAILS_MIN, width / 3))) : null,
    columnMin: !docked ? 220 : width < 1600 ? 250 : 290,
    oneRow: width >= ONE_ROW_MIN,
    title: width >= TITLE_MIN
  }
}
