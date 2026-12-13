// Run a minimal ACP peer in a separate Node process with no Python installation or project files.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { createInterface } = require('node:readline')
const { once, EventEmitter } = require('node:events')
const { tmpdir } = require('node:os')

if (process.argv[2] === '--agent') {
  const write = message => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }))
  createInterface({ input: process.stdin }).on('line', line => {
    const { jsonrpc, method, params, id } = JSON.parse(line)
    assert.equal(jsonrpc, '2.0')
    if (method === 'initialize') {
      assert.equal(params.protocolVersion, 1)
      write({ id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } })
    } else if (method === 'session/new') {
      assert.equal(params.cwd, tmpdir())
      write({ id, result: { sessionId: 'from-server' } })
    } else if (method === 'session/prompt') {
      assert.equal(params.sessionId, 'from-server')
      assert.deepEqual(params.prompt, [{ type: 'text', text: 'hello' }])
      const update = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }
      write({ method: 'session/update', params: { sessionId: params.sessionId, update } })
      write({ id, result: { stopReason: 'end_turn' } })
    } else assert.fail(method)
  })
} else {
  process.env.MINIMAL_AGENT_COMMAND = process.execPath
  process.env.MINIMAL_AGENT_ARGS = JSON.stringify([__filename, '--agent'])
  process.env.MINIMAL_AGENT_HOME = tmpdir()
  process.env.OPENAI_API_KEY = 'test-only'
  const { AgentClient } = require(join(__dirname, '..', 'dist', 'acp.js'))
  const events = new EventEmitter()
  const io = new AgentClient(tmpdir(), event => events.emit(event.type, event))
  const timeout = setTimeout(() => { io.close(); process.exitCode = 1 }, 10000)
  async function test() {
    const ready = once(events, 'ready')
    await io.start()
    assert.equal((await ready)[0].notes, false)
    const text = once(events, 'text')
    const done = once(events, 'done')
    await io.ask({ id: 'local-id', text: 'hello' })
    assert.equal((await text)[0].text, 'hi')
    await done
    await io.forget('local-id')
    console.log('PASS: standalone GUI client against an independent ACP v1 agent')
  }
  test().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
    clearTimeout(timeout)
    io.close()
  })
}
