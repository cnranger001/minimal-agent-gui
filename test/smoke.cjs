// Drive a real Electron window and Python agent with a deterministic local Messages API.
const { app } = require('electron')
const { createServer } = require('node:http')
const { existsSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const assert = require('node:assert/strict')
const { createWindow } = require('../dist/main.js')

const root = process.env.AGENT_TEST_ROOT
assert.ok(root, 'Use npm test to create a temporary project')
const project = join(root, 'minimal-agent')
mkdirSync(project)
app.setPath('userData', join(root, 'profile'))
process.env.OPENAI_API_KEY = 'test-only'
process.env.OPENAI_MODEL = 'deepseek/deepseek-flash'
const requests = []
let streamClosed = false
const server = createServer(async (req, res) => {
  let data = ''
  for await (const chunk of req) data += chunk
  const { messages, tools, system } = JSON.parse(data)
  requests.push({ messages, tools, system, url: req.url, key: req.headers['x-api-key'] })
  const text = messages.at(-1).content
  if (text === 'error') { res.writeHead(401); res.end(); return }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = event => res.write(`data: ${JSON.stringify(event)}\n\n`)
  const start = block => emit({ type: 'content_block_start', index: 0, content_block: block })
  const stop = () => emit({ type: 'content_block_stop', index: 0 })
  const word = text => emit({ type: 'content_block_delta', delta: { type: 'text_delta', text } })
  const calls = {
    calculate: ['calc', { expression: '19 * 6' }],
    rule: ['instructions_write', { content: 'Use metric units.' }],
    memo: ['memory_write', { key: 'Color', value: 'Blue' }],
  }
  if (typeof text === 'string' && Object.hasOwn(calls, text)) {
    const [name, input] = calls[text]
    start({ type: 'tool_use', name, id: 'call1', input })
  } else {
    if (text === 'web') { start({ type: 'server_tool_use', id: 'search1', name: 'web_search' }); stop() }
    start({ type: 'text' })
    if (text === 'slow') {
      res.once('close', () => { streamClosed = true })
      word('Streaming now')
      return
    }
    if (Array.isArray(text)) word(`Tool returned **${text[0].content}**`)
    else if (text === 'web') word('A [source](https://example.com) <img src=x onerror="window.hacked=1"><script>alert(1)</script>')
    else if (text === 'example') {
      word('A **tool call** lets a model request a calculation. The Python function computes the result.\n\n')
      word('```python\nanswer = 19 * 6\nprint(answer)  # 114\n```\n\nThe agent passes `114` back to the model to finish the reply.')
    } else word(`Received ${text}`)
  }
  stop()
  res.end('data: [DONE]\n\n')
})

async function test() {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`
  const win = createWindow(project, false)
  const page = win.webContents
  const errors = []
  page.setBackgroundThrottling(false)
  page.on('console-message', details => { if (details.level === 'error') errors.push(details.message) })
  await once(page, 'did-finish-load')
  const js = code => page.executeJavaScript(code, true)
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const wait = async expression => {
    for (let i = 0; i < 180; i++) {
      if (await js(expression)) return
      await sleep(50)
    }
    throw Error(`Timed out on ${expression}. ${JSON.stringify(errors)} ${await js('document.body.innerText.slice(-600)')}`)
  }
  const online = `document.querySelector('#status.online') !== null`
  const idle = `!document.querySelector('#send.stop') && ${online}`
  async function send(text, finish = true) {
    await js(`{const box=document.getElementById('prompt');box.value=${JSON.stringify(text)};box.dispatchEvent(new Event('input'));box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))}`)
    if (finish) await wait(idle)
  }
  async function screenshot(name) {
    if (!process.env.AGENT_SCREENSHOTS) return
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    await sleep(180)
    const image = await page.capturePage(undefined, { stayHidden: true })
    writeFileSync(join(process.env.AGENT_SCREENSHOTS, `${name}.png`), image.toPNG())
  }
  await wait(online)
  assert.equal(await js('document.title'), 'Minimal Agent GUI')
  await js('Promise.all(Array.from(document.images, image => image.decode()))')
  assert.ok(await js('document.querySelector(".brand img").naturalWidth >= 256'))
  assert.ok(await js('document.querySelector(".hero").naturalWidth >= 1200'))
  await screenshot('home')
  assert.equal(await js('typeof process'), 'undefined')
  assert.equal(await js('typeof require'), 'undefined')
  await click('#ideas button')
  assert.match(await js('document.querySelector("textarea").value'), /Python/)
  assert.equal(requests.length, 0)
  await click('#tools'); assert.equal(await js('document.querySelectorAll(".field").length'), 9); await click('#close')
  await send('calculate')
  assert.equal(requests[0].key, 'test-only')
  assert.equal(requests[0].url, '/v1/messages')
  assert.equal(requests[0].tools.at(-1).name, 'web_search')
  assert.equal(await js('document.querySelector(".trace pre").textContent'), '114')
  assert.equal(await js('document.querySelector(".markdown strong").textContent'), '114')
  await send('example')
  assert.equal(requests.at(-1).messages.length, 5)
  assert.ok(await js('document.querySelector(".byline img").src === document.querySelector(".brand img").src'))
  await screenshot('chat')
  await click('#new'); await send('你好，世界')
  assert.equal(requests.at(-1).messages.length, 1)
  assert.equal(requests.at(-1).messages[0].content, '你好，世界')
  await click('#search'); await click('#body .chat-link:last-child .row')
  assert.equal(await js('document.querySelectorAll(".exchange").length'), 2)
  await send('rule', false); await wait('document.querySelector("dialog").open')
  assert.equal(await js('document.querySelector("dialog pre").textContent'), 'Use metric units.')
  await click('.choices button'); await wait(idle)
  assert.ok(!existsSync(join(project, 'AGENTS.md')))
  await send('rule', false); await wait('document.querySelector("dialog").open'); await click('.choices .primary'); await wait(idle)
  assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8').trim(), 'Use metric units.')
  await click('#instructions'); await wait('document.querySelector("dialog").open')
  assert.equal(await js('document.querySelector("dialog pre").textContent'), 'Use metric units.')
  await click('#close')
  await send('memo'); await click('#memory'); await wait('document.querySelector("dialog").open')
  assert.match(await js('document.querySelector("dialog pre").textContent'), /Blue/)
  await click('#close'); await send('web')
  assert.ok(requests.at(-1).system.includes('Blue'))
  assert.equal(await js('document.querySelectorAll(".markdown img, .markdown script").length'), 0)
  assert.equal(await js('document.querySelectorAll(".trace .web").length'), 1)
  assert.equal(await js('Boolean(window.hacked)'), false)
  assert.equal(await js('document.querySelector(".markdown a").href'), 'https://example.com/')
  await send('error'); assert.match(await js('document.querySelector(".issue").textContent'), /401/)
  await send('slow', false); await wait(`document.querySelector('.streaming')?.textContent === 'Streaming now'`)
  await click('#send'); await wait(idle); await send('resume')
  assert.ok(streamClosed, 'Stop should close the streaming request')
  assert.equal(requests.at(-1).messages[0].content, 'calculate')
  assert.equal(requests.at(-1).messages[2].content[0].content, '114')
  assert.ok(!requests.at(-1).messages.some(m => m.content === 'error'))
  assert.ok(!requests.at(-1).messages.some(m => m.content === 'slow'))
  await click('#recent .chat-link:last-child .row')
  await send('another chat')
  assert.equal(requests.at(-1).messages[0].content, '你好，世界')
  assert.equal(requests.at(-1).messages.length, 3)
  assert.match(requests.at(-1).system, /Use metric units/)
  assert.match(requests.at(-1).system, /Blue/)
  await click('#recent .icon'); await click('.choices .primary'); await wait('document.querySelectorAll("#recent .chat-link").length === 1')
  await click('#new'); win.setSize(760, 560); await screenshot('narrow')
  assert.ok(await js('document.body.scrollWidth <= innerWidth'))
  assert.ok(await js('document.querySelector("#ideas").getBoundingClientRect().bottom <= document.querySelector("footer").getBoundingClientRect().top'))
  assert.deepEqual(errors, [])
  console.log('PASS: Electron + ACP + Python, tools, Markdown, Unicode, history, approval, memory, errors, stop and resume')
  win.destroy()
}

const timeout = setTimeout(() => { console.error('Electron test timed out'); app.exit(1) }, 60000)
app.whenReady().then(test).then(() => {
  clearTimeout(timeout)
  server.close()
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
