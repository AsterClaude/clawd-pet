# Clawd Pet

<p align="center"><img src="docs/media/hero.gif" width="616" alt="Clawd walking, waving, hopping, getting head pats, giggling and eating a cookie"></p>

A tiny pixel Clawd that lives on the bottom edge of your desktop. It wanders around, daydreams, stretches and sneezes. Poke it, pick it up, throw it across the screen, or drop a file you don't need on it and it will pull out a little hammer and smash the file into the Recycle Bin.

<p align="center"><img src="docs/media/smash.gif" width="244" alt="Clawd smashing a file with a toy hammer"></p>

With the optional Claude Code plugin it also works alongside the AI: it puts on glasses when the AI reads files, types away while code is being written, searches with a magnifying glass, and raises its hand when your approval is needed.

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
| Throw | Floats down under an umbrella; throw too hard and it gets dizzy |
| Grab it mid-air | Caught! |
| Move the cursor close | Its eyes follow you |
| Leave it alone for a while | Dozes off; come close or click to startle it awake |
| Drop files on it | Smashes them into the Recycle Bin (Recycle Bin only; click it before the hammer lands to cancel) |

<p align="center">
  <img src="docs/media/sleep.gif" width="228" alt="Dozing off, then startled awake">
  <img src="docs/media/dizzy.gif" width="216" alt="Dizzy after a hard landing">
</p>

The tray menu lets you change the size (2× / 3× / 4×), turn on quiet mode (no AI reactions), and quit.

## Install

### The pet

Download the Windows installer (`.msi` or `-setup.exe`) from [Releases](https://github.com/AsterClaude/clawd-pet/releases). It needs WebView2, which ships with Windows 10/11.

### Claude Code plugin (optional)

```
/plugin marketplace add AsterClaude/clawd-pet
/plugin install clawd-pet@clawd-pet
```

The plugin only talks to a pet running on this machine (`127.0.0.1`); if the pet isn't running it does nothing. When the AI deletes files the pet only acts it out — it never deletes anything on the AI's behalf. See [plugin/README.md](plugin/README.md) for details and [docs/PROTOCOL.md](docs/PROTOCOL.md) for the protocol.

## Build from source

Requires Node.js 18+, Rust (stable) and the Tauri v2 prerequisites for your platform (on Windows, the MSVC build tools).

```
node art/build.js          # bake art/moves.js into app/ui/art.js
cd app
npm install
npx tauri build
```

Preview animations: `node art/sheet.js out.png idle:0,10,20 smash:all`. Regenerate the README GIFs: `cd art && npm install && node gif.js`.

## Layout

- `art/` — animation source. Each move is a small piece of JS that paints pixels; `build.js` bakes them into frame data.
- `app/` — the pet itself (Tauri v2, Rust + plain JS).
- `plugin/` — the Claude Code plugin (hooks plus a zero-dependency MCP server).
- `docs/PROTOCOL.md` — the local HTTP protocol between the plugin and the pet.

## License

The code and animation frames are released into the public domain under the [Unlicense](LICENSE). The Clawd character itself is not covered; it belongs to Anthropic.

---

## 中文简介

一只住在桌面底边的 Clawd 像素小螃蟹：会自己溜达、发呆、伸懒腰；可以戳它、拎它、把它甩出去；把不要的文件拖到它身上，它会抡锤砸进回收站。装上 Claude Code 插件，它会跟着 AI 一起演：看书、敲电脑、拿放大镜找东西、举手等你批准。

Clawd 是 Anthropic 为 Claude Code 设计的官方吉祥物，形象归 Anthropic 所有。本项目是喜欢 Clawd 的人做的非官方同人，与 Anthropic 无关、不商用，动画全部重新手绘，不含官方素材。代码和动画帧以 Unlicense 放进公有领域，Clawd 角色本身除外。界面跟随系统语言，中文系统下显示中文。
