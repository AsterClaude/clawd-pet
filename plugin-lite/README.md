# clawd-pet-lite

The hooks-only variant of the Clawd pet plugin. Clawd acts out what Claude Code is doing, the same as the full plugin: reading, editing, searching, browsing, running commands, deleting files, dispatching subagents (with the file, command, search term or site popping up as little letters; likely secrets are masked in the hook, and the pet's tray menu can hide them all), working through a turn (it ponders and works on a laptop while it runs), waiting for your approval, waiting for input, turn finished, and session start and end.

It does not register an MCP server. The AI gets no `pet_say` or `pet_emote` tools and no instructions for them, so it costs no context tokens. The AI cannot make Clawd speak or emote on purpose; only the tool and session acts happen.

## Install

```
/plugin marketplace add AsterClaude/clawd-pet
/plugin install clawd-pet-lite@clawd-pet
```

## Don't install it together with clawd-pet

Install either `clawd-pet` or `clawd-pet-lite`, not both. Both register the same hooks, so every event would reach the pet twice. To switch, uninstall the other one first.

## Otherwise the same

- The pet must be running. If it isn't, nothing is sent and nothing errors.
- Events go to `127.0.0.1` only. Only tool names and short labels are sent, never file contents or conversation text. See `plugin/README.md` in the repository for the full privacy notes.
- When the AI deletes files the pet only acts it out; it never deletes anything on the AI's behalf.
