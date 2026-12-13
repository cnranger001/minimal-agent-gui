import { BrowserWindow, ipcMain, shell, dialog } from 'electron'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { copyFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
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
  ipcMain.handle('file-source', async (event, chat: string, id: string, source: string) => {
    if (!trusted(event) || !client || typeof source !== 'string') throw Error('Invalid source')
    return (await client.artifact(chat, id, undefined, source)).source
  })
  ipcMain.handle('artifact', async (event, chat: string, id: string, action: string, page?: number) => {
    if (!trusted(event) || !client || !['open', 'save', 'show', 'preview'].includes(action)) throw Error('Invalid action')
    if (action === 'preview') {
      if (!Number.isInteger(page)) throw Error('Invalid page')
      const { png } = await client.artifact(chat, id, page)
      if (!png?.startsWith('iVBORw0KGgo')) throw Error('Invalid preview')
      return 'data:image/png;base64,' + png
    }
    const { path, sessionId } = await client.artifact(chat, id)
    const root = await realpath(process.env.MINIMAL_AGENT_ARTIFACTS || join(homedir(), 'MinimalAgentWorkspace'))
    const file = await realpath(path || '')
    const suffix = extname(file).toLowerCase()
    if (dirname(file) !== join(root, sessionId, 'exports', id) || !['.html', '.zip', '.pptx'].includes(suffix)
        || !(await stat(file)).isFile()) throw Error('Invalid export')
    if (action === 'show') shell.showItemInFolder(file)
    if (action === 'open') {
      const choice = await dialog.showMessageBox(win, {
        type: 'question', message: 'Open ' + basename(file) + ' outside Minimal Agent?',
        detail: 'Generated files may contain active content or external links. Open only if you trust the file.',
        buttons: ['Cancel', 'Open'], defaultId: 0, cancelId: 0,
      })
      if (choice.response === 1) {
        const error = await shell.openPath(file)
        if (error) throw Error(error)
      }
    }
    if (action === 'save') {
      const result = await dialog.showSaveDialog(win, {
        defaultPath: basename(file), filters: [{ name: 'Generated file', extensions: [suffix.slice(1)] }],
      })
      if (!result.canceled && result.filePath) {
        if (extname(result.filePath).toLowerCase() !== suffix) throw Error('Keep the original file type')
        await copyFile(file, result.filePath)
        return 'Saved'
      }
    }
    return ''
  })
  ipcMain.handle('read-note', (event, note: Note) => {
    if (!trusted(event) || (note !== 'AGENTS.md' && note !== 'MEMORY.md')) return { text: '' }
    return client?.read(note) ?? { text: '' }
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
