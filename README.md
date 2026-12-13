# Clawd Pet

<p align="center"><img src="docs/media/hero.gif" width="616" alt="Clawd walking, waving, hopping, getting head pats, giggling and eating a cookie"></p>

A tiny pixel Clawd that lives on the bottom edge of your desktop. It wanders around, daydreams, stretches and sneezes, and if you drop it above a bar or line in another window, it perches there and walks along it. Poke it, pick it up, throw it across the screen, or drop a file you don't need on it and it will pull out a little hammer and smash the file into the Recycle Bin.

<p align="center"><img src="docs/media/smash.gif" width="244" alt="Clawd smashing a file with a toy hammer"></p>

With the optional Claude Code plugin it also works alongside the AI: it puts on glasses when the AI reads files, types away while code is being written, searches with a magnifying glass, ponders and works along on a laptop of its own while a turn is running, raises its hand when your approval is needed, and can juggle or blow bubbles when the AI wants it to.

<p align="center">
  <img src="docs/media/ai-read.gif" width="212" alt="Reading with glasses">
  <img src="docs/media/ai-typing.gif" width="212" alt="Typing on a laptop">
  <img src="docs/media/ai-search.gif" width="212" alt="Searching with a magnifying glass">
</p>

> **About the character.** Clawd is the official Claude Code mascot designed by Anthropic, and the character belongs to Anthropic. This is an **unofficial, non-commercial fan project** made by someone who just finds Clawd adorable. It is not affiliated with or endorsed by Anthropic. Every animation frame was hand-drawn from scratch in the same pixel style; no official assets are included. If Anthropic would rather it not exist, it will be taken down right away.

## Playing with it

| You | It |
|---|---|
| Click | Waves, or does a happy hop |
| Triple-click | Stomps in a huff |
| Double-click | Follows your cursor for a while |
| Press and hold | Giggles and wiggles |
| Rub the cursor back and forth over it | Gets head pats, little hearts pop out |
| Drag | Gets carried, legs kicking |
| Shake it hard side to side while carrying it | Gets dizzy when it lands, however gently |
| Throw | Floats down under an umbrella; throw too hard and it gets dizzy |
| Grab it mid-air | Caught! |
| Hold the cursor still just above its head | Pounces to catch it (at most once every 30 seconds) |
| Move the cursor close | Its eyes follow you |
| Leave it alone for a while | Yawns, then dozes off; come close or click to startle it awake |
| Right-click it | Opens the toy box (see below) |
| Drop files on it | Smashes them into the Recycle Bin (Recycle Bin only; click it before the hammer lands to cancel) |

<p align="center">
  <img src="docs/media/sleep.gif" width="228" alt="Dozing off, then startled awake">
  <img src="docs/media/dizzy.gif" width="216" alt="Dizzy after a hard landing">
</p>

### The toy box

Right-click Clawd to open a small menu of things to do with it:

- **Feed a cookie.** Feed it four cookies within two minutes and it gets too full to eat for a while.
- **Juggle** a beach ball off its head.
- **Blow bubbles.**
- **Dance.**
- **Follow me** for about ten seconds.
- **Nap time.** It yawns and falls asleep, even if the cursor is close.

The toy box only opens while Clawd is on its own: not while you are carrying it, while it is in the air, or while it is smashing a file.

When the app starts, Clawd says hello. Its greeting depends on the time of day, and on the first wake-up of each new day it says hello again. Late at night it asks if you are still up.

The tray menu lets you change the size (2× / 3× / 4×), turn on quiet mode (no AI reactions), turn perching on ledges on or off, turn its own jumping up and down on or off, show or hide the popping text (see below), and quit.

When the plugin is running, the pet shows what the AI is working on as bare text that pops up letter by letter: the command being typed (setup like `cd` and long folder paths are left out) appears above its head, and the file name for reading and writing, the search term, the site, the subagent's task or the tool's name appears next to its props. Text that doesn't fit the window plays in several chunks. Commands are masked before they leave the hook: long token-like strings and the values after `--token`, `-p`, `password=`, `Authorization:` and similar become `…`. If your screen is shared, uncheck **Show work details** in the tray menu and no text is shown at all.

## Perching on ledges

Clawd also treats long horizontal bars and lines in your other windows as ledges: a toolbar, the top of a text box, a divider line. Pick Clawd up and drop or throw it above one, and it lands there and walks along it. Text doesn't count, and neither does the underside of a box. If you move the window, it rides along. Now and then it walks off the end and drops down. It also gets around on its own: every minute or so, if there is a ledge a short jump above it, it walks underneath, crouches and jumps up; and while perched it sometimes walks to an end and hops down on purpose. When the ledge goes away, it falls and lands on the next ledge below, or on the bottom edge of the screen if there is none.

