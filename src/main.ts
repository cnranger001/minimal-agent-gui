import { BrowserWindow, ipcMain, shell } from 'electron'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AgentClient } from './acp'
import { workspace } from './launch'
import type { AgentEvent, Note, Prompt } from './protocol'

const desktop = resolve(__dirname, '..')
const entry = join(desktop, 'ui', 'index.html')

// The test harness supplies an empty working directory and a local model endpoint.
export function createWindow(cwd = workspace, show = true) {
  const win = new BrowserWindow({
    title: 'Minimal Agent GUI', icon: join(desktop, 'ui', 'icon.png'),
    width: 1200, height: 800, minWidth: 740, minHeight: 540,
    show: false, backgroundColor: '#ffffff', autoHideMenuBar: true,
    ...(process.platform === 'win32' && {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { color: '#ffffff', symbolColor: '#474746', height: 44 },
    }),
    webPreferences: {
      preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false,
    },
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  const trusted = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame.url === pathToFileURL(entry).href

  let client: AgentClient | undefined
  function publish(event: AgentEvent) {
    if (!win.isDestroyed()) win.webContents.send('agent-event', event)
  }
  function shutdown() {
    client?.close()
    client = undefined
  }

  ipcMain.on('start', event => {
    if (!trusted(event) || client?.busy) return
    shutdown()
    const next = client = new AgentClient(cwd, publish)
    next.start().catch(error => {
      console.error('ACP startup failed', error.message)
      next.offline()
    })
  })
  ipcMain.on('ask', (event, prompt: Prompt) => {
    if (trusted(event)) void client?.ask(prompt)
  })
  ipcMain.on('decide', (event, allow: boolean) => {
    if (trusted(event)) client?.decide(allow === true)
  })
  ipcMain.on('forget', (event, id: string) => {
    if (trusted(event) && client && !client.busy) void client.forget(id).catch(console.error)
  })
  ipcMain.on('stop', event => {
    if (trusted(event)) void client?.stop().catch(console.error)
  })
  ipcMain.handle('read-note', (event, note: Note) => {
    if (!trusted(event) || (note !== 'AGENTS.md' && note !== 'MEMORY.md')) return ''
    return client?.read(note) ?? ''
  })
  ipcMain.on('open-link', (event, url: string) => {
    if (!trusted(event) || !URL.canParse(url)) return
    const target = new URL(url)
    if (['https:', 'http:'].includes(target.protocol)) void shell.openExternal(target.href)
  })
  win.webContents.on('did-start-loading', shutdown)
  win.on('closed', shutdown)
  if (show) win.once('ready-to-show', () => win.show())
  void win.loadFile(entry)
  return win
}
