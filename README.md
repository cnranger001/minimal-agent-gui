# Minimal Agent GUI

An independent Electron and TypeScript client for [Agent Client Protocol v1](https://agentclientprotocol.com/protocol/v1/prompt-turn). The app launches a local ACP process over standard input and output. The agent manages its own model, tools, approval requests and memory.

## Run on Windows

Open the **Minimal Agent GUI** folder in VS Code and press **F5**, or run the following in PowerShell from this directory.

```powershell
npm.cmd start
```

On a fresh checkout, use Node.js 22.12 or newer and run `npm.cmd ci` once. The first launch may download the Electron binary.

The default launcher looks for the sibling `minimal-agent` project and its Python virtual environment. For a fresh Python setup, run these commands from that project.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[acp]"
```

Set the Tencent TokenHub secret in the agent's `OPENAI_API_KEY` environment variable. The Python agent uses the same DeepSeek model and server search as the CLI. Launching the GUI initializes ACP and creates a session. Model calls start with a prompt.

## Try it

1. Ask `Use calc to multiply 19 by 6.` Expand the tool result. Follow up with `Now add 5.`
2. Use **Ctrl+N** to start a separate conversation. **Ctrl+K** searches chats in the window. **Ctrl+B** toggles the sidebar.
3. Press **Enter** to send and **Shift+Enter** for a new line. Click the model name to change the send shortcut. A starter fills the input for you to edit.
4. Use **Stop** or **Esc** while streaming to cancel that prompt. Earlier exchanges and other chats stay available. Completed file changes remain saved.
5. Open **Memory** or **Instructions** to inspect the files for this workspace. Ask the agent to propose an instruction change and review the full text. Cancel or Esc declines the edit.

One prompt runs at a time in the window. Conversations are held in memory for this connection. Closing, reloading or losing the agent process ends those sessions. The Python agent keeps its saved Markdown across sessions.

## Change the launcher

`src/launch.ts` contains all process startup details. These optional environment variables let the projects move independently.

| Variable | Purpose |
| --- | --- |
| `MINIMAL_AGENT_HOME` | Folder where the agent runs. Defaults to the adjacent Python project, or the current directory with a custom command. |
| `MINIMAL_AGENT_WORKSPACE` | Absolute project folder sent in ACP `session/new`. Defaults to the agent home. |
| `MINIMAL_AGENT_PYTHON` | Python executable override for the default module launcher. |
| `MINIMAL_AGENT_COMMAND` | Executable for another trusted stdio ACP agent. The child inherits your environment. |
| `MINIMAL_AGENT_ARGS` | JSON array of arguments for the custom executable. Defaults to an empty array. |

For example, after installing the Python project with its ACP extra, the following uses the installed console entry point.

```powershell
$env:MINIMAL_AGENT_HOME = 'C:\baidunetdiskdownload\minimal-agent'
$env:MINIMAL_AGENT_COMMAND = Join-Path $env:MINIMAL_AGENT_HOME '.venv\Scripts\minimal-agent-acp.exe'
npm.cmd start
```

## Follow a request

| File | Responsibility |
| --- | --- |
| `src/renderer.ts` and `ui/` | Collect the prompt, render sanitized Markdown, display tool activity and show approval dialogs. |
| `src/preload.ts` and `src/protocol.ts` | Define a narrow API for communication inside Electron. |
| `src/main.ts` | Own the window and pass its actions to the ACP client. |
| `src/acp.ts` | Use the official TypeScript ACP SDK to exchange JSON-RPC messages over stdio. |
| `src/launch.ts` | Start the configured agent process with no shell. |

The client sends `initialize`, then `session/new`. It maps local chat IDs to agent-issued session IDs. It sends only the new text in `session/prompt`. The agent streams `session/update` notifications for text and tools. Approval uses `session/request_permission`, and Stop sends `session/cancel`. Removing a conversation calls `session/delete` when supported.

The client implements text chat with one-time permission decisions. It does not implement ACP terminal access, client filesystem access, login flows, or session loading. Minimal Agent advertises the optional read-only `_minimal-agent/read_note` extension and returns the model and tool list as session metadata. The GUI hides unavailable panels when connected to another agent.

## Tests

```powershell
npm.cmd run test:client
npm.cmd test
```

The first command runs an independent ACP peer using Node alone. The full suite also starts a hidden Electron window, the sibling Python agent and a local streaming model simulator. It uses a dummy API key and a disposable workspace.
