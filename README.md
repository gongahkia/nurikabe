# `Nurikabe`

<div align="center">
  <img src="./asset/nurikabe-cat.gif" width="20%" alt="A white cat with a black patch on its head, tilting its head in confusion">
  <p><strong>A personal AI copilot that floats over your screen, on macOS and Linux.</strong></p>
</div>

## Rationale

[`Cluely`](https://cluely.com) made the always-on-top AI overlay popular, and [`Pluely`](https://github.com/iamsrikanthnani/pluely) showed that it can be open source.

`Nurikabe` is my personal fork of Pluely. It keeps the overlay and changes what sits behind it:

- Bring your own model: an API key, or the [Claude Code](https://claude.com/claude-code), [Codex](https://github.com/openai/codex), [Gemini CLI](https://github.com/google-gemini/gemini-cli) or [OpenCode](https://opencode.ai) subscription you already pay for.
- Speech is transcribed on your computer with [Whisper](https://github.com/openai/whisper).
- Keys stay in the macOS Keychain or the Linux Secret Service, and chats are saved in a local SQLite database.
- No analytics, no accounts, no license server.

Nurikabe is a personal build. Windows is not supported, and some Pluely features (such as the invisible cursor and hiding the dock icon) only work on macOS.

## What it does

| Feature | What you get |
| --- | --- |
| 💬 **Ask from anywhere** | A small bar that stays above your other windows. Type, talk or attach a screenshot, and the answer appears right under your question. |
| 🧵 **Chats that continue** | Follow-up questions keep the earlier context. Start a new chat with the + button or Ctrl+K. Every chat is saved and searchable. |
| 🤖 **Use your subscription** | Pick Claude Code, Codex, Gemini CLI or OpenCode, and nurikabe runs it for you with its tools switched off or read-only. |
| 🔑 **Or bring an API key** | OpenAI, Anthropic, Gemini, Mistral, Groq, OpenRouter, Ollama and more, plus your own endpoints as curl templates. |
| 🎙️ **Hears your meeting** | Captures system audio or your microphone, detects speech, transcribes it locally and can answer automatically. |
| 📸 **Sees your screen** | Full-screen or region screenshots, attached to your question or sent straight away. |
| 📝 **Reusable prompts** | Save instructions once and insert them into any chat by typing `@`. |
| 🛟 **Nothing lost** | Drafts and recordings are recovered after a crash, without being sent automatically. |

## Using Nurikabe

You need [Node.js](https://nodejs.org), [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

### macOS

```sh
npm install
npm run build:mac        # builds and ad-hoc signs nurikabe.app (macOS 15 or newer)
zsh scripts/setup-whisper.sh
```

Then open `Open nurikabe.command`, or run `npm run tauri dev` while developing.

### Linux

```sh
npm install
npm run tauri dev
```

API keys are stored through the Secret Service, so a keyring such as GNOME Keyring or KWallet must be running. For local speech, install [uv](https://docs.astral.sh/uv/) and zsh, run `zsh scripts/setup-whisper.sh`, then press **Prepare & use local Whisper** in Setup.

### Everyday use

Open the dashboard and go to **Setup**. Pick a provider: a local CLI needs only a model name, and an API provider also needs a key. The connection is checked automatically.

| Action | macOS | Linux |
| --- | --- | --- |
| Show or hide the bar | ⌘\ | Ctrl+\ |
| Open the dashboard | ⇧⌘D | Ctrl+Shift+D |
| Take a screenshot | ⇧⌘S | Ctrl+Shift+S |
| Voice input | ⇧⌘A | Ctrl+Shift+A |
| Listen to system audio | ⇧⌘M | Ctrl+Shift+M |
| Focus the input | ⇧⌘I | Ctrl+Shift+I |
| New chat | ⌘K | Ctrl+K |

Every shortcut can be changed in **Settings → Shortcuts**.

## For the curious

- **How it works:** a [Tauri 2](https://v2.tauri.app) app. The React interface lives in [`src`](src) and the Rust side in [`src-tauri/src`](src-tauri/src): screen capture, system audio per platform, global shortcuts, key storage and the [agent CLI runner](src-tauri/src/cli_provider.rs).
- **How it's checked:** `npm test` runs the unit tests, and [`tests/ui-smoke.cjs`](tests/ui-smoke.cjs) drives the interface in Chrome (set `CHROME_PATH` on Linux). `cargo test` covers the Rust side.
- **Coming from huh or the older companion app:** [`scripts/migrate-legacy.py`](scripts/migrate-legacy.py) copies your chats and settings across on macOS.

## Reference

`Nurikabe` exists because of [Pluely](https://github.com/iamsrikanthnani/pluely) by [Srikanth Nani](https://github.com/iamsrikanthnani) and [TechyCSR](https://github.com/TechyCSR), itself an open-source take on [Cluely](https://cluely.com).

Any rough edges in nurikabe are entirely its own.

Provider icons are from [Lobe Icons](https://github.com/lobehub/lobe-icons), used under the [MIT License](src/assets/providers/LOBE-ICONS-LICENSE).

Nurikabe also stands on [Tauri](https://tauri.app), [React](https://react.dev), [Radix UI](https://www.radix-ui.com), [Tailwind CSS](https://tailwindcss.com) and [OpenAI Whisper](https://github.com/openai/whisper).

Licensed under GPL-3.0, as declared in `package.json`.
