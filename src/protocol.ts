export type Note = 'MEMORY.md' | 'AGENTS.md'
export type MemoryVersion = {
  key: string; value: string; version: number; source: string; reason: string
  valid_from: string; valid_until: string | null; state: string
}
export type NoteResult = { text: string; versions?: MemoryVersion[] }
export type Prompt = { id: string; text: string; model?: string; exchange?: string; reviewer?: string; vision?: string }
export type Artifact = { version: number; id?: string; path?: string; pages?: string[]; sources?: string[]; filename?: string; size?: number; diff?: string }
export type FileAction = 'preview' | 'open' | 'save' | 'show'
export type MemoryEvent = {
  exchange: string; id?: string; method: string; time?: string; ms?: number
  status: 'queued' | 'running' | 'done' | 'skipped' | 'failed'
  model?: string; input?: Record<string, unknown>; output?: Record<string, unknown>
}
export type ModelChoice = { value: string; name: string; description?: string | null }
export type ReplyMetrics = {
  loops: number
  prefillTokens: number | null
  prefillMs: number | null
  prefillRate: number | null
  decodeTokens: number | null
  decodeMs: number | null
  decodeRate: number | null
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  reasoningTokens: number | null
  totalTokens: number | null
  estimatedPrefill: boolean
  estimatedDecode: boolean
  estimatedReasoning: boolean
}
export type AgentEvent =
  | { type: 'ready'; model: string; models: ModelChoice[]; tools: string[]; project: string; notes: boolean; reviewers: ModelChoice[]; vision: ModelChoice[] }
  | { type: 'memory'; chat: string; event: MemoryEvent }
  | { type: 'text' | 'error'; text: string }
  | { type: 'tool'; id: string; name: string }
  | { type: 'input'; id: string; args: Record<string, unknown>; agent: string; usage?: { input?: number; output?: number; calls: number } }
  | { type: 'result'; id: string; text: string; failed: boolean; ms?: number; artifact?: Artifact }
  | { type: 'approval'; title: string; label: string; path?: string; content: string }
  | { type: 'done'; metrics?: ReplyMetrics }
  | { type: 'offline' | 'stopped' }

export interface DesktopAPI {
  start(): void
  ask(prompt: Prompt): void
  decide(allow: boolean): void
  stop(): void
  forget(id: string): void
  source(chat: string, id: string, source: string): Promise<string>
  file(chat: string, id: string, action: FileAction, page?: number): Promise<string>
  read(note: Note): Promise<NoteResult>
  openLink(url: string): void
  listen(callback: (event: AgentEvent) => void): void
}

declare global {
  interface Window { agent: DesktopAPI }
}
