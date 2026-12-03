// `orca-tasks send <id> --to-project`: a coding agent in the task's project, started with Orca's
// own CLI: in a new Orca workspace (`orca worktree create --project ... --agent ... --prompt ...`),
// or with `--mode branch` in the project's own checkout (`orca agent launch --worktree path:...`),
// told to start a new branch there. Runs only when someone runs that command. The worker uses
// Orca's host API instead.

import { BotError, type RunOrca } from './bots.ts'
import { TaskConflictError } from './tasks.ts'
import { busyCheckout, projectPrompt, workspaceName } from './project-send.ts'
import type { ProjectAgent, ProjectSend, Task } from './types.ts'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export interface CliCreateOptions {
  task: Task
  project: { name: string; id: string | null }
  agent: ProjectAgent
  note?: string
  notes?: boolean
  cli?: string
  by: ProjectSend['by']
  now?: () => Date
  /** Show it in Orca's window. */
  activate?: boolean
}

/** The `orca worktree create` arguments the CLI sends a task to its project with. */
export function worktreeCreateArgs(options: Omit<CliCreateOptions, 'by' | 'now'>): string[] {
  const prompt = projectPrompt(options.task, { note: options.note, notes: options.notes, cli: options.cli })
  const args = ['worktree', 'create', '--project', options.project.name, '--name', workspaceName(options.task), '--agent', options.agent, '--prompt', prompt, '--no-parent']
  if (options.activate) args.push('--activate')
  args.push('--json')
  return args
}

/** Runs `orca <args> --json` and answers its `result`, or throws what Orca said. */
async function orcaJson(run: RunOrca, args: string[], what: string): Promise<Record<string, unknown>> {
  const answer = await run(args)
  let parsed: Record<string, unknown> = {}
  try {
    parsed = record(JSON.parse(answer.stdout))
  } catch {
    const said = (answer.stderr || answer.stdout).trim().split('\n').slice(0, 3).join(' ')
    throw new BotError(answer.code === 127 ? 'orca_missing' : 'orca_failed', `${what} failed${said ? `: ${said}` : ''}`)
  }
  if (parsed.ok === false || answer.code !== 0) {
    const error = record(parsed.error)
    throw new BotError(typeof error.code === 'string' ? error.code : 'orca_failed', `${what} failed: ${typeof error.message === 'string' ? error.message : (answer.stderr || 'no details').trim()}`)
  }
  return record(parsed.result ?? parsed)
}

/** The agent's terminal as an `orca worktree create` or `orca agent launch` answer names it. */
function terminalOf(result: Record<string, unknown>): string | null {
  const launch = record(result.launch)
  const outcome = record(launch.outcome ?? result.outcome)
  if (typeof result.agentTerminalHandle === 'string') return result.agentTerminalHandle
  if (typeof outcome.handle === 'string') return outcome.handle
  const terminal = record(result.terminal)
  return typeof terminal.handle === 'string' ? terminal.handle : null
}

export interface CliInPlaceOptions extends Omit<CliCreateOptions, 'project'> {
  project: { name: string; id: string | null; path: string }
  base: string
  branch: string
}

/** The `orca agent launch` arguments for a branch in place: the agent in the checkout's folder. */
function agentLaunchArgs(options: Omit<CliInPlaceOptions, 'by' | 'now'>): string[] {
  const prompt = projectPrompt(options.task, { note: options.note, notes: options.notes, cli: options.cli, inPlace: { base: options.base, branch: options.branch } })
  return ['agent', 'launch', '--agent', options.agent, '--worktree', `path:${options.project.path}`, '--prompt', prompt, ...(options.activate ? ['--focus'] : []), '--json']
}

/** Starts the agent in the project's own checkout with Orca's CLI (`orca-tasks send --to-project
 *  --mode branch`), told to start `branch` off `base`, and answers the record to keep. */
export async function launchInCheckoutWithCli(run: RunOrca, options: CliInPlaceOptions): Promise<ProjectSend> {
  const now = options.now ?? (() => new Date())
  const where = `path:${options.project.path}`
  const shown = await orcaJson(run, ['worktree', 'show', '--worktree', where, '--json'], `orca worktree show ${where}`)
  const checkout = record(shown.worktree ?? shown)
  if (typeof checkout.id !== 'string') throw new BotError('orca_failed', `Orca has no workspace for ${options.project.name}'s own checkout (${options.project.path})`)
  const name = typeof checkout.displayName === 'string' && checkout.displayName !== '' ? checkout.displayName : options.project.name
  // No second agent where one is at work: its branch would be switched away under it. When Orca
  // cannot say, the send fails with what it said, rather than start one anyway.
  const listed = await orcaJson(run, ['agent', 'list', '--worktree', where, '--json'], `orca agent list --worktree ${where}`)
  const agents = (Array.isArray(listed.agents) ? listed.agents : []).map(record).filter((a) => a.worktreeId === undefined || a.worktreeId === checkout.id)
  const busy = busyCheckout(options.project.name, name, agents.map((a) => a.state))
  if (busy) throw new TaskConflictError(busy)
  const sentAt = now()
  const launched = await orcaJson(run, agentLaunchArgs(options), 'orca agent launch')
  return {
    project: options.project.name,
    project_id: options.project.id,
    workspace_id: checkout.id,
    workspace_name: name,
    terminal_id: terminalOf(launched),
    agent: options.agent,
    sent_at: sentAt.toISOString(),
    by: options.by,
    mode: 'branch',
    branch: options.branch,
    base: options.base
  }
}

/** Creates the workspace with Orca's CLI (`orca-tasks send --to-project`) and answers the record
 *  to keep on the task. */
export async function createWorkspaceWithCli(run: RunOrca, options: CliCreateOptions): Promise<ProjectSend> {
  const now = options.now ?? (() => new Date())
  const sentAt = now()
  const result = await orcaJson(run, worktreeCreateArgs(options), 'orca worktree create')
  const worktree = record(result.worktree ?? result)
  const id = typeof worktree.id === 'string' ? worktree.id : null
  if (!id) throw new BotError('orca_failed', 'orca worktree create did not name the new workspace')
  const terminal = terminalOf(result)
  return {
    project: options.project.name,
    project_id: options.project.id,
    workspace_id: id,
    workspace_name: typeof worktree.displayName === 'string' && worktree.displayName !== '' ? worktree.displayName : workspaceName(options.task),
    terminal_id: terminal,
    agent: options.agent,
    sent_at: sentAt.toISOString(),
    by: options.by
  }
}
