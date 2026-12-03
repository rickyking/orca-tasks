// A branch in place: the base branches offered, the one to start at, a free branch name, and
// what `git` says about a checkout.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { busyCheckout } from './project-send.ts'
import { basesOf, branchUnavailable, chooseBase, freeBranch, isLocalProject, planInPlace, readBases, readRefs, uncommittedChanges, UNREAD, type RunGit } from './branches.ts'

test('the bases: the default branch first, then dev; only those that exist; dev is where it starts', () => {
  assert.deepEqual(basesOf({ heads: ['main', 'dev'], remote: [], originHead: null }), { branches: ['main', 'dev'], initial: 'dev', read: true })
  assert.deepEqual(basesOf({ heads: ['main'], remote: ['main', 'dev'], originHead: 'main' }), { branches: ['main', 'dev'], initial: 'dev', read: true }, 'dev on origin only counts')
  assert.deepEqual(basesOf({ heads: ['main', 'feature'], remote: [], originHead: null }), { branches: ['main'], initial: 'main', read: true }, 'no dev: the default branch')
  assert.deepEqual(basesOf({ heads: ['master'], remote: ['master'], originHead: 'master' }), { branches: ['master'], initial: 'master', read: true }, "the repo's default branch when it is not main")
  assert.deepEqual(basesOf({ heads: ['trunk', 'main'], remote: ['trunk'], originHead: 'trunk' }), { branches: ['trunk'], initial: 'trunk', read: true }, "origin's default first")
  assert.deepEqual(basesOf({ heads: ['dev'], remote: [], originHead: null }), { branches: ['dev'], initial: 'dev', read: true })
  assert.deepEqual(basesOf({ heads: ['feature'], remote: [], originHead: null }), { branches: [], initial: '', read: true }, 'none of main, master or dev')
})

test('the base to start at: the one remembered while it exists, else the initial one', () => {
  const bases = { branches: ['main', 'dev'], initial: 'dev', read: true }
  assert.equal(chooseBase(bases, 'main'), 'main')
  assert.equal(chooseBase(bases, 'release'), 'dev', 'remembered but gone')
  assert.equal(chooseBase(bases, null), 'dev')
  assert.equal(chooseBase(UNREAD, 'main'), 'main', 'unread: main or dev, the one remembered')
  assert.equal(chooseBase(UNREAD, 'feature-x'), 'dev', 'unread: the same rule, only main or dev')
})

test('a free branch name: the name, else -2, -3...', () => {
  assert.equal(freeBranch('fix-login-2ec2', ['main']), 'fix-login-2ec2')
  assert.equal(freeBranch('fix-login-2ec2', ['fix-login-2ec2']), 'fix-login-2ec2-2')
  assert.equal(freeBranch('fix-login-2ec2', ['fix-login-2ec2', 'fix-login-2ec2-2']), 'fix-login-2ec2-3')
})

test('what git says: the refs, uncommitted changes, and nothing when it cannot tell', async () => {
  const run: RunGit = async (_cwd, args) => {
    if (args[0] === 'for-each-ref') return { code: 0, stdout: 'refs/heads/main \nrefs/heads/feature/x \nrefs/remotes/origin/HEAD refs/remotes/origin/main\nrefs/remotes/origin/dev \n', stderr: '' }
    return { code: 0, stdout: ' M src/app.ts\nM  README.md\n', stderr: '' }
  }
  assert.deepEqual(await readRefs(run, '/p/web'), { heads: ['main', 'feature/x'], remote: ['dev'], originHead: 'main' })
  assert.deepEqual(await uncommittedChanges(run, '/p/web'), ['src/app.ts', 'README.md'])
  const broken: RunGit = async () => ({ code: 128, stdout: '', stderr: 'fatal: not a git repository' })
  assert.equal(await readRefs(broken, '/p/web'), null)
  assert.equal(await uncommittedChanges(broken, '/p/web'), null)
  const thrown: RunGit = async () => {
    throw new Error('spawn git ENOENT')
  }
  assert.equal(await readRefs(thrown, '/p/web'), null)
})

test('git runs only for a project on this computer; why a project cannot take a branch', async () => {
  assert.equal(isLocalProject({ path: '/p/web', hostId: 'local' }), true)
  assert.equal(isLocalProject({ path: '/p/web', hostId: null }), true)
  assert.equal(isLocalProject({ path: '/p/web', hostId: 'ssh:box' }), false)
  assert.equal(isLocalProject({ path: null, hostId: 'local' }), false)
  let ran = 0
  const counted: RunGit = async () => ((ran += 1), { code: 0, stdout: '', stderr: '' })
  assert.deepEqual(await readBases(counted, { path: '/p/web', hostId: 'ssh:box' }), { bases: UNREAD, taken: [] })
  assert.equal(ran, 0, 'no git for another host')
  assert.equal(branchUnavailable('web', UNREAD, null), "Orca has no workspace for web's own checkout")
  assert.equal(branchUnavailable('web', { branches: [], initial: '', read: true }, 'web'), 'web has no main or dev branch')
  assert.equal(branchUnavailable('web', UNREAD, 'web'), null)
})

test('a checkout with an agent at work in it (working, or waiting for a person) takes no branch in place', () => {
  const text = "An agent is at work in web's checkout (web - main); let it finish, or send the task in a new worktree."
  for (const state of ['working', 'permission', 'blocked', 'waiting']) assert.equal(busyCheckout('web', 'web - main', ['done', state]), text, state)
  assert.equal(busyCheckout('web', 'web - main', ['done', 'active', 'inactive', null, undefined]), null)
  assert.equal(busyCheckout('web', 'web - main', []), null, 'no agent there')
})

test('a branch in place, planned: the base, a free name; or no such base, or uncommitted changes (at most three named)', async () => {
  const git = (dirty: string[]): RunGit => async (_cwd, args) =>
    args[0] === 'for-each-ref' ? { code: 0, stdout: 'refs/heads/main \nrefs/heads/dev \nrefs/heads/fix-2ec2 \n', stderr: '' } : { code: 0, stdout: dirty.map((f) => ` M ${f}`).join('\n'), stderr: '' }
  const web = { name: 'web', path: '/p/web', hostId: 'local' }
  assert.deepEqual(await planInPlace(git([]), web, 'fix-2ec2', undefined, 'main'), { base: 'main', branch: 'fix-2ec2-2', problem: null })
  assert.deepEqual(await planInPlace(git([]), web, 'fix-2ec2', 'release', null), { base: 'release', branch: 'fix-2ec2-2', problem: { kind: 'base', text: 'web has no release branch; it has main and dev.' } }, 'the plan comes too, for a dry run')
  assert.deepEqual(await planInPlace(git(['a', 'b', 'c', 'd', 'e']), web, 'x', undefined, null), { base: 'dev', branch: 'x', problem: { kind: 'dirty', text: "web's checkout has uncommitted changes (a, b, c and 2 more). Commit or stash them yourself first, or send the task in a new worktree." } })
  assert.deepEqual(await planInPlace(git(['a']), { ...web, hostId: 'ssh:box' }, 'x', 'release', null), { base: 'release', branch: 'x', problem: null }, 'another host: nothing checked here, the agent checks')
})
