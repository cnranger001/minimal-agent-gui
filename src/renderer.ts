import { Files, ToolTrace } from './files'
import { marked } from 'marked'
import { MemoryTrace } from './memoryTrace'
import DOMPurify from 'dompurify'
import {
  ArrowUp, Blocks, Brain, Check, ChevronDown, CodeXml, Copy, FileText, Folder,
  Globe, Keyboard, Layers, Lightbulb, ListChecks, MessageSquare, PanelLeft,
  Plus, Search, Settings, Square, Trash2, X, createElement, type IconNode,
} from 'lucide'
import type { AgentEvent, MemoryVersion, Note, NoteResult, ReplyMetrics } from './protocol'

const icons: Record<string, IconNode> = {
  plus: Plus, search: Search, brain: Brain, 'file-text': FileText, folder: Folder,
  settings: Settings, 'panel-left': PanelLeft, keyboard: Keyboard, blocks: Blocks,
  layers: Layers, 'chevron-down': ChevronDown, 'arrow-up': ArrowUp, 'code-xml': CodeXml,
  globe: Globe, 'list-checks': ListChecks, lightbulb: Lightbulb, x: X,
}
function icon(node: IconNode) { return createElement(node, { 'aria-hidden': 'true' }) }
document.querySelectorAll<HTMLElement>('[data-icon]').forEach(item => {
  item.replaceWith(icon(icons[item.dataset.icon!]))
})
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => get<HTMLButtonElement>(id)
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = className
  return node
}
function action(label: string, click: () => void, className = '') {
  const item = el('button', label, className)
  item.onclick = click
  return item
}

if (navigator.userAgent.includes('Windows')) document.body.classList.add('windows')
const api = window.agent
const input = get<HTMLTextAreaElement>('prompt')
const send = button('send')
const log = get('transcript')
const panel = get<HTMLDialogElement>('panel')
const body = get('body')
const searches: Record<string, string> = {
  web_search_bing: 'Bing RSS via curl',
  web_search_deepseek: 'DeepSeek via TokenHub',
  web_search: 'Web search',
}
const tools: Record<string, string> = {
  ...searches,
  run_code: 'Read a creation guide or run Python in Docker', render_file: 'Render slide or webpage previews',
  review_visuals: 'Check layout and optionally send previews for visual review', export_file: 'Save a reviewed file locally',
  get_time: 'Read local time', calc: 'Calculate an expression', todo_write: 'Update the plan',
  instructions_write: 'Propose a change to AGENTS.md', memory_read: 'Read saved notes',
  memory_write: 'Propose a fact for review', subagent: 'Start a child agent', subagent_wait: 'Wait for a child agent',
}

type Chat = { id: string; title: string; content: HTMLElement; draft: string; model?: string
  files: Files; reviewer: string; traces: Map<string, MemoryTrace> }
function emptyChat(): Chat {
  const id = crypto.randomUUID()
  return { id, files: new Files(id), title: 'New chat', content: el('div'), draft: '', reviewer: 'same', traces: new Map() }
}
const chats: Chat[] = []
let current = emptyChat()
let ready: Extract<AgentEvent, { type: 'ready' }> | undefined
let pending: ReturnType<typeof exchange> | undefined
let reviewing = false

