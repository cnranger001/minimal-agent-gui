# Minimal Agent GUI

An independent Electron and TypeScript client for [Agent Client Protocol v1](https://agentclientprotocol.com/protocol/v1/prompt-turn). The app launches a local ACP process over standard input and output. The agent manages its own model, tools, approval requests and memory.

## Inspect generated files

Start Docker Desktop. Build the agent's worker image once from the sibling Python project with
`docker build -t minimal-agent-artifacts:1 -f sandbox/Dockerfile sandbox`.

Ask the agent to create and export a PowerPoint deck or responsive HTML page.
Expand each tool row to see its actual input, output, duration and the token
counts for the requesting model turn. Several tools can share one model turn.
The **run_code** row shows the complete Python script and changes from the previous version.
Results, code and data in the trace remain visible in this chat until the window closes.

Click **Files** or **Preview** on a file card to inspect a version. Switch between
**Preview**, **Python**, **Source** (web files up to 5 MB), **Changes** and **Review**. Use the arrows to inspect each
slide or switch between desktop and mobile. Electron displays rendered PNGs.
**Open** asks before launching the system application. **Save as** copies the file.
**Show in folder** reveals the local export. Files remain in
`%USERPROFILE%\MinimalAgentWorkspace` after a chat ends. Use `MINIMAL_AGENT_ARTIFACTS`
to choose a different absolute location for both the GUI and agent.

Workspace settings include **Visual review for this chat**. Structural checks run by
default. Gemma requires an image-capable local server. Selecting Gemini sends PNG
previews to Google and may incur charges. The agent reports failed visual checks
and keeps the selected provider. Review results return to the chat model.

Run `npm.cmd test` for a local simulation, or set `$env:AGENT_REAL_DOCKER='1'` to
exercise the real worker during the Electron test. Both use scripted chat responses.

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

Launching the GUI initializes ACP and creates a session. Model calls start with a prompt. Click the model name beside Send to choose a model for this chat.

| Chat model | Setup |
| --- | --- |
| DeepSeek Flash (default) | Set `OPENAI_API_KEY` to the Tencent TokenHub secret. |
| Gemma 4 | Run Gemma 4 E4B in llama-server on `127.0.0.1:8086`. Set `GEMMA_PORT` for another local port. |
| Gemini 4 Carbon | Set `GEMINI_API_KEY` to a [Google AI Studio key](https://aistudio.google.com/apikey). |

[Gemini 4 Carbon](https://ai.google.dev/gemini-api/docs/pricing#gemini-4-carbon) requires a project with paid API access. Open **Edit environment variables for your account** in Windows, add `GEMINI_API_KEY` under **User variables**, and paste the key as its value. Restart the GUI and the terminal or VS Code instance that launches it. Choose **Gemini 4 Carbon** next to Send. The Python agent uses Google's streaming API directly.

All models choose from the same tools. Click **Tools** to see both searches. Expand a search in the transcript to see which service ran and the sources it returned.

- `web_search_bing` sends the query to Bing RSS using curl. It requires no key.
- `web_search_deepseek` sends the query to Tencent TokenHub using a separate DeepSeek Flash request. It can consume paid model tokens even in a Gemma or Gemini chat. Set `TOKENHUB_API_KEY` for a dedicated search key or reuse the default Tencent chat key. If authentication fails, the model can still choose Bing.

You can change models between replies. Each chat remembers its selection until the window closes. The next message sends that conversation's history, including tool results, to the chosen model. Start a new chat before switching to DeepSeek or Gemini if the earlier conversation should stay local. Workspace instructions and saved notes apply to all models. Gemma inference needs no key. Both search tools use the internet. Removing a model from the picker leaves both tools available.

## Try it

1. Ask `Use calc to multiply 19 by 6.` Expand the tool result. Follow up with `Now add 5.`
2. Use **Ctrl+N** to start a separate conversation. **Ctrl+K** searches chats in the window. **Ctrl+B** toggles the sidebar.
3. Press **Enter** to send and **Shift+Enter** for a new line. Use **Workspace settings** at the bottom of the sidebar to change the send shortcut. A starter fills the input for you to edit.
4. Use **Stop** or **Esc** while streaming to cancel that prompt. Earlier exchanges and other chats stay available. Completed file changes remain saved.
5. Open **Memory** or **Instructions** to inspect the files for this workspace. Ask the agent to propose an instruction change and review the full text. Cancel or Esc declines the edit.

One prompt runs at a time in the window. Conversations are held in memory for this connection. Closing, reloading or losing the agent process ends those sessions. The Python agent keeps its saved Markdown across sessions.

## Follow a memory decision

Expand **Memory trace** under an answer, then open any row to inspect the timestamp, elapsed time, input and output. Each trace belongs to one message and continues to update when you switch chats.

- **MemoryStore.get_index** shows the topic names and descriptions passed to the chat model. The model chooses a key with **memory_read**. **MemoryStore.read** shows the value returned after the date filter.
- **MemoryManager.review** shows the user message, proposed tool writes and final decisions. The review runs after the reply and can finish after the Send button becomes available.
- **MemoryExtractor.extract** shows the extra model request, prompt, topic names, returned candidates and token counts where available. Only the latest direct message and topic names accompany the extraction instructions.
- **MemoryManager.validate** identifies each candidate's source and shows why it was accepted, rejected or left unchanged. A Python rule can catch an explicit learning goal or programming preference even if the model returns an empty list.
- **MemoryStore.write** shows the new version and validity interval. **MemoryStore.expire** ends a version while retaining it. **MemoryStore.delete** permanently removes every saved version of a topic.

Use **Memory → Memory extractor for this chat** to choose **Same as chat** (default), a specific model, or **Proposals only**. Automatic review can add one billable request per successful message. Choosing a cloud extractor sends the message and topic names to that provider even in a local chat. Switching the chat to Gemma resets a cloud extractor to **Same as chat**. **Proposals only** validates chat tool proposals with no extra model call. New chats start with the default.

Try `My goal is to learn agent design, preferably in Python. How can you help?` and wait for the review. Repeat the prompt to see unchanged facts, then try `I now prefer TypeScript.` and `Forget my programming language.` The learning goal should remain. Type `/dream` for local duplicate cleanup. Conflicting topics are kept for inspection.

### View memory over time

Open **Memory** in the sidebar. **Active memories** shows the versions in effect now. **Memory history** shows previous, retracted and scheduled versions. Expand **Source** for the original quote, or hover over a date for the stored timestamp. Legacy topics use the file's modification time as an estimate. Times shown in the panel are local.

| Try this in chat | Result |
| --- | --- |
| I prefer Python until 2090-01-01. | Set an exclusive end at local midnight on that date. |
| I now prefer TypeScript. | End the Python version and start TypeScript at the same instant. |
| What programming language did I prefer last week? | Look up the value seven days ago. |
| Show my programming language history. | Recall saved versions with dates. |
| I no longer prefer TypeScript. | Expire the current preference and keep earlier versions. |
| Forget my programming language. | Permanently remove the topic and its history from the saved notes. |

Reopen the panel to refresh the clock after a scheduled transition. Forgetting a topic leaves existing conversation text and traces in the current window. Start a new chat to avoid reusing that context.

Traces live in the window. Do not enter secrets. The GUI displays user text and saved notes, and the agent masks common credential patterns. Separate memory calls do not count toward the answer's model loops or usage.

## Read the measurements

After a reply finishes, the prompt shows prefill time, speed and tokens. Under the answer, the first row shows decode time, speed and tokens, total response time and loop count. The second shows input, output, cached, reasoning and total tokens. Hover over a value for its definition.

- A loop is one main-agent model call. The tool call and its follow-up usually take two loops. Separate calls inside tools and child agents are excluded from the token totals.
- Input includes cache reads. Output includes reasoning when reported. Total is input plus output.
- Response time runs from Send to completion, including tools and permission dialogs.
- `≈` marks estimates. Without server timings, prefill uses time to first output and decode uses first to last output, including network effects. Gemma can estimate reasoning with its local tokenizer.
- `—` means the measurement was unavailable. For example, a single streamed chunk gives no decode interval.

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

The client sends `initialize`, then `session/new`. It maps local chat IDs to agent-issued session IDs. The picker reads model choices from `configOptions`. When the choice changes, the client waits for `session/set_config_option` to confirm the model before sending the next `session/prompt`. The agent streams `session/update` notifications for text and tools. Approval uses `session/request_permission`, and Stop sends `session/cancel`. Removing a conversation calls `session/delete` when supported.

Minimal Agent advertises `minimal-agent/memoryTrace` in ACP capabilities. The GUI adds a unique `minimal-agent/exchange` to the prompt's text block. It routes `session/update` notifications carrying `minimal-agent/memory` metadata by session ID and exchange ID, including after a prompt returns. The session option `memory_model` selects a reviewer independently of the chat model.

The client implements text chat with one-time permission decisions. It does not implement ACP terminal access, client filesystem access, login flows, or session loading. Minimal Agent advertises the optional read-only `_minimal-agent/read_note` extension and returns the model and tool list as session metadata. The GUI hides unavailable panels when connected to another agent.

## Tests

```powershell
npm.cmd run test:client
npm.cmd test
```

The first command runs an independent ACP peer using Node alone. The full suite also starts a hidden Electron window, the sibling Python agent and two local streaming model simulators. It uses a dummy API key and a disposable workspace.