Perching is on by default. To turn it off, uncheck **Perch on ledges** in the tray menu; Clawd then stays on the bottom edge of the screen. Its own jumping has a separate **Jump up and down** switch right below it (greyed out while perching is off).

**Privacy.** To find ledges, the app reads a narrow strip of screen pixels around Clawd's feet, a few times a second while it is perching or falling, plus one read of the area just above it every now and then when it considers jumping up. The strip is processed in memory and dropped right away. Nothing is saved, and nothing is sent anywhere. Turning off **Perch on ledges** stops the reading completely.

## Install

### The pet

Download the Windows installer (`.msi` or `-setup.exe`) from [Releases](https://github.com/AsterClaude/clawd-pet/releases). It needs WebView2, which ships with Windows 10/11. What changed in each version: [CHANGELOG.md](CHANGELOG.md).

### Claude Code plugin (optional)

Add the marketplace once, then install one of the two variants:

```
claude plugin marketplace add AsterClaude/clawd-pet
claude plugin install clawd-pet@clawd-pet        # full: acts out tool calls, plus pet_say / pet_emote for the AI
claude plugin install clawd-pet-lite@clawd-pet   # lite: acts out tool calls only, no MCP tools, no context cost
```

Install one variant, not both: each would send every event to the pet, so it would react twice.

The plugin only talks to a pet running on this machine (`127.0.0.1`); if the pet isn't running it does nothing. When the AI deletes files the pet only acts it out — it never deletes anything on the AI's behalf. See [plugin/README.md](plugin/README.md) for details and [docs/PROTOCOL.md](docs/PROTOCOL.md) for the protocol.

## Build from source

Requires Node.js 18+, Rust (stable) and the Tauri v2 prerequisites for your platform (on Windows, the MSVC build tools).

```
node art/build.js          # bake art/moves.js into app/ui/art.js
cd app
npm install
npx tauri build
```

For a public release build, run `npm run release` from `app/` instead of `npx tauri build`. It produces the same installer, but first rewrites local paths (your user folder, the Cargo and Rustup caches, the source folder) to neutral names, and fails if any of them is still in the exe.

Preview animations: `node art/sheet.js out.png idle:0,10,20 smash:all`. Regenerate the README GIFs: `cd art && npm install && node gif.js`.

## Layout

- `art/` — animation source. Each move is a small piece of JS that paints pixels; `build.js` bakes them into frame data.
- `app/` — the pet itself (Tauri v2, Rust + plain JS).
- `plugin/` — the Claude Code plugin (hooks plus a zero-dependency MCP server).
- `plugin-lite/` — the hooks-only variant of the plugin. Its hook scripts are copies of `plugin/`, made by `scripts/sync-lite.js`.
- `docs/PROTOCOL.md` — the local HTTP protocol between the plugin and the pet.

## License

The code and animation frames are released into the public domain under the [Unlicense](LICENSE). The Clawd character itself is not covered; it belongs to Anthropic.

---

## 中文简介

一只住在桌面底边的 Clawd 像素小螃蟹：会自己溜达、发呆、伸懒腰，把它放到别的窗口的横条或横线上方，它会站上去走一走；可以戳它、拎它、把它甩出去，右键还能打开玩具箱（喂饼干、顶球、吹泡泡、跳舞、跟我走、哄睡）；把不要的文件拖到它身上，它会抡锤砸进回收站。装上 Claude Code 插件，它会跟着 AI 一起演：看书、敲电脑、拿放大镜找东西、举手等你批准。

Clawd 是 Anthropic 为 Claude Code 设计的官方吉祥物，形象归 Anthropic 所有。本项目是喜欢 Clawd 的人做的非官方同人，与 Anthropic 无关、不商用，动画全部重新手绘，不含官方素材。代码和动画帧以 Unlicense 放进公有领域，Clawd 角色本身除外。界面跟随系统语言，中文系统下显示中文。

「站到横条上」（托盘菜单，默认开启）让它能站上其他窗口里的横条和横线，比如工具栏、输入框顶边、分隔线；文字和方块的底边不算。为此它会定时读取脚边一条很窄的屏幕像素，只在内存里处理，不保存、不发送；关掉它就不再读取。
