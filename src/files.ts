import { createElement, FileText, X, Copy, ChevronRight, ChevronLeft, type IconNode } from 'lucide'
import type { AgentEvent, Artifact, FileAction, ModelChoice } from './protocol'

type ToolInput = Extract<AgentEvent, { type: 'input' }>
type ToolOutput = Extract<AgentEvent, { type: 'result' }>
type Version = Artifact & { code: string; review?: string }
const drawer = document.getElementById('artifacts')!
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
function button(label: string, fn: () => void, icon?: IconNode) {
  const el = node('button', icon ? '' : label)
  el.ariaLabel = el.title = label
  if (icon) el.append(createElement(icon))
  el.onclick = fn
  return el
}
function pretty(text: string) {
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
}
function block(name: string, text: string, cls = '') {
  const box = node('section', '', 'tool-block ' + cls)
  const title = node('div', name)
  const copy = button('Copy ' + name, async () => {
    await navigator.clipboard.writeText(text)
    copy.textContent = 'Copied'
    setTimeout(() => copy.replaceChildren(createElement(Copy)), 1400)
  }, Copy)
  title.append(copy)
  box.append(title, node('pre', text))
  return box
}

export class ToolTrace {
  root = node('details', '', 'tool-call')
  title = node('summary')
  args?: ToolInput
  state = node('span', 'Running', 'tool-state')

  constructor(readonly name: string, label: string, web: boolean) {
    if (web) this.root.classList.add('web')
    this.root.dataset.name = name
    this.title.append(node('span', label), this.state)
    this.root.append(this.title)
  }
  input(event: ToolInput) {
    this.args = event
    const { code, ...args } = event.args
    const { usage } = event
    if (usage?.input != null && usage.output != null) {
      const count = usage.calls > 1 ? ' across ' + usage.calls + ' calls' : ''
      this.root.append(node('div', 'Model turn' + count + ' · ' + usage.input.toLocaleString() +
        ' input · ' + usage.output.toLocaleString() + ' output tokens', 'tool-usage'))
    }
    if (event.agent !== 'parent') this.title.prepend(node('span', event.agent))
    if (typeof code === 'string') {
      if (Object.keys(args).length) this.root.append(block('Input parameters', JSON.stringify(args, null, 2), 'tool-input'))
      this.root.append(block('Input · Generated Python', code, 'tool-input tool-python'))
    } else {
      this.root.append(block('Input', JSON.stringify(event.args, null, 2), 'tool-input'))
    }
  }
  end(event: ToolOutput) {
    this.root.dataset.state = event.failed ? 'failed' : 'done'
    const a = event.artifact
    const timing = event.ms == null ? '' : ' · ' + (event.ms < 1000 ? event.ms + ' ms' : (event.ms / 1000).toFixed(2) + ' s')
    this.state.textContent = (a ? 'v' + a.version + ' · ' : '') + (event.failed ? 'Failed' : 'Done') + timing
    if (a?.diff) this.root.append(block('Changes from v' + (a.version - 1), a.diff, 'tool-diff'))
    this.root.append(block('Output', pretty(event.text) || '(empty result)', 'tool-output'))
    if (event.failed) this.root.open = true
    if (this.name === 'review_visuals' && a?.pages) {
      const check = JSON.parse(event.text)
      const message = check.warning || (check.visually_reviewed ? 'Visual review complete' : 'Structural checks only')
      const flag = check.issues?.length ? ' · ' + check.issues.length + ' issues' : ''
      this.root.append(node('p', message + flag, 'tool-usage'))
    }
  }
  stop() {
    if (!this.root.dataset.state) {
      this.root.dataset.state = 'failed'
      this.state.textContent = 'Interrupted'
    }
  }
}

export class Files {
  versions = new Map<string, Version>()
  sources = new Map<number, { code: string; diff?: string }>()
  vision = 'off'
  constructor(readonly chat: string) {}

  settings(options: ModelChoice[]) {
    const group = node('div', '', 'review-settings')
    const label = node('label', 'Visual review for this chat')
    label.htmlFor = 'vision-model'
    const select = node('select')
    select.id = label.htmlFor
    options.forEach(o => select.add(new Option(o.name, o.value)))
    select.value = this.vision
    const hint = node('p')
    const change = () => {
      this.vision = select.value
      hint.textContent = this.vision === 'off' ? 'Check layout locally. No screenshots are sent to a model.'
        : this.vision === 'gemini-4-carbon' ? 'Every review sends page images to Google and may incur charges.'
        : 'Sends previews to the local llama-server. Gemma must have image support enabled.'
    }
    select.onchange = change
    change()
    group.append(label, select, hint)
    return group
  }

