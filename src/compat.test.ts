// What a 1.0 Triage with AI run leaves in ~/.orca-tasks, read by 0.9.x (the last v0.9 tag's own code, taken
// from git): its CLI lists the tasks and applies and undoes the run's change rows, keeping the
// duplicate groups in the file; its ⌘Z and Redo leave a merge step alone instead of failing.
// Skipped where the repository has no v0.9 tag (a shallow checkout).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { TaskStore } from './core/store.ts'
import { appliedPatch, changeReview, emptyReview, mergeItem, mergeKey, parseTriage, readTriage, saveTriage, triageInputs, type TriageResult } from './core/ai-triage.ts'
import { DEFAULT_STATUSES } from './core/statuses.ts'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/** The last v0.9 tag, or null. */
function oldTag(): string | null {
  try {
    const tags = execFileSync('git', ['tag', '--list', 'v0.9.*', '--sort=-v:refname'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
    return tags[0] ?? null
  } catch {
    return null
  }
}

const TAG = oldTag()

test('0.9.x reads what a 1.0 Triage with AI run wrote: its CLI lists, applies and undoes the change rows and keeps the duplicates; its ⌘Z leaves a merge step alone', { skip: TAG ? false : 'no v0.9 tag in this checkout' }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-compat-'))
  const old = await mkdtemp(join(tmpdir(), 'orca-tasks-old-'))
  try {
    execFileSync('sh', ['-c', `git archive ${TAG} src | tar -x -C "${old}"`], { cwd: ROOT })
    // 1.0.0 writes the list, a run with a duplicate group and a change row, merges the group and
    // keeps that merge in the review's history.
    let clock = new Date(2026, 11, 1, 10)
    const store = new TaskStore({ home, now: () => (clock = new Date(clock.getTime() + 1000)) })
    const memo = (await store.add({ title: 'Send the board the Q4 memo', source: 'mail:memo' })).task
    const copy = (await store.add({ title: 'Q4 memo for the board', source: 'chat:memo' })).task
    const other = (await store.add({ title: 'Pay the hosting invoice' })).task
    const { tasks } = await store.read()
    const run: TriageResult = {
      run: 'run-1',
      run_date: '2026-12-01',
      status: { id: 'todo', name: 'To Do' },
      // As 1.0.0's own check of Claude Code's answer writes a suggestion.
      suggestions: parseTriage(JSON.stringify({ suggestions: [{ id: other.id, priority: 'low', reason: 'Small', confidence: 0.6 }] }), triageInputs(tasks, 'todo'), { runDate: '2026-12-01', statuses: DEFAULT_STATUSES, projects: [], tasks }).suggestions,
      merges: [{ key: mergeKey(memo.id), ids: [memo.id, copy.id], keep: memo.id, reason: 'Same memo', confidence: 0.9, based_on: { [memo.id]: memo.updated_at, [copy.id]: copy.updated_at } }],
      warnings: [],
      considered: 3,
      batches: 1,
      agent: 'Claude Code',
      review: emptyReview(true)
    }
    await saveTriage(home, run)
    // 0.9.x's review reads every suggestion's `duplicates` list (as `s.duplicates.length`).
    assert.ok((await readTriage(home))?.suggestions.every((x) => Array.isArray(x.duplicates)))
    const item = mergeItem(run.merges![0], run.review!, 'merge')
    const applied = await store.applyTriage('run-1', [item], '2026-12-01')
    assert.equal(applied.merges.length, 1)
    await changeReview(home, 'run-1', (review) => appliedPatch(review, applied, [item], `Merge into "${memo.title}"`))

    // 0.9.x's CLI on that home.
    const { run: oldCli } = (await import(pathToFileURL(join(old, 'src', 'cli.ts')).href)) as { run: (argv: string[], io: unknown) => Promise<number> }
    const cli = async (...argv: string[]) => {
      let stdout = ''
      let stderr = ''
      const code = await oldCli(argv, { stdout: (x: string) => (stdout += x), stderr: (x: string) => (stderr += x), stdin: async () => '', env: { ORCA_TASKS_HOME: home, PATH: process.env.PATH ?? '' } })
      return { code, stdout, stderr, json: stdout.trim().startsWith('{') ? JSON.parse(stdout) : null }
    }
    const list = await cli('list', '--all', '--json')
    assert.equal(list.code, 0, list.stderr)
    assert.equal(list.json.tasks.find((x: { id: string }) => x.id === copy.id)?.merged_into, memo.id, 'a merged task reads as one, as since 0.5.0')
    const apply = await cli('apply-triage', other.id, '--json')
    assert.equal(apply.code, 0, apply.stderr)
    assert.equal(apply.json.applied[0].priority, 'low')
    const kept = (await readTriage(home)) as TriageResult
    assert.deepEqual([kept.merges?.length, kept.review?.rows[mergeKey(memo.id)], kept.review?.rows[other.id]], [1, 'accepted', 'accepted'], 'the duplicates and their rows stay in the file')

    // 0.9.x's ⌘Z and Redo, as its worker runs them, on the merge step: nothing changes, it says why.
    const oldStore = (await import(pathToFileURL(join(old, 'src', 'core', 'store.ts')).href)) as { TaskStore: new (o: { home: string }) => { undoTriageItems: (run: string, ids: string[]) => Promise<{ restored: unknown[]; kept: { id: string }[] }>; applyTriage: (run: string, items: unknown[], day: string) => Promise<{ applied: unknown[]; skipped: { id: string }[] }> } }
    const before = JSON.parse(await readFile(join(home, 'tasks.json'), 'utf8')).tasks
    const step = await new oldStore.TaskStore({ home }).undoTriageItems('run-1', [item.id])
    assert.deepEqual([step.restored, step.kept.map((k) => k.id)], [[], [item.id]])
    const redo = await new oldStore.TaskStore({ home }).applyTriage('run-1', [item], '2026-12-01')
    assert.deepEqual([redo.applied, redo.skipped.map((k) => k.id)], [[], [item.id]])
    assert.deepEqual(JSON.parse(await readFile(join(home, 'tasks.json'), 'utf8')).tasks, before, 'no task changed')

    // Its Undo last triage puts back the whole run, the merge too.
    const undo = await cli('apply-triage', '--undo', '--json')
    assert.equal(undo.code, 0, undo.stderr)
    assert.equal((await store.get(copy.id)).merged_into ?? null, null)
    assert.equal((await store.get(other.id)).priority, 'none')
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(old, { recursive: true, force: true })
  }
})