function openPanel(title: string, ...nodes: HTMLElement[]) {
  get('panel-title').textContent = title
  body.replaceChildren(...nodes)
  if (!panel.open) panel.showModal()
}
function field(title: string, value: string) {
  const row = el('div', '', 'field')
  row.append(el('strong', title), el('span', value))
  return row
}
function confirm(title: string, description: string, content: string, accept: string, decide: (ok: boolean) => void) {
  const choices = el('div', '', 'choices')
  const cancel = action('Cancel', () => panel.close())
  const yes = action(accept, () => panel.close('yes'), 'primary')
  choices.append(cancel, yes)
  panel.returnValue = ''
  panel.onclose = () => {
    panel.onclose = null
    decide(panel.returnValue === 'yes')
  }
  openPanel(title, el('p', description), el('pre', content || '(empty file)'), choices)
  cancel.focus()
}
button('close').onclick = () => panel.close()
panel.addEventListener('click', event => { if (event.target === panel) panel.close() })
function memorySettings() {
  const chat = current
  const group = el('div', '', 'review-settings')
  const label = el('label', 'Memory extractor for this chat')
  label.htmlFor = 'memory-model'
  const select = el('select')
  select.id = label.htmlFor
  const description = el('p')
  for (const option of ready?.reviewers ?? []) {
    const title = option.name + (option.description ? ' · ' + option.description : '')
    select.append(new Option(title, option.value))
  }
  select.value = chat.reviewer
  const update = () => {
    chat.reviewer = select.value
    description.textContent = select.value === 'manual'
      ? 'Only review memory_write proposals. No extra model request.'
      : 'After each reply, the extractor receives this message and topic names. Cloud requests may cost extra.'
    if (select.value !== 'manual' && select.value !== 'same' && !select.selectedOptions[0]?.text.includes('Local')) {
      description.textContent = 'This sends each new message and topic names to the selected cloud model, even in a local chat. Charges may apply.'
    }
  }
  select.onchange = update
  update()
  group.append(label, select, description)
  return group
}
function memoryCard(item: MemoryVersion) {
  const card = el('article', '', 'memory-entry')
  const header = el('div', '', 'memory-entry-title')
  const badge = el('span', item.state, 'memory-badge')
  badge.dataset.state = item.state
  header.append(el('strong', item.key), el('small', 'v' + item.version), badge)
  const dates = el('div', '', 'memory-dates')
  for (const [label, value] of [['Valid from', item.valid_from], ['Valid until', item.valid_until]] as const) {
    const when = el('time', value ? new Date(value).toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }) : 'Open-ended')
    if (value) when.title = when.dateTime = value
    const column = el('div')
    column.append(el('small', label), when)
    dates.append(column)
  }
  card.append(header, el('div', item.value, 'memory-value'), dates)
  if (item.reason && item.state === 'Active' && item.valid_until) {
    const reason = item.reason === 'Superseded' ? 'A new version takes effect at the end of this period.' : 'This memory has a scheduled end date.'
    card.append(el('small', reason, 'memory-end-hint'))
  }
  if (item.source) {
    const detail = el('details')
    detail.append(el('summary', 'Source'), el('blockquote', item.source))
    card.append(detail)
  }
  return card
}

function memoryTabs(versions: MemoryVersion[]) {
  const section = el('section', '', 'memory-browser')
  const tabs = el('div', '', 'memory-tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.ariaLabel = 'Saved memory versions'
  const list = el('div', '', 'memory-list')
  list.id = 'memory-list'
  list.setAttribute('role', 'tabpanel')
  const active = versions.filter(v => v.state === 'Active')
    .sort((a, b) => Date.parse(b.valid_from) - Date.parse(a.valid_from))
  const past = versions.filter(v => v.state !== 'Active')
    .sort((a, b) => Date.parse(b.valid_until ?? b.valid_from) - Date.parse(a.valid_until ?? a.valid_from))
  const buttons = ['Active memories', 'Memory history'].map((label, i) => {
    const tab = action(label, () => select(i))
    tab.append(el('span', String(i ? past.length : active.length)))
    tab.id = i ? 'memory-history' : 'memory-active'
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', list.id)
    tab.onkeydown = e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        select(1 - i)
        buttons[1 - i].focus()
      }
    }
    tabs.append(tab)
    return tab
  })
  function select(index: number) {
    buttons.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(index === i))
      tab.tabIndex = index === i ? 0 : -1
    })
    list.setAttribute('aria-labelledby', buttons[index].id)
    const items = index ? past : active
    list.replaceChildren(...items.map(memoryCard))
    if (!items.length) list.append(el('p', index ? 'No previous or scheduled versions.' : 'No active memories yet.', 'memory-empty'))
  }
  select(0)
  section.append(tabs, list)
  return section
}

async function refreshMemory() {
  const previous = body.querySelector('.memory-browser')
  const result = await api.read('MEMORY.md').catch(() => undefined)
  if (!previous?.isConnected || !result?.versions || !panel.open) return
  const history = previous.querySelector('#memory-history')?.ariaSelected === 'true'
  previous.replaceWith(memoryTabs(result.versions))
  if (history) button('memory-history').click()
}

