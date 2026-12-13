import { app } from 'electron'
import { createWindow } from './main'

app.whenReady().then(() => createWindow())
app.on('window-all-closed', () => app.quit())
