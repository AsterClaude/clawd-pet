# clawd-pet plugin

Makes the desktop pet act out what Claude Code is doing, and gives the AI two tools: speak and emote.

## Install

```
/plugin marketplace add AsterClaude/clawd-pet
/plugin install clawd-pet@clawd-pet
```

## What it does

- Tool calls: reading, editing, searching, browsing, running commands, deleting files and dispatching subagents each get their own little act.
- Session state: waiting for your approval, waiting for input, turn finished, subagent finished, session start and end.
- Two MCP tools: `pet_say` pops up a speech bubble, `pet_emote` plays a move. The AI uses them only occasionally, never to spam.

## The pet must be running

The plugin only sends events to a pet that is already running. If it isn't, nothing is sent, nothing errors, and the plugin never launches the pet for you.

## Privacy

- Events go to `127.0.0.1` only, never over the network.
- Only tool names and short labels are sent: file names, search terms, a URL's domain, the start of a command (at most 40 characters), subagent descriptions. Never file contents or conversation text.
- When the AI deletes files the pet only acts it out; it never deletes anything on the AI's behalf.

## Local tests

From the repository root:

```
node plugin/test/run.js
```