async function showNote(note: Note) {
  const { text, versions }: NoteResult = await api.read(note).catch(() => ({ text: 'Could not load this file from the agent.' }))
  if (reviewing) return
  if (note === 'AGENTS.md') {
    openPanel(note, el('p', 'These rules apply to the project. Ask for a change in chat to review it before saving.'),
      el('pre', text.trim() || 'No project instructions yet.'))
    return
  }
  const settings = ready?.reviewers.length ? [memorySettings()] : []
  const description = 'Saved across chats in this workspace. Dates use local time. Expand Source to see the original words.'
  openPanel('Memory', el('p', description), ...settings,
    versions ? memoryTabs(versions) : el('pre', text.trim() || 'No saved notes yet.'))
}
button('instructions').onclick = () => showNote('AGENTS.md')
button('memory').onclick = () => showNote('MEMORY.md')
const modelMenu = get('model-menu')
const options = get('model-options')
function selectedModel() {
  return ready?.models.find(item => item.value === (current.model ?? ready?.model))
}
function searchServices() {
  return (ready?.tools ?? []).filter(name => Object.hasOwn(searches, name)).map(name => searches[name]).join(' or ')
}
function renderModel() {
  const choice = selectedModel()
  get('model-name').textContent = choice?.name ?? ready?.model ?? 'Connecting…'
  button('model').disabled = !!pending || !ready?.models.length
  options.replaceChildren()
  for (const item of ready?.models ?? []) {
    const row = action('', () => {
      const reviewer = ready?.reviewers.find(o => o.value === current.reviewer)
      if (item.description?.includes('Local') && reviewer?.description?.includes('Cloud')) {
        current.reviewer = 'same'
      }
      current.model = item.value
      modelMenu.hidePopover()
      renderModel()
      input.focus()
    })
    row.setAttribute('role', 'menuitemradio')
    row.setAttribute('aria-checked', String(item === choice))
    const label = el('span', item.name)
    if (item.description) label.append(el('small', item.description))
    row.append(label)
    if (item === choice) row.append(icon(Check))
    options.append(row)
  }
}
modelMenu.ontoggle = () => {
  if (modelMenu.matches(':popover-open')) options.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
}
options.onkeydown = event => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const rows = Array.from(options.querySelectorAll('button'))
  const index = rows.indexOf(document.activeElement as HTMLButtonElement)
  rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus()
}
button('tools').onclick = () => openPanel('Agent tools', el('p', 'The model chooses when to use each tool. Select a tool in the conversation to inspect its result.'),
  ...(ready?.tools ?? []).map(name => field(name, tools[name] ?? 'Registered tool')))
button('files').onclick = () => current.files.open()
button('settings').onclick = () => {
  const mode = action('', () => {
    const value = localStorage.getItem('send') === 'ctrl' ? 'enter' : 'ctrl'
    localStorage.setItem('send', value)
    mode.textContent = value === 'ctrl' ? 'Ctrl + Enter' : 'Enter'
    controls()
  })
  mode.textContent = ctrlEnter() ? 'Ctrl + Enter' : 'Enter'
  const shortcut = field('Send messages with', '')
  shortcut.lastElementChild!.replaceWith(mode)
  openPanel('Workspace settings', el('p', 'This window connects to the agent via ACP v1 over standard input and output.'),
    field('Project', ready?.project || 'minimal-agent'), field('Model', selectedModel()?.name ?? ready?.model ?? 'Waiting for agent'),
    field('Web search', searchServices() || 'Unavailable'), field('Chat history', 'Until you close this window'), shortcut,
    ...(ready?.vision?.length ? [current.files.settings(ready.vision)] : []))
}
function ctrlEnter() { return localStorage.getItem('send') === 'ctrl' }
button('shortcuts').onclick = () => openPanel('Keyboard shortcuts',
  field('Send message', ctrlEnter() ? 'Ctrl + Enter' : 'Enter'), field('Insert a new line', 'Shift + Enter'),
  field('New chat', 'Ctrl + N'), field('Search chats', 'Ctrl + K'), field('Toggle sidebar', 'Ctrl + B'),
  field('Stop the reply or close a dialog', 'Esc'))
button('toggle').onclick = () => document.body.classList.toggle('collapsed')

