// Drive a real Electron window and Python agent with local Messages and Gemini API fixtures.
const { app, dialog, shell } = require('electron')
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
process.env.MINIMAL_AGENT_ARTIFACTS = join(root, 'files')
mkdirSync(project)
app.setPath('userData', join(root, 'profile'))
process.env.OPENAI_API_KEY = 'test-only'
process.env.GEMINI_API_KEY = 'google-only'
process.env.OPENAI_MODEL = 'deepseek/deepseek-flash'
const requests = []
const reviews = []
const goal = 'My goal is to learn how to architect and design an AI agent, preferably in Python. How can you help me?'
let releaseReview
const gate = new Promise(resolve => { releaseReview = resolve })
let streamClosed = false
async function simulateModel(req, res) {
  let data = ''
  for await (const chunk of req) data += chunk
  const body = JSON.parse(data)
  if (req.url === '/v1/chat/completions') {
    assert.equal(req.socket.localPort, gemma.address().port)
    assert.equal(req.headers.authorization, undefined)
    assert.equal(body.messages.length, 1)
    const pages = body.messages[0].content.slice(1)
    assert.equal(pages.length, 2)
    assert.ok(pages.every(p => p.image_url.url.startsWith('data:image/png;base64,iVBORw0KGgo')))
    return res.end(JSON.stringify({ choices: [{ message: { content: '{"issues":[]}' } }],
      usage: { prompt_tokens: 780, completion_tokens: 10 } }))
  }
  const instruction = body.system ?? body.systemInstruction?.parts[0].text ?? ''
  if (instruction.startsWith('You are the MemoryExtractor.')) {
    const payload = JSON.parse(body.messages?.[0].content ?? body.contents[0].parts[0].text)
    reviews.push({ ...payload, port: req.socket.localPort, headers: req.headers, tools: body.tools, url: req.url })
    if (payload.message === 'Fail this review') {
      res.writeHead(403)
      res.end('never show raw server details')
      return
    }
    const candidates = []
    if (payload.message === goal) {
      await gate
      candidates.push({ key: 'Response language', value: 'Chinese', evidence: 'Chinese', action: 'set' })
    }
    const text = JSON.stringify(candidates)
    const packet = body.contents ? { candidates: [{ content: { parts: [{ text }] } }] }
      : { type: 'content_block_delta', delta: { type: 'text_delta', text } }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify(packet) + '\n\n')
    return
  }
  if (req.url.startsWith('/v1beta/models/')) {
    requests.push({ ...body, url: req.url, key: req.headers['x-goog-api-key'], otherKey: req.headers['x-api-key'] })
    const result = body.contents.at(-1).parts[0].functionResponse
    const part = result ? { text: 'Gemini got **' + result.response.output + '**' }
      : { functionCall: { name: 'calc', args: { expression: '6*7' }, id: 'g1' }, thoughtSignature: 'opaque' }
    const usageMetadata = { promptTokenCount: 100, cachedContentTokenCount: 20,
      candidatesTokenCount: 10, thoughtsTokenCount: 3, totalTokenCount: 113 }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify({ candidates: [{ content: { parts: [part] } }], usageMetadata }) + '\n\n')
    return
  }
  const { model, messages, tools, system } = body
  requests.push({ model, messages, tools, system, url: req.url, port: req.socket.localPort,
    key: req.headers['x-api-key'], authorization: req.headers.authorization })
  const text = messages.at(-1).content
  if (text === 'error') { res.writeHead(401); res.end(); return }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = event => res.write(`data: ${JSON.stringify(event)}\n\n`)
  const start = block => emit({ type: 'content_block_start', index: 0, content_block: block })
  const stop = () => emit({ type: 'content_block_stop', index: 0 })
  const word = text => emit({ type: 'content_block_delta', delta: { type: 'text_delta', text } })
  const local = req.socket.localPort === gemma.address().port
  const input = { input_tokens: 120, cache_read_input_tokens: 80, cache_creation_input_tokens: 0 }
  emit({ type: 'message_start', message: { usage: { ...input, output_tokens: 0 } } })
  const sample = "from pathlib import Path\npage = '''<!doctype html><meta name=viewport content=\"width=device-width,initial-scale=1\">\n<style>body{font:20px system-ui;padding:6vw;color:#172337;background:#fbfaf6}h1{font-size:clamp(40px,8vw,110px);margin:.3em 0}article{background:#ffe55c;padding:5vw;border-radius:22px}p{font-size:1.3em}</style>\n<small>MINIMAL AGENT / WEEK 04</small><h1>Project update</h1>\n<article><b>What shipped</b><p>Slide previews and version history</p></article>'''\nPath('/workspace/output/index.html').write_text(page)"
  const slides = messages[0].content === 'Create two PowerPoint slides about the agent loop.'
  const deck = `from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
deck = Presentation()
deck.slide_width = Inches(13.333)
for number, title, caption in [
    (1, "Choose a tool", "The model receives the prompt and tool descriptions."),
    (2, "Read the result", "The next model call sees the tool output.")
]:
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = RGBColor.from_string("FFE65D")
    for top, text, size in [(0.8, f"0{number}   /   THE AGENT LOOP", 19), (2.3, title, 64), (4.1, caption, 25)]:
        box = slide.shapes.add_textbox(Inches(.8), Inches(top), Inches(11.8), Inches(1.6))
        box.text = text
        font = box.text_frame.paragraphs[0].font
        font.size, font.bold = Pt(size), size != 25
        font.color.rgb = RGBColor.from_string("172337")
deck.save("/workspace/output/loop.pptx")`
  const program = slides ? [
    ['run_code', { skill: 'pptx' }],
    ['run_code', { code: deck }],
    ['render_file', { path: 'loop.pptx' }],
    ['review_visuals', { path: 'loop.pptx' }],
    ['export_file', { path: 'loop.pptx' }],
  ] : [
    ['run_code', { skill: 'html' }],
    ['run_code', { code: sample.replace('padding:5vw', 'width:1600px;padding:5vw') + '\n# first draft' }],
    ['render_file', { path: 'index.html' }],
    ['review_visuals', { path: 'index.html' }],
    ['run_code', { code: sample + '\n# revised layout' }],
    ['render_file', { path: 'index.html' }],
    ['review_visuals', { path: 'index.html' }],
    ['export_file', { path: 'index.html' }],
  ]
  const calls = {
    'Show my programming language history.': ['memory_read', { key: 'Programming language', history: true }],
    'Which programming language do I prefer?': ['memory_read', { key: 'Programming language' }],
    calculate: ['calc', { expression: '19 * 6' }],
    rule: ['instructions_write', { content: 'Use metric units.' }],
    'Remember my favorite color is Blue.': ['memory_write', { key: 'Color', value: 'Blue' }],
  }
  const generating = slides || messages[0].content === 'Create a responsive HTML project update.'
  const step = messages.filter(m => m.role === 'assistant').length
  if (generating && program[step]) {
    const [name, args] = program[step]
    start({ type: 'tool_use', name, id: 'file' + step, input: args })
  } else if (typeof text === 'string' && Object.hasOwn(calls, text)) {
    const [name, input] = calls[text]
    start({ type: 'tool_use', name, id: 'call1', input })
  } else {
    start({ type: 'text' })
    if (text === 'slow') {
      res.once('close', () => { streamClosed = true })
      word('Streaming now')
      return
    }
    if (slides) word('The two-slide deck is ready. Both slides have editable text.')
    else if (generating) word('The project update is ready. I checked the desktop and mobile layouts.')
    else if (Array.isArray(text)) word(`Tool returned **${text[0].content}**`)
    else if (text === 'web') word('A [source](https://example.com) <img src=x onerror="window.hacked=1"><script>alert(1)</script>')
    else if (text === 'example') {
      word('A **tool call** lets a model request a calculation. The Python function computes the result.\n\n')
      word('```python\nanswer = 19 * 6\nprint(answer)  # 114\n```\n\nThe agent passes `114` back to the model to finish the reply.')
    } else word(`Received ${text}`)
  }
  stop()
  const usage = { ...input, output_tokens: 24 }
  if (local) usage.reasoning_tokens = 6
  const timings = local ? { prompt_n: 120, prompt_ms: 125, prompt_per_second: 960,
    predicted_n: 24, predicted_ms: 1500, predicted_per_second: 16 } : undefined
  emit({ type: 'message_delta', usage, timings })
  res.end('data: [DONE]\n\n')
}
const server = createServer(simulateModel)
const gemma = createServer(simulateModel)

