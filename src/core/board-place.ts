// Where the board opens: Orca's floating workspace (recommended) or the main area (a tab of the
// focused workspace). Pure rules; the worker does the file and host calls.
//
// What Orca lets a plugin do here: show the floating workspace (`commands.run` with
// `floatingWorkspace.maximize`, which opens it full window, and only while it is switched on
// and closed), but not open a file in it or pick its tab, and not name the file a new-file
// contribution makes (always `untitled.<ext>`). A board's page never learns its own file's path
// or name. So the worker looks for board files in the floating workspace's default folder
// (`<Orca's user data>/floating-workspace`; Orca's settings can move it, and then it is unknown).
// No Node imports: the board's page uses the texts too.

export const BOARD_PLACES = ['floating', 'main'] as const
export type BoardPlace = (typeof BOARD_PLACES)[number]

/** The extension of a board file. */
export const BOARD_EXTENSION = '.agenttasks'

/** The tab name the README and the hint suggest. */
export const BOARD_TAB_NAME = 'Agent Tasks'

/** The floating workspace's default folder, or null on a platform Orca keeps it elsewhere. */
export function defaultFloatingFolder(platform: string, home: string, env: Record<string, string | undefined>): string | null {
  // Electron's user data folder for an app named "orca"; both platforms join paths with /.
  if (platform === 'darwin') return `${home}/Library/Application Support/orca/floating-workspace`
  if (platform === 'linux') return `${env.XDG_CONFIG_HOME?.trim() || `${home}/.config`}/orca/floating-workspace`
  return null
}

/** Board files among a folder's names, in name order. */
export function boardFiles(names: readonly string[]): string[] {
  return names.filter((name) => name.toLowerCase().endsWith(BOARD_EXTENSION) && name.length > BOARD_EXTENSION.length).sort()
}

/** The name Orca gives a new board file: `untitled.agenttasks`, `untitled-1.agenttasks`... */
export function isUntitledBoard(name: string): boolean {
  return /^untitled(?:[-_ ]?\d+)?\.agenttasks$/i.test(name)
}

/** What the floating workspace holds, as far as the worker can tell. */
export interface FloatingBoards {
  /** The default folder exists, so `boards` is what is in it; false: Orca keeps it elsewhere. */
  known: boolean
  /** The board files there, by name (never a path). */
  boards: string[]
}

/** The one step to put the board in the floating workspace, said to a person. */
export const FIRST_STEP = 'In the floating workspace, press + and choose Open Agent Tasks board. It stays there.'

/** What to tell the person after asking Orca to show the floating workspace. */
export function floatingMessage(shown: boolean, floating: FloatingBoards): string {
  const hasBoard = floating.known && floating.boards.length > 0
  const step = hasBoard ? '' : ` ${floating.known ? 'No board there yet. ' : ''}${FIRST_STEP}`
  if (shown) return `Opened Orca's floating workspace, full window.${hasBoard ? ' The board is one of its tabs.' : step}`
  return `Orca did not open the floating workspace: it is open already, or switched off in Orca's settings. Its own shortcut shows and hides it.${step}`
}

/** The hint for a board whose tab Orca named `untitled…`: how to rename it, in Orca's own gestures. */
export function renameHint(name: string): string {
  return `The board's tab in the floating workspace is called ${name}. To name it ${BOARD_TAB_NAME}: double-click the name on the tab (or right-click the tab, or the path above the board, and choose Rename), type ${BOARD_TAB_NAME} and press Enter.`
}
