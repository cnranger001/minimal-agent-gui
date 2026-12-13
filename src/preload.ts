import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopAPI, AgentEvent } from './protocol'

// Expose only the operations this window needs. The page never receives ipcRenderer.
const api: DesktopAPI = {
  start: () => ipcRenderer.send('start'),
  ask: prompt => ipcRenderer.send('ask', prompt),
  decide: allow => ipcRenderer.send('decide', allow),
  stop: () => ipcRenderer.send('stop'),
  forget: id => ipcRenderer.send('forget', id),
  read: note => ipcRenderer.invoke('read-note', note),
  openLink: url => ipcRenderer.send('open-link', url),
  listen: callback => ipcRenderer.on('agent-event', (_, event: AgentEvent) => callback(event)),
}
contextBridge.exposeInMainWorld('agent', api)
