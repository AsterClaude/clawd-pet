# Protocol between the pet and the outside world

The desktop pet (`app/`) and the Claude Code plugin (`plugin/`) connect only through what is written here. To change the protocol, edit this document first, then update both sides.

## Finding the pet

On startup, the pet opens an HTTP service on a random port on `127.0.0.1` and writes `endpoint.json`:

| OS | Path |
| --- | --- |
| Windows | `%APPDATA%\clawd-pet\endpoint.json` |
| macOS | `~/Library/Application Support/clawd-pet/endpoint.json` |
| Linux | `$XDG_CONFIG_HOME/clawd-pet/endpoint.json`, or `~/.config/clawd-pet/endpoint.json` if unset |

```json
{ "v": 1, "port": 51234, "token": "32-character hex random string", "pid": 1234 }
```

When the pet exits normally, it deletes this file. If the file does not exist or the connection fails, the caller treats the pet as not running. The same applies when the process for `pid` no longer exists (a file left behind after a crash): the caller gives up silently, without reporting an error, retrying, or launching the pet.

## Interface

- `GET /health` → `200 ok`, no token required.
- `POST /event`, with header `Authorization: Bearer <token>`, `Content-Type: application/json`, and a body of at most 4 KB.
  - Success `204`; wrong token `401`; malformed or oversized body `400`.
  - The pet only receives and never returns data. Processing is asynchronous.

The caller's timeout is at most 500 ms.

## Events

Every event carries `"v": 1`. The pet truncates string fields (target to 60 characters, text to 80) and does not trust their content; it only displays them as text.

### tool: the AI is about to use a tool

```json
{ "v": 1, "kind": "tool", "action": "delete", "target": "old-notes.md", "tool": "Bash", "session": "a1b2c3" }
```

- `action` is normalized by the caller from the tool name and its arguments. Values:

  | action | Source | What the pet acts out |
  | --- | --- | --- |
  | `read` | Read, NotebookRead | Reads a book wearing glasses |
  | `write` | Edit, Write, MultiEdit, NotebookEdit | Writes with a feather quill |
  | `search` | Grep, Glob, ToolSearch | Searches with a magnifying glass |
  | `web` | WebFetch, WebSearch | Peers through a telescope |
  | `run` | Bash, PowerShell (non-delete) | Types on a tiny computer |
  | `delete` | File-deleting commands in Bash or PowerShell (rm, del, Remove-Item, rmdir, rd, git rm, unlink) | Conjures a small file showing its name, then smashes it with a hammer |
  | `agent` | Agent, Task | Summons a little helper |
  | `other` | Everything else (MCP tools, etc.) | Thinks it over |

- `target`: a short name for people to read. For file tools, the file name without its directory. For `delete`, the file name of the first path the command deletes. For `search`, the search term. For `web`, the domain or the search term. For `run`, the start of the command. Otherwise may be empty.
- `session`: the first 6 characters of the session id, used only to tell several sessions apart. May be empty.

**An AI-sourced `delete` is only a performance. The pet never touches any file.** Files are only deleted when the user drags them onto the pet by hand (see the app notes).

### fail: a tool call failed

```json
{ "v": 1, "kind": "fail", "tool": "Bash", "session": "a1b2c3" }
```

### notify: session state

```json
{ "v": 1, "kind": "notify", "type": "permission", "session": "a1b2c3" }
```

`type` values: `permission` (waiting for the user to approve), `idle` (the AI has stopped and is waiting for user input), `done` (the AI has finished this turn), `subagent_done`, `session_start`, `session_end`.

### say: make the pet show a speech bubble

```json
{ "v": 1, "kind": "say", "text": "All tests passed!" }
```

### emote: make the pet perform an action

```json
{ "v": 1, "kind": "emote", "move": "dance" }
```

`move` must be one of the names under "AI-triggerable actions" below. The pet ignores anything else.

## Action names

All actions live in `art/moves.js`. `node art/build.js` generates `app/ui/art.js` (`window.CLAWD_ART`).

- AI-triggerable actions: `wave` `hop` `dance` `think` `done` `pout` `star` `cookie` `sneeze` `butterfly` `umbrella` `sweep` `stretch` `sleep` `look` `juggle` `bubbles`
- Used by the pet itself: `idle` `walk` `pet` `ask` `carried` `fall` `land` `typing` `read` `write` `search` `web` `smash` `summon` `oops` `pounce` `shaken` `full` `yawn` `dizzy` `startle` `giggle`
- Only in the private flower version: `water` (not in the AI-triggerable list)

When an action is missing from `art.js`, the pet swaps in a similar one using the fallback table in `app/ui/pet.js`, without raising an error. Random wandering only picks from actions that art.js actually contains.

`art/build.js --flower` also generates `app/ui/art.local.js` (the private version with an aster flower on its head; ignored by `.gitignore`, not published). The front end loads `art.js` first. If `art.local.js` exists, it overrides `window.CLAWD_ART`.
