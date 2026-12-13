export type Note = 'MEMORY.md' | 'AGENTS.md'
export type Prompt = { id: string; text: string }
export type AgentEvent =
  | { type: 'ready'; model: string; tools: string[]; project: string; notes: boolean }
  | { type: 'text' | 'error'; text: string }
  | { type: 'tool'; id: string; name: string }
  | { type: 'result'; id: string; text: string }
  | { type: 'approval'; title: string; label: string; path?: string; content: string }
  | { type: 'done' }
  | { type: 'offline' | 'stopped' }

export interface DesktopAPI {
  start(): void
  ask(prompt: Prompt): void
  decide(allow: boolean): void
  stop(): void
  forget(id: string): void
  read(note: Note): Promise<string>
  openLink(url: string): void
  listen(callback: (event: AgentEvent) => void): void
}

declare global {
  interface Window { agent: DesktopAPI }
}
