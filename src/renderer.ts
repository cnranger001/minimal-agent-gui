import { marked } from 'marked'
import DOMPurify from 'dompurify'
import {
  ArrowUp, Blocks, Brain, Check, ChevronDown, CodeXml, Copy, FileText, Folder,
  Globe, Keyboard, Layers, Lightbulb, ListChecks, MessageSquare, PanelLeft,
  Plus, Search, Settings, Square, Trash2, X, createElement, type IconNode,
} from 'lucide'
import type { AgentEvent, Note } from './protocol'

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
const tools: Record<string, string> = {
  get_time: 'Read local time', calc: 'Calculate an expression', todo_write: 'Update the plan',
  instructions_write: 'Propose a change to AGENTS.md', memory_read: 'Read saved notes',
  memory_write: 'Save a note', subagent: 'Start a child agent', subagent_wait: 'Wait for a child agent',
  web_search: 'Search the web on the server',
}

type Chat = { id: string; title: string; content: HTMLElement; draft: string }
function emptyChat(): Chat {
  return { id: crypto.randomUUID(), title: 'New chat', content: el('div'), draft: '' }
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
async function showNote(note: Note) {
  const text = await api.read(note).catch(() => 'Could not load this file from the agent.')
  if (reviewing) return
  const memory = note === 'MEMORY.md'
  const description = memory ? 'These notes carry over between chats. Ask the agent to remember something to add a note.'
    : 'These rules apply to the project. Ask for a change in chat to review it before saving.'
  openPanel(note, el('p', description), el('pre', text.trim() || (memory ? 'No saved notes yet.' : 'No project instructions yet.')))
}
button('instructions').onclick = () => showNote('AGENTS.md')
button('memory').onclick = () => showNote('MEMORY.md')
button('tools').onclick = () => openPanel('Agent tools', el('p', 'The model chooses when to use each tool. Select a tool in the conversation to inspect its result.'),
  ...(ready?.tools || []).map(name => field(name, tools[name] ?? 'Registered tool')))
button('settings').onclick = button('model').onclick = () => {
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
    field('Project', ready?.project || 'minimal-agent'), field('Model', ready?.model || 'Waiting for agent'),
    field('Web search', ready?.tools.includes('web_search') ? 'Built in to the agent' : 'Unavailable'), field('Chat history', 'Until you close this window'), shortcut)
}
function ctrlEnter() { return localStorage.getItem('send') === 'ctrl' }
button('shortcuts').onclick = () => openPanel('Keyboard shortcuts',
  field('Send message', ctrlEnter() ? 'Ctrl + Enter' : 'Enter'), field('Insert a new line', 'Shift + Enter'),
  field('New chat', 'Ctrl + N'), field('Search chats', 'Ctrl + K'), field('Toggle sidebar', 'Ctrl + B'),
  field('Stop the reply or close a dialog', 'Esc'))
button('toggle').onclick = () => document.body.classList.toggle('collapsed')

function show(chat: Chat) {
  current.draft = input.value
  current = chat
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
    if (!chat.content.textContent?.toLowerCase().includes(filter.toLowerCase())) continue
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
function exchange(question: string) {
  const row = el('article', '', 'exchange')
  const by = el('div', '', 'byline')
  const avatar = el('img')
  avatar.src = 'icon.png'
  avatar.alt = ''
  by.append(avatar, 'Minimal Agent')
  const trace = el('div', '', 'trace')
  const answer = el('div', '', 'markdown')
  const status = el('div', 'Thinking…', 'wait')
  row.append(el('div', question, 'question'), by, trace, answer, status)
  current.content.append(row)
  return { row, trace, answer, status, tools: new Map<string, HTMLElement>() }
}
function controls() {
  const busy = !!pending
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
  api.ask({ id: current.id, text })
}
function finish(answer: string, issue = '') {
  if (!pending) return
  const { row, status, trace } = pending
  if (reviewing) panel.close()
  trace.querySelectorAll('.activity').forEach(item => item.remove())
  status.remove()
  if (issue) row.append(el('div', issue, 'issue'))
  else {
    markdown(pending.answer, answer)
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
  if (event.type === 'ready') {
    ready = event
    get('project').textContent = event.project
    button('memory').hidden = button('instructions').hidden = !event.notes
    button('tools').hidden = !event.tools.length
    get('model-name').textContent = event.model === 'deepseek/deepseek-flash' ? 'DeepSeek Flash' : event.model
    get('status').textContent = 'Agent ready'
    get('status').className = 'online'
    button('retry').hidden = true
    controls()
  } else if (event.type === 'stopped') {
    finish('', 'Reply stopped.')
  } else if (event.type === 'offline') {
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
        const web = event.name === 'web_search'
        const item = el('div', web ? 'Web search' : `Running ${event.name}…`, web ? 'web' : 'activity')
        item.dataset.name = event.name
        turn.tools.set(event.id, item)
        turn.trace.append(item)
        break
      }
      case 'result': {
        const item = turn.tools.get(event.id)
        if (!item || item.dataset.name === 'web_search') break
        const details = el('details')
        details.append(el('summary', item.dataset.name), el('pre', event.text || '(empty result)'))
        item.replaceWith(details)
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
        finish(text, text ? '' : 'The model returned an empty reply.')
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
