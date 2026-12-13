import * as acp from '@agentclientprotocol/sdk'
import { basename } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { launchAgent } from './launch'
import type { AgentEvent, Artifact, MemoryEvent, Note, NoteResult, Prompt, ReplyMetrics } from './protocol'

type Publish = (event: AgentEvent) => void
type Decision = (allow?: boolean) => void

function modelSelector(session: acp.NewSessionResponse) {
  return session.configOptions?.find(option =>
    option.type === 'select' && (option.category === 'model' || option.id === 'model')
  )
}

/** One connection per window. The agent assigns and owns every ACP session. */
export class AgentClient {
  private child = launchAgent()
  private connection: acp.ClientConnection
  private sessions = new Map<string, acp.NewSessionResponse>()
  private first?: acp.NewSessionResponse
  private active?: string
  private cancelled = false
  private decision?: Decision
  private canDelete = false
  private canRead = false
  private memoryTrace = false
  private closed = false
  busy = false

  constructor(private cwd: string, private publish: Publish) {
    const stream = acp.ndJsonStream(
      Writable.toWeb(this.child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(this.child.stdout) as ReadableStream<Uint8Array>,
    )
    this.connection = acp.client()
      .onNotification('session/update', ({ params }) => {
        // Background reviews may outlive the active prompt or finish in another chat.
        const event = params.update._meta?.['minimal-agent/memory'] as MemoryEvent | undefined
        if (event && this.memoryTrace) {
          const chat = [...this.sessions].find(([, session]) => session.sessionId === params.sessionId)?.[0]
          if (chat) this.publish({ type: 'memory', chat, event })
        } else if (params.sessionId === this.active) this.update(params.update)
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
    this.memoryTrace = info.agentCapabilities?._meta?.['minimal-agent/memoryTrace'] === true
    const first = await this.createSession()
    this.first = first
    const vision = first.configOptions?.find(o => o.id === 'vision_model')
    const review = first.configOptions?.find(o => o.id === 'memory_model')
    const reviewers = review?.type === 'select'
      ? review.options.flatMap(o => 'group' in o ? o.options : [o]) : []
    const selector = modelSelector(first)
    const model = selector?.currentValue ?? first._meta?.['minimal-agent/model']
    const tools = first._meta?.['minimal-agent/tools']
    const options = selector?.type === 'select'
      ? selector.options.flatMap(item => 'group' in item ? item.options : [item]) : []
    this.publish({
      type: 'ready', project: basename(this.cwd), notes: this.canRead, reviewers,
      vision: vision?.type === 'select' ? vision.options.flatMap(o => 'group' in o ? o.options : [o]) : [],
      model: typeof model === 'string' ? model : info.agentInfo?.title || 'ACP agent',
      models: options.map(({ value, name, description }) => ({ value, name, description })),
      tools: Array.isArray(tools) ? tools.filter(t => typeof t === 'string') : [],
    })
  }

  private createSession() {
    return this.connection.agent.request('session/new', { cwd: this.cwd, mcpServers: [] })
  }

  async ask({ id, text, model, exchange, reviewer, vision }: Prompt) {
    if (this.busy) return
    this.busy = true
    this.cancelled = false
    try {
      let session = this.sessions.get(id)
      if (!session) {
        session = this.first ?? await this.createSession()
        this.first = undefined
        this.sessions.set(id, session)
      }
      const { sessionId } = session
      // Resolve the choice before sending any text, including the first turn of a new chat.
      const selector = modelSelector(session)
      if (model && model !== selector?.currentValue) {
        if (selector?.type !== 'select') throw Error('This agent cannot switch models.')
        const result = await this.connection.agent.request('session/set_config_option', {
          sessionId, configId: selector.id, value: model,
        })
        session.configOptions = result.configOptions
        if (modelSelector(session)?.currentValue !== model) throw Error('Agent did not select the requested model.')
      }
      const visual = session.configOptions?.find(option => option.id === 'vision_model')
      if (vision && visual?.type === 'select' && vision !== visual.currentValue) {
        const response = await this.connection.agent.request('session/set_config_option', {
          sessionId, configId: 'vision_model', value: vision,
        })
        session.configOptions = response.configOptions
      }
      const memory = session.configOptions?.find(option => option.id === 'memory_model')
      if (reviewer && memory?.type === 'select' && reviewer !== memory.currentValue) {
        const result = await this.connection.agent.request('session/set_config_option', {
          sessionId, configId: 'memory_model', value: reviewer,
        })
        session.configOptions = result.configOptions
      }
      if (this.cancelled) return this.publish({ type: 'stopped' })
      this.active = sessionId
      const result = await this.connection.agent.request('session/prompt', {
        sessionId, prompt: [{ type: 'text', text, ...(this.memoryTrace && exchange
          ? { _meta: { 'minimal-agent/exchange': exchange } } : {}) }],
      })
      const metrics = result._meta?.['minimal-agent/metrics'] as ReplyMetrics | undefined
      this.publish(result.stopReason === 'cancelled' ? { type: 'stopped' } : { type: 'done', metrics })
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
        if (update.rawInput && typeof update.rawInput === 'object') {
          this.publish({ type: 'input', id: update.toolCallId, args: update.rawInput as Record<string, unknown>,
            agent: String(update._meta?.['minimal-agent/agent'] ?? 'parent'),
            usage: update._meta?.['minimal-agent/usage'] as Extract<AgentEvent, { type: 'input' }>['usage'] })
        }
        if (update.status !== 'completed' && update.status !== 'failed') break
        const text = update.content?.map(block =>
          block.type === 'content' && block.content.type === 'text' ? block.content.text : ''
        ).join('\n')
        this.publish({ type: 'result', id: update.toolCallId, text: text || '', failed: update.status === 'failed',
          ms: update._meta?.['minimal-agent/ms'] as number | undefined,
          artifact: update._meta?.['minimal-agent/artifact'] as Artifact | undefined })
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
    const sessionId = this.sessions.get(id)?.sessionId
    this.sessions.delete(id)
    if (this.canDelete && sessionId) await this.connection.agent.request('session/delete', { sessionId })
  }

  async artifact(chat: string, id: string, page?: number, source?: string) {
    const sessionId = this.sessions.get(chat)?.sessionId
    if (!sessionId || !/^[a-f0-9]{32}$/.test(sessionId) || !/^[a-f0-9]{32}$/.test(id)) throw Error('Unknown file')
    const result = await this.connection.agent.request<{ path?: string; png?: string; source?: string }>(
      '_minimal-agent/artifact', { sessionId, id, page, source },
    )
    return { ...result, sessionId }
  }

  async read(note: Note) {
    if (!this.canRead) return { text: '' }
    // Every chat in this window shares the same workspace.
    let session = this.first ?? this.sessions.values().next().value
    if (!session) this.first = session = await this.createSession()
    const { sessionId } = session
    return this.connection.agent.request<NoteResult>(
      '_minimal-agent/read_note', { sessionId, note, ...(note === 'MEMORY.md' ? { includeVersions: true } : {}) },
    )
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
    // EOF lets the Python worker finish pending memory writes on an ordinary exit.
    this.child.stdin.end()
    const timeout = setTimeout(() => this.child.kill(), 65000)
    timeout.unref()
    this.child.once('exit', () => clearTimeout(timeout))
  }
}