function show(chat: Chat) {
  current.draft = input.value
  current.files.close()
  current = chat
  modelMenu.hidePopover()
  get('title').textContent = chat.title
  get('chat').classList.toggle('empty', !chat.content.childElementCount)
  log.replaceChildren(chat.content)
  log.scrollTop = log.scrollHeight
  input.value = chat.draft
  controls()
  input.focus()
}
function list(target: HTMLElement, filter = '') {
  target.replaceChildren()
  for (const chat of chats) {
    if (filter && !Array.from(chat.content.querySelectorAll('.question, .markdown'))
      .some(node => node.textContent?.toLowerCase().includes(filter.toLowerCase()))) continue
    const row = el('div', '', 'chat-link' + (chat === current ? ' active' : ''))
    const select = action('', () => { panel.close(); show(chat) }, 'row')
    select.append(icon(MessageSquare), el('span', chat.title, 'ellipsis'))
    select.disabled = !!pending
    select.title = chat.title
    const remove = action('', () => {
      confirm('Delete chat?', 'This removes the conversation from this window. Saved notes and project instructions stay in place.', chat.title, 'Delete', ok => {
        if (!ok) return
        api.forget(chat.id)
        chats.splice(chats.indexOf(chat), 1)
        if (current === chat) show(emptyChat())
        else controls()
      })
    }, 'icon')
    remove.append(icon(Trash2))
    remove.ariaLabel = 'Delete chat'
    remove.disabled = !!pending
    row.append(select)
    if (target === get('recent')) row.append(remove)
    target.append(row)
  }
  if (!target.childElementCount) target.append(el('p', filter ? 'No matches.' : 'No chats yet', 'empty-note'))
}
button('new').onclick = () => show(emptyChat())
button('search').onclick = () => {
  const query = el('input')
  query.placeholder = 'Search this session…'
  query.ariaLabel = 'Search this session'
  const results = el('div')
  query.oninput = () => list(results, query.value)
  query.onkeydown = e => { if (e.key === 'Enter') results.querySelector('button')?.click() }
  openPanel('Search chats', query, results)
  list(results)
  query.focus()
}
document.querySelectorAll<HTMLButtonElement>('#ideas button').forEach(item => {
  item.onclick = () => { input.value = item.dataset.prompt!; input.focus(); input.select(); controls() }
})

