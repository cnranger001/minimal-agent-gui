// Wait for Electron and its Python worker to release Windows file handles before cleanup.
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { spawnSync } = require('node:child_process')
const assert = require('node:assert/strict')

const base = resolve(tmpdir())
const root = mkdtempSync(join(base, 'minimal-agent-test-'))
try {
  const result = spawnSync(require('electron'), [join(__dirname, 'smoke.cjs')], {
    stdio: 'inherit', windowsHide: true,
    env: { ...process.env, MINIMAL_AGENT_COMMAND: '', OPENAI_API_KEY: 'test-only', AGENT_TEST_ROOT: root },
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  assert.equal(dirname(resolve(root)), base)
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}
