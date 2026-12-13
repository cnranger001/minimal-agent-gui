import * as acp from '@agentclientprotocol/sdk'
import { basename } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { launchAgent } from './launch'
import type { AgentEvent, Note, Prompt } from './protocol'

type Publish = (event: AgentEvent) => void
type Decision = (allow?: boolean) => void

/** One connection per window. The agent assigns and owns every ACP session. */
export class AgentClient {
  private child = launchAgent()
  private connection: acp.ClientConnection
  private sessions = new Map<string, string>()
  private first?: string
  private active?: string
  private cancelled = false
  private decision?: Decision
  private canDelete = false
  private canRead = false
  private closed = false
  busy = false

  constructor(private cwd: string, private publish: Publish) {
    const stream = acp.ndJsonStream(
      Writable.toWeb(this.child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(this.child.stdout) as ReadableStream<Uint8Array>,
    )
    this.connection = acp.client()
      .onNotification('session/update', ({ params }) => {
        if (params.sessionId === this.active) this.update(params.update)
      })
      .onRequest('session/request_permission', ({ params }) => this.permission(params))
      .connect(stream)
    this.child.stderr.pipe(process.stderr, { end: false })
    this.child.on('error', () => this.offline())
    this.child.stdin.on('error', () => this.offline())
    void this.connection.closed.then(() => this.offline())
  }

  async start() {
    const info = await this.connection.agent.request('initialize', {
      protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: {},
      clientInfo: { name: 'minimal-agent-gui', title: 'Minimal Agent GUI', version: '0.1.0' },
    })
    if (info.protocolVersion !== acp.PROTOCOL_VERSION) throw Error('Incompatible ACP version')
    this.canDelete = !!info.agentCapabilities?.sessionCapabilities?.delete
    this.canRead = info.agentCapabilities?._meta?.['minimal-agent/readNote'] === true
    const first = await this.createSession()
    this.first = first.sessionId
    const model = first._meta?.['minimal-agent/model']
    const tools = first._meta?.['minimal-agent/tools']
    this.publish({
      type: 'ready', project: basename(this.cwd), notes: this.canRead,
      model: typeof model === 'string' ? model : info.agentInfo?.title || 'ACP agent',
      tools: Array.isArray(tools) ? tools.filter(t => typeof t === 'string') : [],
    })
  }

  private createSession() {
    return this.connection.agent.request('session/new', { cwd: this.cwd, mcpServers: [] })
  }

  async ask({ id, text }: Prompt) {
    if (this.busy) return
    this.busy = true
    this.cancelled = false
    try {
      let sessionId = this.sessions.get(id)
      if (!sessionId) {
        sessionId = this.first ?? (await this.createSession()).sessionId
        this.first = undefined
        this.sessions.set(id, sessionId)
      }
      if (this.cancelled) return this.publish({ type: 'stopped' })
      this.active = sessionId
      const result = await this.connection.agent.request('session/prompt', {
        sessionId, prompt: [{ type: 'text', text }],
      })
      this.publish({ type: result.stopReason === 'cancelled' ? 'stopped' : 'done' })
    } catch (error) {
      if (!this.closed) this.publish({ type: 'error', text: (error as Error).message })
    } finally {
      this.active = undefined
      this.busy = false
    }
  }

  private update(update: acp.SessionUpdate) {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        if (update.content.type === 'text') this.publish({ type: 'text', text: update.content.text })
        break
      case 'tool_call':
        this.publish({ type: 'tool', id: update.toolCallId, name: update.name || update.title })
        break
      case 'tool_call_update': {
        if (update.status !== 'completed' && update.status !== 'failed') break
        const text = update.content?.map(block =>
          block.type === 'content' && block.content.type === 'text' ? block.content.text : ''
        ).join('\n')
        this.publish({ type: 'result', id: update.toolCallId, text: text || '' })
      }
    }
  }

  private async permission(request: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    const diff = request.toolCall.content?.find(block => block.type === 'diff')
    const allow = request.options.find(o => o.kind === 'allow_once')
    const reject = request.options.find(o => o.kind === 'reject_once')
    if (request.sessionId !== this.active || this.cancelled || this.decision || !allow || !reject) {
      return { outcome: { outcome: 'cancelled' } }
    }
    return new Promise(resolve => {
      this.decision = choice => {
        const optionId = choice ? allow.optionId : reject.optionId
        resolve({ outcome: choice === undefined ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } })
      }
      this.publish({
        type: 'approval', title: request.toolCall.title || 'Allow this action?',
        content: diff ? diff.newText : JSON.stringify(request.toolCall.rawInput ?? {}, null, 2),
        path: diff?.path, label: allow.name,
      })
    })
  }

  decide(allow?: boolean) {
    this.decision?.(allow)
    this.decision = undefined
  }

  async stop() {
    this.cancelled = true
    if (this.active) {
      const sent = this.connection.agent.notify('session/cancel', { sessionId: this.active })
      this.decide()
      await sent
    }
  }

  async forget(id: string) {
    const sessionId = this.sessions.get(id)
    this.sessions.delete(id)
    if (this.canDelete && sessionId) await this.connection.agent.request('session/delete', { sessionId })
  }

  async read(note: Note) {
    if (!this.canRead) return ''
    // Every chat in this window shares the same workspace.
    let sessionId = this.first || this.sessions.values().next().value
    if (!sessionId) this.first = sessionId = (await this.createSession()).sessionId
    const result = await this.connection.agent.request<{ text: string }>(
      '_minimal-agent/read_note', { sessionId, note },
    )
    return result.text
  }

  offline() {
    if (this.closed) return
    this.close()
    this.publish({ type: 'offline' })
  }

  close() {
    this.closed = true
    this.decide()
    this.connection.close()
    this.child.kill()
  }
}
