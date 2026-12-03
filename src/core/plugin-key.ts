// The plugin's own key, which `orca plugin open` needs to show its panel.
import { basename, dirname } from 'node:path'

/** The manifest's `id`. */
export const PLUGIN_ID = 'agent-tasks'

/** The key from where Orca runs the worker: an installed copy lives in
 *  `<plugins>/<key>/<content hash>/src/worker.ts`, and a development folder loads as
 *  `local.agent-tasks`. */
export function ownPluginKey(workerFile: string): string {
  const key = basename(dirname(dirname(dirname(workerFile))))
  return key.endsWith(`.${PLUGIN_ID}`) ? key : `local.${PLUGIN_ID}`
}