  record(tool: ToolTrace, event: ToolOutput) {
    const a = event.artifact
    if (!a || event.failed) return
    const code = tool.args?.args.code
    if (typeof code === 'string') this.sources.set(a.version, { code, diff: a.diff })
    if (!a.id || !a.pages) return
    const version: Version = { code: '', ...this.sources.get(a.version), ...this.versions.get(a.id), ...a }
    if (tool.name === 'review_visuals') version.review = pretty(event.text)
    this.versions.set(a.id, version)
    if (tool.name === 'render_file') {
      tool.root.append(button('Preview v' + a.version, () => this.open(a.id)))
    }
    if (a.filename) {
      const card = node('section', '', 'file-card')
      const title = node('div', '', 'file-heading')
      const description = node('div')
      const review = JSON.parse(event.text)
      const assessment = review.warning ? 'Vision unavailable' : review.visually_reviewed ? 'Visually reviewed' : 'Structural checks only'
      const issueCount = review.issues?.length ? ' · ' + review.issues.length + ' unresolved' : ''
      description.append(node('strong', a.filename), node('small',
        'Version ' + a.version + ' · ' + Math.ceil((a.size || 0) / 1024) + ' KB · ' + a.pages.length + (a.pages.length === 1 ? ' preview' : ' previews')), node('small', assessment + issueCount))
      title.append(createElement(FileText), description)
      card.append(title, this.actions(version, true))
      tool.root.after(card)
    }
  }
  actions(v: Version, preview = false) {
    const container = node('div')
    const row = node('div', '', 'file-actions')
    const note = node('small')
    const perform = async (action: FileAction) => {
      try { note.textContent = await window.agent.file(this.chat, v.id!, action) }
      catch { note.textContent = 'Unable to access this file. Check its location and file extension.' }
    }
    if (preview) row.append(button('Preview', () => this.open(v.id)))
    row.append(button('Open', () => perform('open')), button('Save as…', () => perform('save')),
      button('Show in folder', () => perform('show')))
    container.append(row, note)
    return container
  }
  close() {
    drawer.hidden = true
    drawer.replaceChildren()
  }
  open(id = [...this.versions.keys()].at(-1)) {
    const v = this.versions.get(id!)
    const top = node('div', '', 'files-top')
    const close = button('Close files', () => this.close(), X)
    top.append(node('strong', 'Files'), close)
    drawer.replaceChildren(top)
    drawer.hidden = false
    close.focus()
    if (!v) {
      drawer.append(node('p', 'Rendered slides and web pages will appear here. Expand any tool call in chat to inspect its input and output.'))
      return
    }
    const select = node('select')
    select.ariaLabel = 'File and version'
    for (const item of [...this.versions.values()].reverse()) {
      select.add(new Option('v' + item.version + '   ·   ' + item.path, item.id))
    }
    select.value = v.id!
    select.onchange = () => this.open(select.value)
    const tabs = node('div', '', 'file-tabs')
    const content = node('div', '', 'file-content')
    const tab = (label: string, load: () => void) => {
      const item = button(label, () => {
        tabs.querySelectorAll('button').forEach(btn => btn.ariaPressed = String(btn === item))
        content.replaceChildren()
        load()
        content.scrollTop = 0
      })
      tabs.append(item)
      return item
    }
    const preview = tab('Preview', () => {
      let index = 0
      const image = node('img')
      const nav = node('div', '', 'file-nav')
      const label = node('span')
      const prev = button('Previous page', () => page(index - 1), ChevronLeft)
      const next = button('Next page', () => page(index + 1), ChevronRight)
      nav.append(prev, label, next)
      const page = async (number: number) => {
        index = number
        const pages = v.pages!
        prev.disabled = index === 0
        next.disabled = index === pages.length - 1
        label.textContent = pages[index] + '   ·   ' + (index + 1) + ' / ' + pages.length
        image.alt = 'Loading preview…'
        image.removeAttribute('src')
        try {
          const url = await window.agent.file(this.chat, v.id!, 'preview', number)
          if (index === number) { image.alt = pages[number]; image.src = url }
        } catch { image.alt = 'Preview unavailable' }
        content.scrollTop = 0
      }
      content.append(nav, image)
      void page(0)
    })
    if (v.code) tab('Python', () => content.append(block('Generated Python', v.code)))
    if (v.sources?.length) tab('Source', () => {
      const files = node('select')
      files.ariaLabel = 'Web source file'
      v.sources!.forEach(path => files.add(new Option(path, path)))
      const display = node('div')
      files.onchange = async () => {
        const path = files.value
        display.textContent = 'Loading…'
        try {
          const text = await window.agent.source(this.chat, v.id!, path)
          if (files.value === path) display.replaceChildren(block(path, text))
        } catch { display.textContent = 'Source unavailable or larger than 5 MB.' }
      }
      content.append(files, display)
      files.dispatchEvent(new Event('change'))
    })
    if (v.diff) tab('Changes', () => content.append(block('Script changes', v.diff!)))
    if (v.review) tab('Review', () => content.append(block('Review results', v.review!)))
    drawer.append(select, tabs, content)
    if (v.filename) drawer.append(this.actions(v))
    preview.click()
  }
}
