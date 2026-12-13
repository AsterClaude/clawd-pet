# Changelog

All notable changes to Clawd Pet and its Claude Code plugins. Versions follow [Semantic Versioning](https://semver.org/). The app and the plugins share one version number.

## 0.5.0

### Added

- **Clawd ponders.** While a turn is running it now alternates between a thinking pose and typing on its laptop, starting with the thinking pose when you send a prompt.

### Changed

- **Popping letters instead of label boxes.** What Clawd is working on is no longer shown in a box: the text pops up above its head letter by letter, in bare outlined type that reads on light and dark windows. A command is typed out, in chunks if it is longer than the window, and repeats while Clawd types. File names, search terms and the like pop up once and stay.
- **Commands make more sense.** Setup like `cd` and `export`, comment lines and long folder paths are left out, and up to 80 characters of the command are shown instead of 40.
- **Clawd now keeps busy in every turn**, also in long ones: turns that start without a prompt (the pet launched mid-turn, work woken by a background task), and long stretches of thinking no longer make it stand idle. It gives up on a silent session after 10 minutes instead of 3.
- The laptop has been redrawn.

## 0.4.0

### Added

- **Clawd works along with you.** While Claude Code is working on a turn, Clawd pulls out a little laptop and types between tool calls, so long stretches of writing or thinking no longer look idle. Each session is tracked separately. The laptop goes away when the turn finishes, when Claude waits for you, or after 3 minutes with no activity, for example after you press Esc. Clawd still reacts when you poke it.
- **More work details.** Labels now also show the start of a command, the search pattern, the website or web query, a subagent's task, and the short name of other tools (including MCP tools).
- **Show work details** tray switch to hide all labels, for example while sharing your screen.
- Both plugins add a `UserPromptSubmit` hook that sends the new `busy` event.

### Changed

- Passwords, tokens and similar secrets in commands and queries are masked inside the hook, so they never reach the app.

## 0.3.0

### Added

- **Clawd climbs on its own.** Every minute or so it looks for a ledge a little above it, walks over, crouches and jumps up. When perched, it sometimes hops back down. Turn it off with **Jump up and down** in the tray menu.
- **clawd-pet-lite**, a hooks-only version of the plugin with no MCP tools, so it adds nothing to the model's context. Install either `clawd-pet` or `clawd-pet-lite`, not both.

### Changed

- The app identifier is now `io.github.asterclaude.clawd-pet`. Windows treats 0.3.0 and later as a separate app from 0.2.0 and earlier, so uninstall the old version first. Settings are kept.

## 0.2.0

### Added

- **Perch on ledges.** Drop or throw Clawd above a long bar or line in another window and it lands there and walks along it, riding along when the window moves. Turn it off with **Perch on ledges** in the tray menu. Ledge detection reads a narrow strip of screen pixels in memory only.
- **Toy box** on right-click: cookie, beach ball, bubbles, dance, follow mode and nap.
- Pouncing on a cursor held above its head, yawning before sleep, greetings at start-up and on the first wake-up of the day, getting dizzy when shaken, and getting full after too many cookies.
- The AI can also make Clawd juggle or blow bubbles.

### Fixed

- Dropping files onto Clawd works on Windows again. Dropped files go to the Recycle Bin.

## 0.1.0

First release.

- A pixel Clawd that lives on the bottom edge of the desktop: wanders, daydreams, stretches and sneezes, and reacts to clicks, petting, dragging and throwing.
- Drop files on it to smash them into the Recycle Bin.
- Claude Code plugin: Clawd acts out reading, writing, searching, browsing, running commands and waiting for approval, and the AI can make it speak or play a move.
