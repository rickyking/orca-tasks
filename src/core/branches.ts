// What sending a task "in place" (a new branch in the project's own checkout, no new worktree)
// needs to know about the project's Git checkout: the base branches it can start from (main or dev,
// only those that exist), the branch name that is still free, and whether the checkout has
// uncommitted changes. Read with `git` in the project's folder, which only works for a project on
// this computer; for one on another host the answers are null and the agent checks for itself.
// The worker and the CLI read; the pure parts are tested in branches.test.ts.

import { execFile } from 'node:child_process'
import { OR_NEW_WORKTREE } from './project-send.ts'

export interface GitRun {
  code: number
  stdout: string
  stderr: string
}

/** Runs `git <args>` in `cwd`. */
export type RunGit = (cwd: string, args: readonly string[]) => Promise<GitRun>

export function defaultRunGit(timeoutMs = 8000): RunGit {
  return (cwd, args) =>
    new Promise((resolve) => {
      execFile('git', ['-C', cwd, ...args], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        const raw = (error as { code?: unknown } | null)?.code
        const code = error ? (typeof raw === 'number' ? raw : 1) : 0
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      })
    })
}

/** The branches of a checkout, as `git for-each-ref` lists them. */
export interface Refs {
  /** Local branches (`refs/heads/...`), by name. */
  heads: string[]
  /** origin's branches (`refs/remotes/origin/...`), by name, without `HEAD`. */
  remote: string[]
  /** origin's default branch (`refs/remotes/origin/HEAD` points at it), or null. */
  originHead: string | null
}

/** The base branches a branch in place can start from, and the one to start at. */
export interface Bases {
  /** The repo's default branch first (origin's, else main, else master), then dev; only those
   *  that exist, locally or on origin. Empty when there is none of them. */
  branches: string[]
  /** dev when it exists, else the default branch; '' when there is no branch. */
  initial: string
  /** false: `git` could not read them (a project on another host), so main and dev are offered
   *  unchecked. */
  read: boolean
}

/** What a branch in place offers when the branches could not be read. */
export const UNREAD: Bases = { branches: ['main', 'dev'], initial: 'dev', read: false }

/** The bases to offer from `refs`. */
export function basesOf(refs: Refs): Bases {
  const has = (name: string) => refs.heads.includes(name) || refs.remote.includes(name)
  const fallback = ['main', 'master'].find(has) ?? null
  const main = refs.originHead && has(refs.originHead) ? refs.originHead : fallback
  const branches = [...new Set([...(main ? [main] : []), ...(has('dev') ? ['dev'] : [])])]
  return { branches, initial: has('dev') ? 'dev' : (branches[0] ?? ''), read: true }
}

/** The base to start at: the one remembered while it is still offered, else `bases.initial`. */
export function chooseBase(bases: Bases, remembered: string | null | undefined): string {
  return remembered && bases.branches.includes(remembered) ? remembered : bases.initial
}

/** `name`, or `name-2`, `name-3`... the first that is not a branch yet. */
export function freeBranch(name: string, heads: readonly string[]): string {
  if (!heads.includes(name)) return name
  let n = 2
  while (heads.includes(`${name}-${n}`)) n += 1
  return `${name}-${n}`
}

/** The checkout's branches, or null when `git` cannot read them (not a Git folder, not here).
 *  One `git for-each-ref`: `%(symref)` names what `origin/HEAD` points at. */
export async function readRefs(run: RunGit, path: string): Promise<Refs | null> {
  const listed = await run(path, ['for-each-ref', '--format=%(refname) %(symref)', 'refs/heads', 'refs/remotes/origin']).catch(() => null)
  if (!listed || listed.code !== 0) return null
  const refs: Refs = { heads: [], remote: [], originHead: null }
  for (const line of listed.stdout.split('\n')) {
    const [ref = '', target = ''] = line.trim().split(' ')
    if (ref.startsWith('refs/heads/')) refs.heads.push(ref.slice('refs/heads/'.length))
    else if (ref === 'refs/remotes/origin/HEAD') refs.originHead = target.startsWith('refs/remotes/origin/') ? target.slice('refs/remotes/origin/'.length) : null
    else if (ref.startsWith('refs/remotes/origin/')) refs.remote.push(ref.slice('refs/remotes/origin/'.length))
  }
  return refs
}

/** The tracked files with uncommitted changes (staged or not; untracked files do not count), or
 *  null when `git` cannot tell. */
export async function uncommittedChanges(run: RunGit, path: string): Promise<string[] | null> {
  const status = await run(path, ['status', '--porcelain', '--untracked-files=no']).catch(() => null)
  if (!status || status.code !== 0) return null
  return status.stdout
    .split('\n')
    .map((line) => line.slice(3).trim())
    .filter((file) => file !== '')
}

/** Whether `git` can be run on the project's folder from here: a project on this computer. */
export function isLocalProject(project: { path: string | null; hostId: string | null }): project is { path: string; hostId: string | null } {
  return typeof project.path === 'string' && project.path !== '' && (project.hostId === null || project.hostId === 'local')
}

/** A project's bases, and the branch names taken (local and origin's), as `git` reads them; UNREAD for a project that is
 *  not on this computer or not readable. */
export async function readBases(run: RunGit, project: { path: string | null; hostId: string | null }): Promise<{ bases: Bases; taken: string[] }> {
  const refs = isLocalProject(project) ? await readRefs(run, project.path) : null
  return refs ? { bases: basesOf(refs), taken: [...refs.heads, ...refs.remote] } : { bases: UNREAD, taken: [] }
}

/** Why a project cannot take a branch in its checkout, or null when it can. */
export function branchUnavailable(project: string, bases: Bases, checkout: string | null): string | null {
  if (checkout === null) return `Orca has no workspace for ${project}'s own checkout`
  return bases.branches.length === 0 ? `${project} has no main or dev branch` : null
}

/** A branch in place, planned and checked as far as `git` can from here: the base (`asked`, else
 *  the one remembered while it exists, else dev, else the default branch) and a free branch
 *  name, with `problem` when it cannot start: the base does not exist, or the checkout has
 *  uncommitted changes (tracked files; untracked ones do not count). The worker and the CLI
 *  phrase nothing of their own; a dry run shows the problem with the rest. */
export async function planInPlace(
  run: RunGit,
  project: { name: string; path: string | null; hostId: string | null },
  name: string,
  asked: string | undefined,
  remembered: string | null | undefined
): Promise<{ base: string; branch: string; problem: { kind: 'base' | 'dirty'; text: string } | null }> {
  const local = isLocalProject(project)
  const [{ bases, taken }, changes] = await Promise.all([readBases(run, project), local ? uncommittedChanges(run, project.path) : null])
  const base = asked ?? chooseBase(bases, remembered)
  const plan = { base, branch: freeBranch(name, taken) }
  if (bases.read && !bases.branches.includes(base)) {
    const offered = bases.branches.length > 0 ? `; it has ${bases.branches.join(' and ')}` : ''
    return { ...plan, problem: { kind: 'base', text: `${project.name} has no ${base || 'main or dev'} branch${offered}.` } }
  }
  if (changes && changes.length > 0) {
    const more = changes.length > 3 ? ` and ${changes.length - 3} more` : ''
    return { ...plan, problem: { kind: 'dirty', text: `${project.name}'s checkout has uncommitted changes (${changes.slice(0, 3).join(', ')}${more}). Commit or stash them yourself first, ${OR_NEW_WORKTREE}` } }
  }
  return { ...plan, problem: null }
}
