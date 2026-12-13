import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

// Change the launcher independently of the project passed to ACP session/new.
const defaultHome = process.env.MINIMAL_AGENT_COMMAND ? process.cwd() : join(__dirname, '..', '..', 'minimal-agent')
const home = resolve(process.env.MINIMAL_AGENT_HOME || defaultHome)
export const workspace = resolve(process.env.MINIMAL_AGENT_WORKSPACE || home)

export function launchAgent() {
  const venv = join(home, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const executable = process.env.MINIMAL_AGENT_COMMAND || process.env.MINIMAL_AGENT_PYTHON ||
    (existsSync(venv) ? venv : 'python')
  const args = process.env.MINIMAL_AGENT_COMMAND
    ? JSON.parse(process.env.MINIMAL_AGENT_ARGS || '[]') as string[]
    : ['-B', '-X', 'utf8', '-m', 'agent.acp_server']
  return spawn(executable, args, { cwd: home, windowsHide: true, stdio: 'pipe' })
}
