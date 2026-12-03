// What the send forms chose last time, per project, in `<home>/send-prefs.json`: `projects` for
// sending to a bot (the worker reads and writes it), `toProject` for sending to a project (the
// worker writes it; the worker and the CLI read it, so `orca-tasks send --to-project` starts from
// the same mode and base branch as the panel).

import { join } from 'node:path'
import { readJson, writeJson } from './json-file.ts'
import { PROJECT_AGENTS, PROJECT_MODES, type ProjectAgent, type ProjectMode } from './types.ts'

export const SEND_PREFS_FILE = 'send-prefs.json'

/** What the send-to-project form chose last time, per project. */
export interface ProjectPrefs {
  agent: ProjectAgent
  notes: boolean
  state: string | null
  /** As for a bot send: "leave the status as it is" was the choice. */
  keepState: boolean
  open: boolean
  /** A new worktree, or a branch in the project's own checkout. Since 1.1.0. */
  mode: ProjectMode
  /** The base branch chosen for a branch in place, or null. Since 1.1.0. */
  base: string | null
}

/** The key a project's send choices are kept under: its name, or "" for tasks without one. */
export function prefsKey(project: string | null | undefined): string {
  return project ?? ''
}

type PrefsFile = { projects?: Record<string, unknown>; toProject?: Record<string, unknown> }

export async function readPrefsFile(home: string): Promise<PrefsFile> {
  const raw = await readJson(join(home, SEND_PREFS_FILE))
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as PrefsFile) : {}
}

/** Writes the file in one step (beside it, then renamed), so the CLI never reads half of it. */
export function writePrefsFile(home: string, file: PrefsFile): Promise<void> {
  return writeJson(join(home, SEND_PREFS_FILE), file, 2)
}

/** What the send-to-project form chose last time, per project. */
export async function readProjectPrefs(home: string): Promise<Record<string, ProjectPrefs>> {
  return projectPrefsOf(await readPrefsFile(home))
}

function projectPrefsOf(file: PrefsFile): Record<string, ProjectPrefs> {
  const raw = file.toProject
  const out: Record<string, ProjectPrefs> = {}
  for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    const p = value as Partial<ProjectPrefs> | null
    if (!p || typeof p !== 'object') continue
    out[key] = {
      agent: (PROJECT_AGENTS as readonly unknown[]).includes(p.agent) ? (p.agent as ProjectAgent) : 'claude',
      notes: p.notes !== false,
      state: typeof p.state === 'string' && p.state !== '' ? p.state : null,
      keepState: p.keepState === true,
      open: p.open === true,
      mode: (PROJECT_MODES as readonly unknown[]).includes(p.mode) ? (p.mode as ProjectMode) : 'worktree',
      base: typeof p.base === 'string' && p.base !== '' ? p.base : null
    }
  }
  return out
}

export async function writeProjectPrefs(home: string, key: string, prefs: ProjectPrefs): Promise<void> {
  const file = await readPrefsFile(home)
  await writePrefsFile(home, { ...file, toProject: { ...projectPrefsOf(file), [key]: prefs } })
}
