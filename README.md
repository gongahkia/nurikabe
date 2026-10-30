# huh

A personal desktop AI assistant with local Whisper transcription and your own AI providers. Built with React, TypeScript, Rust, and Tauri.

- Floating assistant and a chat workspace with SQLite history.
- Microphone input, system audio, and screenshot attachments.
- Local Whisper transcription, with Tiny and Base models.
- Multiple AI providers and custom endpoints.
- macOS Keychain storage for keys saved through Setup.
- General and coding prompts, with configurable shortcuts.

## Run

On the configured Mac, open **huh.app** or double-click **Open huh.command**. The application bundle and Python environment are local build artifacts and are not stored in Git.

In **Setup**, select your AI provider, enter a model ID available to your account, save your API key, and test the connection. Then prepare local Whisper and open Chats. Grant macOS microphone, screen, or system-audio permissions when using those features.

Audio is transcribed on your Mac. Transcripts, typed questions, and attached screenshots are sent to your selected AI provider when you request a response. The advanced provider editor retains local settings storage; use Setup for Keychain-backed API keys.

## Build on macOS

Requirements: macOS 15+, Node/npm, Rust, Apple's Command Line Tools, and [uv](https://docs.astral.sh/uv/). This configuration has been tested on an Intel Mac. Full Xcode is not required.

```sh
git clone https://github.com/gongahkia/huh.git
cd huh
npm ci
npm run setup:whisper
npm run build:mac
```

The build script creates a release bundle at `src-tauri/target/release/bundle/macos/huh.app`, copies it to `huh.app` in this folder, and signs it locally. This does not produce an Apple-notarized distribution release.

Whisper uses a separate `.venv` with pinned Python 3.11 and Intel-compatible PyTorch packages. Its models and configuration live in `~/Library/Application Support/com.gongahkia.huh`. If you move the project, rerun `npm run setup:whisper` to update the Python path.

For development:

```sh
PATH="$HOME/.cargo/bin:$PATH" npm run tauri dev
```

To migrate from the earlier local Companion build, close both apps and run `python3 scripts/migrate-companion.py`, followed by `npm run setup:whisper`. Migration preserves the original data. Existing Keychain references remain readable.

## Verify

```sh
npm test
PATH="$HOME/.cargo/bin:$PATH" cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run build
.venv/bin/python scripts/benchmark-whisper.py
```

The UI regression suite requires Chrome and a preview server on port 1420:

```sh
npm run preview -- --host 127.0.0.1 --port 1420
# In another terminal:
node tests/ui-smoke.cjs
```

UI tests mock desktop IPC and provider responses. The separate native smoke harness checks the real Tauri bridge, Keychain, SQLite rollback, local Whisper, device enumeration, and streaming against `tests/native-fixture.cjs`. It requires `VITE_NATIVE_SMOKE=1` at frontend build time and explicit `HUH_SMOKE_REPORT` and `HUH_SMOKE_AUDIO` environment variables at runtime. It is disabled during normal use and in release builds.

The local development build has been exercised on this machine. Real cloud-model responses require your own API key; live microphone and system-audio capture require OS permissions. CPU transcription speed depends on the model, clip, and machine load.

## Origins and licensing

huh is derived from [Pluely](https://github.com/iamsrikanthnani/pluely), with the local Whisper worker and coding prompt adapted from [OpenCluely](https://github.com/TechyCSR/OpenCluely). The personal fork adds guided setup, native credential storage, explicit stream errors, atomic chat writes, ordered audio processing, and a Command Line Tools build path for the native audio bridge.

The project retains the GPL-3.0 license from Pluely. See [NOTICE.md](NOTICE.md) and [licenses](licenses/) for upstream credits and third-party license texts.
