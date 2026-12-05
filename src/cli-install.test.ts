// The CLI as the plugin installs it beside the data, run on its own, without Orca: `npm test`.
// worker.test.ts covers the same install through the worker, but needs Orca's test runner
// (`npm run test:orca`), which CI does not have.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cliFiles, installCli } from './worker.ts'

const SRC = dirname(fileURLToPath(import.meta.url))

/** Runs the installed `orca-tasks` with its data in `home`. */
function run(cli: string, home: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => execFile(cli, args, { env: { ...process.env, ORCA_TASKS_HOME: home }, timeout: 30_000 }, (error, out, err) => resolve({ code: error ? 1 : 0, out, err: error && !err ? String(error) : err })))
}

test('the installed CLI has every module it imports, and runs from its own folder', async () => {
  const home = await mkdtemp(join(tmpdir(), 'orca-tasks-cli-'))
  try {
    const cli = await installCli(home, SRC)
    // Node links every static import before running anything, so a module left out fails here.
    const list = await run(cli, home, ['list', '--json'])
    assert.equal(list.code, 0, list.err)
    assert.deepEqual(JSON.parse(list.out).tasks, [])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the CLI files are what it imports, never the worker, the board or tests, and none imports at run time', async () => {
  const files = await cliFiles(SRC)
  assert.ok([...files.keys()].every((file) => !file.startsWith('board/') && !file.endsWith('.test.ts') && file !== 'worker.ts'), [...files.keys()].join(' '))
  // The walk follows static imports only: a dynamic import() would leave its module behind.
  for (const [file, text] of files) assert.ok(!/\bimport\(\s*['"`]/.test(text), `${file} imports at run time`)
})

test('the walk reads imports as Node does: across lines and comments, indented, re-exported; strings and URLs are not imports', async () => {
  const src = await mkdtemp(join(tmpdir(), 'orca-tasks-src-'))
  const put = async (file: string, text: string) => {
    await mkdir(dirname(join(src, file)), { recursive: true })
    await writeFile(join(src, file), text, 'utf8')
  }
  try {
    await put('cli-bin.ts', [
      "import {",
      "  a, // the user's pick",
      "  b",
      "} from './core/a.ts'",
      "/* import { gone } from './core/gone.ts' */",
      "if (true) {",
      "  import './core/side.ts'",
      "}",
      "export function where() { return './core/not-a-module' }",
      "const home = 'https://example.com/x' // see './core/also-not'",
      ""
    ].join('\n'))
    await put('core/a.ts', "export * from './b.ts'\nexport const a = 1\n")
    await put('core/b.ts', "export const b = 2\n")
    await put('core/side.ts', "")
    assert.deepEqual([...(await cliFiles(src)).keys()].sort(), ['cli-bin.ts', 'core/a.ts', 'core/b.ts', 'core/side.ts'])
    await put('cli-bin.ts', "import { x } from '../outside.ts'\n")
    await assert.rejects(cliFiles(src), /cli-bin\.ts imports \.\.\/outside\.ts, outside the plugin's src folder/)
  } finally {
    await rm(src, { recursive: true, force: true })
  }
})
