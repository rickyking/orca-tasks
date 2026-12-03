import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownPluginKey } from './plugin-key.ts'

test('the plugin key comes from the folder Orca installed the worker in', () => {
  assert.equal(ownPluginKey('/data/orca/plugins/rickyking.agent-tasks/849a75e7/src/worker.ts'), 'rickyking.agent-tasks')
  assert.equal(ownPluginKey('/data/orca/plugins/someone-else.agent-tasks/current/src/worker.ts'), 'someone-else.agent-tasks')
  assert.equal(ownPluginKey('/code/orca-tasks/src/worker.ts'), 'local.agent-tasks', 'a development folder')
})
