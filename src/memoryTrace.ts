import { Brain, ChevronDown, createElement } from 'lucide'
import type { MemoryEvent } from './protocol'

function element<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
  const node = document.createElement(tag)
  node.className = cls
  node.textContent = text
  return node
}
function arrow() { return createElement(ChevronDown, { 'aria-hidden': 'true' }) }

const help: Record<string, string> = {
  'MemoryStore.get_index': 'Give the chat model topic names and descriptions. It can call memory_read to open a topic.',
  'MemoryStore.list_topics': 'List saved topics so the manager can check for duplicates and corrections locally.',
  'MemoryManager.consolidate': 'Find duplicate topics locally. Preserve conflicting notes for review.',
  'MemoryStore.read': 'Return notes requested by a tool call.',
  'MemoryManager.review': 'Review one user message after the reply. Compare the decisions below.',
  'MemoryExtractor.extract': 'Send a separate request with the latest message and topic names. No tools or chat history.',
  'MemoryManager.validate': 'Check the topic, exact words and existing notes before changing anything.',
  'MemoryStore.write': 'Save the version and its validity interval. A superseded version stays in the topic file.',
  'MemoryStore.expire': 'Close a version at the indicated time and retain its history.',
  'MemoryStore.delete': 'Permanently erase the named topic and every saved version.',
}

function payload(title: string, value?: Record<string, unknown>) {
  const box = element('section', 'memory-data')
  box.append(element('h5', '', title))
  const json = JSON.stringify(value, null, 2)
  box.append(element('pre', '', json ?? 'Waiting for output…'))
  return box
}

/** Each exchange owns its own trace. Never parse model strings as HTML. */
export class MemoryTrace {
  readonly root = element('details', 'memory-trace')
  private status = element('span', 'memory-status', 'Reading')
  private count = element('span', 'memory-count')
  private model = element('span', 'memory-model')
  private rows = element('div', 'memory-rows')
  private calls = new Map<string, HTMLDetailsElement>()
  private saved = 0
  private rejected = 0

  constructor() {
    const heading = element('summary', 'memory-heading')
    this.status.setAttribute('role', 'status')
    heading.append(createElement(Brain, { 'aria-hidden': 'true' }), element('strong', '', 'Memory trace'),
      this.count, this.status, arrow())
    const hint = element('div', 'memory-hint', 'Open a call to inspect its input and output.')
    hint.append(this.model)
    this.root.append(heading, hint, this.rows)
    this.root.hidden = true
  }

  private setStatus(text: string, state: string) {
    this.status.textContent = text
    this.root.dataset.state = state
  }

  interrupt() {
    if (this.root.hidden || this.root.dataset.state !== 'running') return
    this.setStatus('Interrupted', 'failed')
  }

  update(e: MemoryEvent) {
    this.root.hidden = false
    if (e.method === 'MemoryManager.consolidate') this.model.textContent = 'Local cleanup'
    if (e.status === 'queued') {
      this.model.textContent = e.model === 'manual' ? 'Proposals only' : 'Extractor · ' + e.model
      this.setStatus('Queued', 'running')
      return
    }
    if (e.id) {
      let row = this.calls.get(e.id)
      if (!row) {
        row = element('details', 'memory-call')
        this.calls.set(e.id, row)
        this.rows.append(row)
        this.count.textContent = this.calls.size + (this.calls.size === 1 ? ' call' : ' calls')
      }
      row.dataset.state = e.status
      row.dataset.method = e.method
      const summary = element('summary', 'memory-step')
      const time = e.time ? new Date(e.time).toLocaleTimeString([], { hour12: false }) : ''
      const clock = element('time', '', time)
      clock.title = e.time || ''
      const result = String(e.output?.action ?? e.status)
      row.dataset.result = result
      const name = element('span', 'memory-function', e.method)
      const topic = e.output?.key ?? (e.input?.candidate as { key?: string } | undefined)?.key
      if (typeof topic === 'string') name.append(element('small', '', ' · ' + topic.slice(0, 60)))
      summary.append(arrow(), clock, name, element('span', 'memory-result', result.replace('_', ' ')),
        element('span', 'memory-ms', e.ms === undefined ? '…' : e.ms >= 1000 ? (e.ms / 1000).toFixed(2) + ' s' : e.ms + ' ms'))
      const content = element('div', 'memory-detail')
      if (e.input?.source) {
        const source: Record<string, string> = { rules: 'Python rule', extractor: 'Extractor', memory_write: 'Chat tool' }
        content.append(element('strong', 'memory-source', source[String(e.input.source)] ?? ''))
      }
      content.append(element('p', '', help[e.method] ?? ''), payload('Input', e.input), payload('Output', e.output))
      row.replaceChildren(summary, content)
    }

    if (e.status === 'running') {
      const beforeReply = ['MemoryStore.get_index', 'MemoryStore.read'].includes(e.method)
      this.setStatus(beforeReply ? 'Reading' : 'Reviewing', 'running')
    } else if (e.method === 'MemoryStore.get_index' || e.method === 'MemoryStore.read') {
      this.setStatus('Awaiting reply', 'running')
    } else if (e.method === 'MemoryManager.validate' && e.output?.action === 'REJECT') {
      this.rejected++
    } else if (e.method === 'MemoryStore.write' && e.status === 'done') {
      this.saved++
    } else if (e.method === 'MemoryManager.consolidate') {
      const count = (e.output?.duplicates as unknown[] | undefined)?.length || 0
      this.setStatus(e.status === 'failed' ? 'Cleanup failed' : count ? count + ' expired' : 'No changes', e.status)
    } else if (e.method === 'MemoryManager.review') {
      const labels = []
      if (e.status === 'skipped') this.model.textContent = 'No model request'
      const deleted = this.rows.querySelectorAll('[data-method="MemoryStore.delete"][data-state="done"]').length
      if (e.status === 'failed') labels.push(e.output?.extractorFailed ? 'Extractor failed' : 'Review failed')
      if (e.status === 'skipped') labels.push('Skipped')
      if (this.saved) labels.push(this.saved + ' saved')
      const ended = this.rows.querySelectorAll('[data-method="MemoryStore.expire"][data-state="done"]').length
      if (ended) labels.push(ended + ' ended')
      if (deleted) labels.push(deleted + ' deleted')
      if (this.rejected) labels.push(this.rejected + ' rejected')
      this.setStatus(labels.join(' · ') || 'No changes', e.status)
    }
  }
}