async function test() {
  gemma.listen(0, '127.0.0.1')
  await once(gemma, 'listening')
  process.env.GEMMA_PORT = String(gemma.address().port)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`
  // Only the test worker redirects Google's endpoint to the local server.
  const home = process.env.MINIMAL_AGENT_HOME || join(__dirname, '..', '..', 'minimal-agent')
  const venv = join(home, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  process.env.MINIMAL_AGENT_HOME = home
  process.env.MINIMAL_AGENT_COMMAND = process.env.MINIMAL_AGENT_PYTHON || (existsSync(venv) ? venv : 'python')
  const fixture = process.env.AGENT_REAL_DOCKER ? '' : 'import runpy; runpy.run_path(' + JSON.stringify(join(__dirname, 'fake_worker.py')) + '); '
  process.env.MINIMAL_AGENT_ARGS = JSON.stringify(['-B', '-X', 'utf8', '-c',
    `${fixture}import agent.config as cfg; cfg.GEMINI_BASE_URL = 'http://127.0.0.1:${server.address().port}/v1beta'; from agent.acp_server import main; main()`])
  const win = createWindow(project, false)
  const page = win.webContents
  const errors = []
  page.setBackgroundThrottling(false)
  page.on('console-message', details => { if (details.level === 'error') errors.push(details.message) })
  await once(page, 'did-finish-load')
  const js = code => page.executeJavaScript(code, true)
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const wait = async expression => {
    for (let i = 0; i < (process.env.AGENT_REAL_DOCKER ? 3000 : 180); i++) {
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
  const activeModel = () => js('document.querySelector("#model-name").textContent')
  assert.equal(await activeModel(), 'DeepSeek Flash')
  await click('#model')
  await wait('document.querySelector("#model-menu").matches(":popover-open")')
  assert.deepEqual(await js('Array.from(document.querySelectorAll("#model-options span"), item => item.firstChild.textContent)'), ['DeepSeek Flash', 'Gemma 4', 'Gemini 4 Carbon'])
  await screenshot('model-picker')
  assert.ok(await js(`(() => {
    const menu = document.querySelector('#model-menu').getBoundingClientRect()
    const button = document.querySelector('#model').getBoundingClientRect()
    return menu.top >= 0 && menu.bottom <= button.top && Math.abs(menu.right - button.right) < 2
  })()`))
  await click('#model-options button:nth-child(2)')
  assert.equal(await activeModel(), 'Gemma 4')
  const services = 'Bing RSS via curl or DeepSeek via TokenHub'
  assert.equal(await js('document.querySelector("#web-idea").title'), services)
  await click('#tools')
  assert.equal(await js('document.querySelectorAll(".field").length'), 14)
  const toolPanel = await js('document.querySelector("#body").textContent')
  assert.match(toolPanel, /web_search_bingBing RSS via curl/)
  assert.match(toolPanel, /web_search_deepseekDeepSeek via TokenHub/)
  await click('#close')
  assert.equal(requests.length, 0)
  await send('local first')
  const values = selector => js(`Array.from(document.querySelectorAll('.exchange:last-child ' + ${JSON.stringify(selector)} + ' strong'), item => item.textContent)`)
  assert.deepEqual(await values('.prefill'), ['125 ms', '960 tok/s', '120'])
  assert.deepEqual((await values('.generation')).slice(0, 3), ['1.50 s', '16 tok/s', '24'])
  assert.equal((await values('.generation')).at(-1), '1')
  assert.deepEqual(await values('.usage'), ['200', '24', '80', '6', '224'])
  await screenshot('metrics')
  const local = requests.at(-1)
  assert.equal(local.port, gemma.address().port)
  assert.equal(local.model, 'gemma-4-E4B-it-Q4_0.gguf')
  assert.equal(local.url, '/v1/messages')
  assert.equal(local.key, undefined)
  assert.equal(local.authorization, undefined)
  const searches = local.tools.filter(tool => tool.name.startsWith('web_search'))
  assert.deepEqual(searches.map(tool => tool.name), ['web_search_bing', 'web_search_deepseek'])
  for (const tool of searches) {
    assert.deepEqual(tool.input_schema.required, ['query'])
    assert.equal(tool.type, undefined)
  }
  assert.ok(local.system.includes('public search terms'))
  assert.equal(await js('document.querySelector(".byline small").textContent'), 'Gemma 4')
  await click('#model'); await click('#model-options button:first-child')
  await send('switch to cloud')
  const cloud = requests.at(-1)
  assert.match((await values('.prefill'))[0], /^≈/)
  assert.equal((await values('.usage'))[3], '—')
  assert.equal(await js('document.querySelector(".exchange:first-child .usage strong").textContent'), '200')
  assert.equal(cloud.port, server.address().port)
  assert.equal(cloud.model, 'deepseek/deepseek-flash')
  assert.equal(cloud.key, 'test-only')
  assert.deepEqual(cloud.tools, local.tools)
  assert.equal(cloud.tools.length, 14)
  assert.ok(cloud.tools.every(tool => tool.input_schema && !tool.type))
  assert.deepEqual(cloud.messages.map(item => item.content), ['local first', 'Received local first', 'switch to cloud'])
  await click('#model'); await click('#model-options button:nth-child(2)')
  await send('switch back')
  assert.equal(requests.at(-1).port, gemma.address().port)
  assert.equal(requests.at(-1).messages.length, 5)
  await click('#model'); await click('#model-options button:last-child')
  assert.equal(await activeModel(), 'Gemini 4 Carbon')
  await send('switch to Google')
  const google = requests.at(-1)
  assert.equal(google.url, '/v1beta/models/gemini-4-carbon:streamGenerateContent?alt=sse')
  assert.equal(google.key, 'google-only')
  assert.equal(google.otherKey, undefined)
  assert.equal(google.contents[0].parts[0].text, 'local first')
  assert.equal(google.contents.at(-2).parts[0].thoughtSignature, 'opaque')
  assert.equal(google.contents.at(-1).parts[0].functionResponse.id, 'g1')
  assert.deepEqual(google.tools[0].functionDeclarations.map(t => t.name), local.tools.map(t => t.name))
  assert.equal(await js('document.querySelector(".exchange:last-child .markdown strong").textContent'), '42')
  assert.deepEqual(await values('.usage'), ['200', '26', '40', '6', '226'])
  assert.equal((await values('.generation')).at(-1), '2')
  assert.equal((await values('.prefill'))[2], '160')
  await click('#model'); await click('#model-options button:nth-child(2)')
  await send('local again')
  assert.equal(requests.at(-1).port, gemma.address().port)
  assert.ok(!JSON.stringify(requests.at(-1)).includes('opaque'))
  await click('#new')
  assert.equal(await activeModel(), 'DeepSeek Flash')
  assert.equal(await js('document.querySelector("#web-idea").title'), services)
  await click('#recent .row')
  assert.equal(await activeModel(), 'Gemma 4')
  await click('#recent .icon'); await click('.choices .primary')
  await wait('!document.querySelector("#recent .chat-link")')
  requests.length = 0
  assert.equal(await js('typeof process'), 'undefined')
  assert.equal(await js('typeof require'), 'undefined')
  await click('#ideas button')
  assert.match(await js('document.querySelector("textarea").value'), /Python/)
  assert.equal(requests.length, 0)
  await click('#tools'); assert.equal(await js('document.querySelectorAll(".field").length'), 14); await click('#close')
  await send('calculate')
  assert.equal(requests[0].key, 'test-only')
  assert.equal(requests[0].url, '/v1/messages')
  assert.deepEqual(requests[0].tools, local.tools)
  assert.equal(await js('document.querySelector(".trace .tool-output pre").textContent'), '114')
  assert.equal(await js('JSON.parse(document.querySelector(".trace .tool-input pre").textContent).expression'), '19 * 6')
  assert.equal(await js('document.querySelector(".markdown strong").textContent'), '114')
  assert.deepEqual(await values('.usage'), ['400', '48', '160', '—', '448'])
  assert.equal((await values('.prefill'))[2], '240')
  assert.equal((await values('.generation'))[2], '48')
  assert.match((await values('.generation'))[3], / (ms|s)$/)
  assert.equal((await values('.generation'))[4], '2')
  await send('example')
  assert.equal((await values('.generation'))[4], '1')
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
  const traceDone = 'document.querySelector(".exchange:last-child .memory-trace[data-state=done]") !== null'
  await send('Remember my favorite color is Blue.')
  await wait(traceDone)
  await click('#memory'); await wait('document.querySelector("dialog").open')
  assert.match(await js('document.querySelector(".memory-list").textContent'), /Blue/)
  await click('#close'); await send('web')
  assert.ok(!requests.at(-1).system.includes('Blue'))
  assert.equal(await js('document.querySelectorAll(".markdown img, .markdown script").length'), 0)
  assert.equal(await js('Boolean(window.hacked)'), false)
  assert.equal(await js('document.querySelector(".markdown a").href'), 'https://example.com/')
  await send('error'); assert.match(await js('document.querySelector(".issue").textContent'), /401/)
  await send('slow', false); await wait(`document.querySelector('.streaming')?.textContent === 'Streaming now'`)
  assert.ok(await js('document.querySelector("#model").disabled'))
  // Exercise both tool labels without network access while a turn is active.
  for (const [name, label] of [['web_search_bing', 'Bing RSS via curl'], ['web_search_deepseek', 'DeepSeek via TokenHub']]) {
    page.send('agent-event', { type: 'tool', id: name, name })
    page.send('agent-event', { type: 'result', id: name, text: 'A result from ' + label })
  }
  await wait('document.querySelectorAll(".trace details.web").length === 2')
  assert.deepEqual(await js('Array.from(document.querySelectorAll("details.web summary span:first-child"), el => el.textContent)'),
    ['Web search · Bing RSS via curl', 'Web search · DeepSeek via TokenHub'])
  await click('#send'); await wait(idle); await send('resume')
  assert.ok(streamClosed, 'Stop should close the streaming request')
  assert.equal(requests.at(-1).messages[0].content, 'calculate')
  assert.equal(requests.at(-1).messages[2].content[0].content, '114')
  assert.ok(!requests.at(-1).messages.some(m => m.content === 'error'))
  assert.ok(!requests.at(-1).messages.some(m => m.content === 'slow'))
  await click('#recent .chat-link:last-child .row')
  await send('What is my favorite color?')
  assert.equal(requests.at(-1).messages[0].content, '你好，世界')
  assert.equal(requests.at(-1).messages.length, 3)
  assert.match(requests.at(-1).system, /Use metric units/)
  assert.match(requests.at(-1).system, /- Color/)
  assert.doesNotMatch(requests.at(-1).system, /Blue/)
  await click('#recent .icon'); await click('.choices .primary'); await wait('document.querySelectorAll("#recent .chat-link").length === 1')
  await click('#new'); win.setSize(760, 560); await screenshot('narrow')
  assert.ok(await js('document.body.scrollWidth <= innerWidth'))
  assert.ok(await js('document.querySelector("#ideas").getBoundingClientRect().bottom <= document.querySelector("footer").getBoundingClientRect().top'))
  await click('#model'); await click('#model-options button:nth-child(2)')
  await send('Narrow view')
  await screenshot('metrics-narrow')
  assert.ok(await js('Array.from(document.querySelectorAll(".metrics")).every(el => el.scrollWidth <= el.clientWidth)'))
  await wait(traceDone)
  assert.ok(!reviews.some(r => ['slow', 'error'].includes(r.message)))
  assert.equal(reviews.filter(r => r.message === 'calculate').length, 1)
  assert.equal(reviews.find(r => r.message === 'switch to Google').headers['x-goog-api-key'], 'google-only')
  assert.ok(reviews.every(r => !r.tools?.length))
  await click('#new')
  win.setSize(1180, 970)
  const selectReviewer = async value => {
    await click('#memory')
    await wait('document.querySelector("dialog").open && !!document.querySelector("#memory-model")')
    await js(`{const el=document.querySelector('#memory-model'); el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event('change'))}`)
    await click('#close')
  }
  await selectReviewer('gemma-4-E4B-it-Q4_0.gguf')
  await send(goal)
  await wait('!!document.querySelector(".memory-call[data-method=\\"MemoryExtractor.extract\\"][data-state=running]")')
  assert.equal(requests.at(-1).port, server.address().port)
  assert.equal(await js('document.querySelector(".memory-status").textContent'), 'Reviewing')
  await click('#new')
  releaseReview()
  await send('Unrelated question')
  await wait(traceDone)
  const review = reviews.find(r => r.message === goal)
  assert.equal(review.port, gemma.address().port)
  assert.equal(review.headers['x-api-key'], undefined)
  assert.equal(review.headers['x-goog-api-key'], undefined)
  assert.deepEqual(review.existing_keys, ['Color'])
  assert.equal(await js('document.querySelector(".memory-status").textContent'), 'No changes')
  await click('#recent .chat-link:nth-child(2) .row')
  await wait(traceDone)
  assert.equal(await js('document.querySelector(".memory-status").textContent'), '2 saved · 1 rejected')
  await click('.memory-heading')
  const methods = await js('Array.from(document.querySelectorAll(".memory-call"), row => row.dataset.method)')
  for (const name of ['MemoryStore.get_index', 'MemoryManager.review', 'MemoryExtractor.extract', 'MemoryManager.validate', 'MemoryStore.write']) {
    assert.ok(methods.includes(name), name)
    const blocks = await js(`Array.from(document.querySelector('.memory-call[data-method="${name}"]').querySelectorAll('pre'), p => JSON.parse(p.textContent))`)
    assert.equal(blocks.length, 2)
    if (name === 'MemoryExtractor.extract') {
      assert.equal(blocks[0].user.message, goal)
      assert.equal(blocks[1].candidates[0].value, 'Chinese')
    }
    if (name === 'MemoryStore.write') assert.equal(blocks[1].action, 'ADD')
  }
  assert.match(await js('document.querySelector(".memory-rows").textContent'), /Evidence is absent/)
  assert.equal(await js('document.querySelector(".memory-source").textContent'), 'Python rule')
  await screenshot('memory-overview')
  await click('.memory-call[data-method="MemoryStore.write"] summary')
  await js('document.querySelector(".memory-heading").scrollIntoView({block:"start"})')
  await screenshot('memory-trace')
  await click('#memory'); await wait('document.querySelector("dialog").open')
  await screenshot('memory-model')
  const notes = await js('document.querySelector(".memory-list").textContent')
  assert.match(notes, /Python/)
  assert.doesNotMatch(notes, /Chinese/)
  await click('#close')
  await send('I now prefer TypeScript.')
  await wait(traceDone)
  assert.equal(await js('document.querySelector(".exchange:last-child .memory-call[data-result=SUPERSEDE]").dataset.method'), 'MemoryManager.validate')
  assert.ok(await js('!!document.querySelector(".exchange:last-child .memory-call[data-method=\\"MemoryStore.expire\\"]")'))
  await click('#memory'); await wait('document.querySelector("dialog").open')
  const activeNotes = await js('document.querySelector(".memory-list").textContent')
  assert.match(activeNotes, /TypeScript/)
  assert.doesNotMatch(activeNotes, /Python/)
  await screenshot('active-memories')
  await click('#memory-history')
  assert.match(await js('document.querySelector(".memory-list").textContent'), /SupersededPython/)
  await click('.memory-list details summary')
  await screenshot('memory-history')
  assert.equal(await js('document.querySelectorAll(".memory-entry time[datetime]").length'), 2)
  assert.match(await js('document.querySelector(".memory-entry blockquote").textContent'), /Python/)
  assert.ok(await js('document.querySelector(".memory-entry").scrollWidth <= document.querySelector(".memory-entry").clientWidth'))
  await click('#memory-active')
  await click('#close')
  await send('I no longer prefer TypeScript.')
  await wait(traceDone)
  await send('Which programming language do I prefer?')
  await wait(traceDone)
  assert.match(requests.at(-1).system, /- Programming language/)
  assert.match(requests.at(-1).messages.at(-1).content[0].content, /No matching memory/)
  await send('Show my programming language history.')
  await wait(traceDone)
  assert.doesNotMatch(requests.at(-1).system, /TypeScript/)
  assert.match(requests.at(-1).messages.at(-1).content[0].content, /Programming language: TypeScript/)
  assert.ok(await js('!!document.querySelector(".exchange:last-child .memory-call[data-method=\\"MemoryStore.read\\"]")'))
  await send('Forget my programming language.')
  await wait(traceDone)
  assert.equal(await js('document.querySelector(".exchange:last-child .memory-status").textContent'), '1 deleted')
  await click('#memory'); await wait('document.querySelector("dialog").open')
  await click('#memory-history')
  assert.equal(await js('document.querySelectorAll(".memory-entry").length'), 0)
  await click('#close')
  await send('I prefer Rust from 2090-01-01 until 2090-02-01.')
  await wait(traceDone)
  await click('#memory'); await wait('document.querySelector("dialog").open')
  assert.doesNotMatch(await js('document.querySelector(".memory-list").textContent'), /Rust/)
  await click('#memory-history')
  assert.match(await js('document.querySelector(".memory-list").textContent'), /ScheduledRust/)
  await click('#close')
  await selectReviewer('manual')
  await send('Proposals only')
  await wait(traceDone)
  assert.ok(!reviews.some(r => r.message === 'Proposals only'))
  const total = requests.length
  await send('/dream')
  await wait(traceDone)
  assert.ok(await js('!!document.querySelector(".exchange:last-child .memory-call[data-method=\\"MemoryManager.consolidate\\"]")'))
  assert.equal(requests.length, total)
  assert.ok(!reviews.some(r => r.message === '/dream'))
  await selectReviewer('same')
  await send("Don't remember this. I prefer Go.")
  await wait('!!document.querySelector(".exchange:last-child .memory-trace[data-state=skipped]")')
  assert.ok(!reviews.some(r => r.message.includes('I prefer Go')))
  await send('Fail this review')
  await wait('!!document.querySelector(".exchange:last-child .memory-trace[data-state=failed]")')
  assert.match(await js('document.querySelector(".exchange:last-child .memory-rows").textContent'), /HTTP 403/)
  assert.doesNotMatch(await js('document.querySelector(".exchange:last-child .memory-rows").textContent'), /raw server/)
  assert.match(await js('document.querySelector(".exchange:last-child .markdown").textContent'), /Received/)
  await selectReviewer('gemini-4-carbon')
  await click('#model'); await click('#model-options button:nth-child(2)')
  await send('Local review')
  await wait(traceDone)
  assert.equal(reviews.at(-1).port, gemma.address().port)
  await click('#new')
  await click('#settings')
  assert.equal(await js('document.querySelector("#vision-model").value'), 'off')
  assert.equal(await js('document.querySelector("#vision-model").options.length'), 3)
  await click('#close')
  await send('Create a responsive HTML project update.')
  await wait('!!document.querySelector(".file-card")')
  assert.equal(await js('document.querySelectorAll(".tool-call").length'), 8)
  const reports = await js('Array.from(document.querySelectorAll(".tool-call[data-name=review_visuals] .tool-output pre"), p => JSON.parse(p.textContent))')
  assert.match(reports[0].issues.join(' '), /overflow/)
  assert.deepEqual(reports[1].issues, [])
  assert.equal(await js('document.querySelectorAll(".tool-input").length'), 8)
  assert.equal(await js('document.querySelectorAll(".tool-output").length'), 8)
  assert.match(await js('document.querySelector(".tool-diff pre").textContent'), /revised layout/)
  assert.match(await js('document.querySelector(".tool-usage").textContent'), /200 input · 24 output tokens/)
  await click('.file-card button')
  await wait('document.querySelector("#artifacts img")?.naturalWidth > 0')
  assert.equal(await js('document.querySelector("#artifacts select").options.length'), 2)
  await screenshot('file-preview')
  await click('#artifacts [aria-label="Source"]')
  await wait('!!document.querySelector(".file-content pre")')
  assert.match(await js('document.querySelector(".file-content pre").textContent'), /<h1>/)
  assert.equal(await js('document.querySelectorAll(".file-content h1").length'), 0)
  await click('#artifacts [aria-label="Preview"]')
  const saved = join(root, 'saved.html')
  const original = { save: dialog.showSaveDialog, open: dialog.showMessageBox, show: shell.showItemInFolder }
  let reveal, confirm
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved })
  dialog.showMessageBox = async (_win, options) => { confirm = options.message; return { response: 0 } }
  shell.showItemInFolder = file => { reveal = file }
  await click('.file-card [aria-label="Save as…"]')
  await wait('document.querySelector(".file-card").textContent.includes("Saved")')
  assert.match(readFileSync(saved, 'utf8'), /<h1>/)
  await click('.file-card [aria-label="Show in folder"]')
  await click('.file-card [aria-label="Open"]')
  for (let i = 0; i < 60 && !(reveal && confirm); i++) await sleep(50)
  assert.ok(reveal.startsWith(join(root, 'files')))
  assert.match(confirm, /index\.html/)
  dialog.showSaveDialog = original.save
  dialog.showMessageBox = original.open
  shell.showItemInFolder = original.show
  await click('#artifacts [aria-label="Next page"]')
  await wait('document.querySelector("#artifacts img")?.alt === "mobile"')
  await screenshot('file-mobile')
  await click('#artifacts [aria-label="Python"]')
  assert.match(await js('document.querySelector(".file-content pre").textContent'), /revised layout/)
  await click('.tool-call:nth-child(5) summary')
  await screenshot('file-code')
  await click('#artifacts [aria-label="Review"]')
  assert.match(await js('document.querySelector(".file-content pre").textContent'), /visually_reviewed/)
  await click('#artifacts [aria-label="Close files"]')
  await click('#new'); await click('#files')
  assert.equal(await js('document.querySelectorAll("#artifacts select").length'), 0)
  if (process.env.AGENT_REAL_DOCKER) {
    await click('#artifacts [aria-label="Close files"]')
    await click('#settings')
    await js('{const select=document.querySelector("#vision-model"); select.selectedIndex=1; select.dispatchEvent(new Event("change"))}')
    await click('#close')
    await send('Create two PowerPoint slides about the agent loop.')
    assert.match(await js('document.querySelector(".file-card")?.textContent'), /loop.pptx.*Visually reviewed/)
    await click('.file-card button')
    await wait('document.querySelector("#artifacts img")?.naturalWidth > 0')
    await click('#artifacts [aria-label="Next page"]')
    await wait('document.querySelector("#artifacts img")?.alt === "slide-2"')
    await screenshot('file-slides')
    await click('#artifacts [aria-label="Review"]')
    assert.match(await js('document.querySelector(".file-content pre").textContent'), /780/)
  }
  assert.deepEqual(errors, [])
  console.log('PASS: Electron + ACP + Python, per-chat model switching, performance metrics, tools, Markdown, Unicode, history, approval, memory, errors, stop and resume')
  win.destroy()
}

const timeout = setTimeout(() => { console.error('Electron test timed out'); app.exit(1) }, process.env.AGENT_REAL_DOCKER ? 210000 : 90000)
app.whenReady().then(test).then(() => {
  clearTimeout(timeout)
  server.close()
  gemma.close()
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