// Model output is untrusted. Render a small Markdown subset without remote resources or HTML controls.
marked.use({ renderer: { html: () => '', image: () => '' } })
function markdown(target: HTMLElement, source: string) {
  target.innerHTML = DOMPurify.sanitize(marked.parse(source, { async: false }), {
    ALLOWED_TAGS: ['p','br','ul','ol','li','em','i','strong','b','del','h1','h2','h3','h4','h5','h6',
      'pre','code','table','thead','tbody','th','tr','td','hr','blockquote','a'],
    ALLOWED_ATTR: ['href', 'start'], ALLOW_DATA_ATTR: false,
  })
}
log.addEventListener('click', event => {
  const link = (event.target as Element).closest('a')
  if (link) { event.preventDefault(); api.openLink(link.href) }
})
const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
function count(value: number | null, suffix = '') {
  return Number.isFinite(value) ? numberFormat.format(value!) + suffix : '—'
}
function duration(ms: number | null) {
  if (ms == null || !Number.isFinite(ms)) return '—'
  if (ms >= 1000) return (ms / 1000).toFixed(2) + ' s'
  return ms > 0 && ms < 0.1 ? '<0.1 ms' : count(ms, ' ms')
}
function metric(label: string, value: string, help: string, estimate = false) {
  const item = el('span', '', 'metric')
  const missing = value === '—'
  item.title = missing ? 'Unavailable for this reply. ' + help : help
  const shown = estimate && !missing ? '≈' + value : value
  item.append(el('span', label), el('strong', shown))
  return item
}
function showMetrics(prefill: HTMLElement, row: HTMLElement, m: ReplyMetrics, elapsed: number) {
  const prefillHelp = m.estimatedPrefill
    ? 'Estimate using time to the first streamed output, including network and queue time.'
    : 'Prompt processing reported by the model server.'
  const decodeHelp = m.estimatedDecode
    ? 'Estimate using the time between the first and last streamed output chunks.'
    : 'Generation reported by the model server.'
  prefill.append(
    metric('Prefill', duration(m.prefillMs), prefillHelp, m.estimatedPrefill),
    metric('Speed', count(m.prefillRate, ' tok/s'), prefillHelp, m.estimatedPrefill),
    metric('Tokens', count(m.prefillTokens), 'New input processed across all loops, excluding cache reads.'),
  )
  const stats = el('div', '', 'reply-stats')
  const generation = el('div', '', 'metrics generation')
  generation.append(
    metric('Decode', duration(m.decodeMs), decodeHelp, m.estimatedDecode),
    metric('Speed', count(m.decodeRate, ' tok/s'), decodeHelp, m.estimatedDecode),
    metric('Tokens', count(m.decodeTokens), 'All tokens generated by the model across the main loops.'),
    metric('Response', duration(elapsed), 'Time from Send until completion, including tools and approvals.'),
    metric('Loops', count(m.loops), 'Main agent model calls, including follow-ups after tool calls.'),
  )
  const usage = el('div', '', 'metrics usage')
  usage.append(
    metric('Input', count(m.inputTokens), 'Input tokens including cached context, history and tools.'),
    metric('Output', count(m.outputTokens), 'Output tokens including reasoning and tool calls.'),
    metric('Cached', count(m.cachedTokens), 'Input tokens read from the prompt cache.'),
    metric('Reasoning', count(m.reasoningTokens), m.estimatedReasoning
      ? 'Estimate from the local tokenizer applied to streamed reasoning.' : 'Reasoning tokens within output.', m.estimatedReasoning),
    metric('Total', count(m.totalTokens), 'Input plus output across the main loops. Excludes separate tool, memory and child requests.'),
  )
  stats.append(generation, usage)
  row.append(stats)
}
function exchange(question: string) {
  const row = el('article', '', 'exchange')
  const by = el('div', '', 'byline')
  const avatar = el('img')
  avatar.src = 'icon.png'
  avatar.alt = ''
  by.append(avatar, 'Minimal Agent')
  const choice = selectedModel()
  if (choice) by.append(el('small', choice.name))
  const trace = el('div', '', 'trace')
  const answer = el('div', '', 'markdown')
  const status = el('div', 'Thinking…', 'wait')
  const prefill = el('div', '', 'metrics prefill')
  const exchange = crypto.randomUUID()
  const memory = new MemoryTrace()
  current.traces.set(exchange, memory)
  row.append(el('div', question, 'question'), prefill, by, memory.root, trace, answer, status)
  current.content.append(row)
  return { row, trace, answer, status, prefill, memory, exchange, started: performance.now(), tools: new Map<string, ToolTrace>() }
}
function controls() {
  const busy = !!pending
  renderModel()
  for (const id of ['new', 'search']) button(id).disabled = busy
  for (const id of ['tools', 'memory', 'instructions']) button(id).disabled = !ready
  send.disabled = !busy && (!ready || !input.value.trim())
  send.classList.toggle('stop', busy)
  send.title = send.ariaLabel = busy ? 'Stop reply' : 'Send message'
  send.replaceChildren(icon(busy ? Square : ArrowUp))
  get('hint').textContent = busy ? 'Esc to stop' : `${ctrlEnter() ? 'Ctrl + Enter' : 'Enter'} to send   ·   Shift + Enter for a new line`
  if (ready) get('status').textContent = busy ? 'Working…' : 'Agent ready'
  get('hint').hidden = !button('retry').hidden
  list(get('recent'))
}
function ask() {
  const text = input.value.trim()
  if (!text || !ready || pending) return
  chats.splice(0, chats.length, current, ...chats.filter(chat => chat !== current))
  if (!current.content.childElementCount) current.title = text.replace(/\s+/g, ' ').slice(0, 70)
  get('title').textContent = current.title
  get('chat').classList.remove('empty')
  pending = exchange(text)
  input.value = ''
  input.focus()
  log.scrollTop = log.scrollHeight
  controls()
  api.ask({ id: current.id, text, model: current.model ?? selectedModel()?.value,
    reviewer: current.reviewer, vision: current.files.vision, exchange: pending.exchange })
}
function finish(answer: string, issue = '', metrics?: ReplyMetrics) {
  if (!pending) return
  const { row, status, prefill, started } = pending
  const elapsed = performance.now() - started
  if (reviewing) panel.close()
  pending.tools.forEach(tool => tool.stop())
  status.remove()
  if (issue) {
    pending.memory.interrupt()
    row.append(el('div', issue, 'issue'))
  }
  else markdown(pending.answer, answer)
  if (metrics) showMetrics(prefill, row, metrics, elapsed)
  if (!issue) {
    const copy = action('', async () => {
      await navigator.clipboard.writeText(answer)
      copy.replaceChildren(icon(Check))
      setTimeout(() => copy.replaceChildren(icon(Copy)), 1400)
    }, 'copy')
    copy.ariaLabel = copy.title = 'Copy answer'
    copy.append(icon(Copy))
    row.append(copy)
  }
  pending = undefined
  controls()
}
function receive(event: AgentEvent) {
  const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 70
  if (event.type === 'memory') {
    const chat = chats.find(c => c.id === event.chat)
    chat?.traces.get(event.event.exchange)?.update(event.event)
    const ended = ['done', 'failed'].includes(event.event.status)
    if (ended && ['MemoryManager.review', 'MemoryManager.consolidate'].includes(event.event.method)
        && panel.open && body.querySelector('.memory-browser')) {
      void refreshMemory()
    }
    if (chat !== current) return
  } else if (event.type === 'ready') {
    ready = event
    get('project').textContent = event.project
    button('memory').hidden = button('instructions').hidden = !event.notes
    button('tools').hidden = !event.tools.length
    button('web-idea').hidden = !searchServices()
    button('web-idea').title = searchServices()
    get('status').textContent = 'Agent ready'
    get('status').className = 'online'
    button('retry').hidden = true
    controls()
  } else if (event.type === 'stopped') {
    finish('', 'Reply stopped.')
  } else if (event.type === 'offline') {
    modelMenu.hidePopover()
    for (const chat of chats) for (const trace of chat.traces.values()) trace.interrupt()
    ready = undefined
    get('status').textContent = 'Agent offline'
    get('status').className = 'offline'
    button('retry').hidden = false
    finish('', 'The ACP connection closed. Reconnect to start a new session.')
    controls()
  } else if (pending) {
    const turn = pending
    switch (event.type) {
      case 'text':
        turn.status.hidden = true
        // Plain text during streaming avoids parsing incomplete code fences on every token.
        turn.answer.classList.add('streaming')
        turn.answer.append(document.createTextNode(event.text))
        break
      case 'tool': {
        const web = Object.hasOwn(searches, event.name)
        const title = web ? 'Web search · ' + searches[event.name] : event.name
        const tool = new ToolTrace(event.name, title, web)
        turn.tools.set(event.id, tool)
        turn.trace.append(tool.root)
        break
      }
      case 'input': {
        turn.tools.get(event.id)?.input(event)
        break
      }
      case 'result': {
        const item = turn.tools.get(event.id)
        if (!item) break
        item.end(event)
        current.files.record(item, event)
        break
      }
      case 'approval':
        reviewing = true
        confirm(event.title, event.path ? 'Review the proposed contents of ' + event.path : 'Review this action before continuing.', event.content, event.label, allow => {
          reviewing = false
          api.decide(allow)
        })
        break
      case 'done': {
        turn.answer.classList.remove('streaming')
        const text = turn.answer.textContent || ''
        finish(text, text ? '' : 'The model returned an empty reply.', event.metrics)
        break
      }
      case 'error': finish('', event.text); break
    }
  }
  if (follow) log.scrollTop = log.scrollHeight
}

input.oninput = () => { if (!pending) send.disabled = !ready || !input.value.trim() }
input.onkeydown = event => {
  if (event.isComposing || event.key !== 'Enter' || event.shiftKey) return
  if (ctrlEnter() && !event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  ask()
}
send.onclick = () => pending ? api.stop() : ask()
button('retry').onclick = () => api.start()
document.addEventListener('keydown', event => {
  if (panel.open || event.isComposing) return
  if (event.key === 'Escape' && !get('artifacts').hidden) return current.files.close()
  if (event.key === 'Escape' && pending) api.stop()
  if (!(event.ctrlKey || event.metaKey)) return
  const key = event.key.toLowerCase()
  if (key === 'n') button('new').click()
  if (key === 'k') button('search').click()
  if (key === 'b') button('toggle').click()
})
api.listen(receive)
show(current)
api.start()
