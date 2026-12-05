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

export type BoardPlace = 'floating' | 'main'

/** The extension of a board file. */
export const BOARD_EXTENSION = '.agenttasks'

/** The plugin's name as people read it: the manifest's `name`, which manifest.test.ts checks. */
export const PLUGIN_NAME = 'Handoff Board'

/** The tab name the README and the hint suggest, and the board file's name in the main area. */
export const BOARD_TAB_NAME = PLUGIN_NAME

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
  return /^untitled(?:[-_ ]?\d+)?$/i.test(name.slice(0, -BOARD_EXTENSION.length)) && name.toLowerCase().endsWith(BOARD_EXTENSION)
}

/** The board files in the floating workspace's folder, by name (never a path); null when the
 *  worker cannot tell (Orca keeps the folder somewhere of its settings' choosing). */
export type FloatingBoards = string[] | null

/** The one step to put the board in the floating workspace, said to a person. */
const FIRST_STEP = `In the floating workspace, press + and choose Open ${PLUGIN_NAME}. It stays there.`

/** What the floating workspace holds, said to a person: in the place menu and after opening. */
export function floatingStatus(boards: FloatingBoards): string {
  if (boards === null) return FIRST_STEP
  return boards.length > 0 ? 'The board is one of its tabs.' : `No board there yet. ${FIRST_STEP}`
}

/** What to tell the person after asking Orca to show the floating workspace. */
export function floatingMessage(shown: boolean, boards: FloatingBoards): string {
  const status = floatingStatus(boards)
  if (shown) return `Opened Orca's floating workspace, full window. ${status}`
  const hasBoard = boards !== null && boards.length > 0
  return `Orca did not open the floating workspace: it is open already, or switched off in Orca's settings. Its own shortcut shows and hides it.${hasBoard ? '' : ` ${status}`}`
}

/** The hint for a board whose tab Orca named `untitled…`: how to rename it, in Orca's own gestures. */
export function renameHint(name: string): string {
  return `The board's tab in the floating workspace is called ${name}. To name it ${BOARD_TAB_NAME}: double-click the name on the tab (or right-click the tab, or the path above the board, and choose Rename), type ${BOARD_TAB_NAME} and press Enter.`
}
