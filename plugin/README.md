# clawd-pet plugin

Makes the desktop pet act out what Claude Code is doing, and gives the AI two tools: speak and emote.

## Install

```
/plugin marketplace add AsterClaude/clawd-pet
/plugin install clawd-pet@clawd-pet
```

## Lite variant

`clawd-pet-lite` (in the repository's `plugin-lite/` folder) has the same hooks, so Clawd acts out the same tool calls and session state, but no MCP server: no `pet_say` or `pet_emote`, and no tool definitions or instructions in the AI's context. Use it if you want the acts without the AI-controlled speech.

```
/plugin install clawd-pet-lite@clawd-pet
```

Install one or the other, not both. Both register the same hooks, so every event would reach the pet twice.

## What it does

- Tool calls: reading, editing, searching, browsing, running commands, deleting files and dispatching subagents each get their own little act, with little letters popping up for what it is working on (file name, the command, search term, site, task, tool name). Likely secrets in commands and queries are masked in the hook, before anything is sent. The pet's tray menu has a **Show work details** switch to hide all of it.
- Session state: your prompt sent (Clawd ponders and works alongside on a laptop while the turn runs, including turns that started without a prompt, such as background work), waiting for your approval, waiting for input, turn finished, subagent finished, session start and end.
- Two MCP tools: `pet_say` pops up a speech bubble, `pet_emote` plays a move. The AI uses them only occasionally, never to spam.

## The pet must be running

The plugin only sends events to a pet that is already running. If it isn't, nothing is sent, nothing errors, and the plugin never launches the pet for you.

## Privacy

- Events go to `127.0.0.1` only, never over the network.
- Only tool names and short labels are sent: file names, search terms, a URL's domain, a command (at most 80 characters, with leading `cd`/`export`-style setup skipped and absolute paths shortened to the file name), subagent descriptions. Never file contents or conversation text.
- When the AI deletes files the pet only acts it out; it never deletes anything on the AI's behalf.

## Local tests

From the repository root:

```
node plugin/test/run.js
```

`plugin-lite/` holds copies of `plugin/scripts/notify.js`, `plugin/lib/endpoint.js` and `plugin/hooks/hooks.json`, because an installed plugin can only use files inside its own folder. After changing any of those three, run `node scripts/sync-lite.js`; the test fails until the copies match.
