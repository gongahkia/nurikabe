#!/bin/zsh
set -euo pipefail
huh_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$huh_root"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="$huh_root/src-tauri/target"
# This fork uses CoreAudio process taps and targets macOS 15 or later.
export MACOSX_DEPLOYMENT_TARGET=15.0
npm run build
npm run tauri -- build --bundles app --config '{"build":{"beforeBuildCommand":""}}'
ditto "$CARGO_TARGET_DIR/release/bundle/macos/huh.app" "$huh_root/huh.app"
codesign --force --deep --sign - "$huh_root/huh.app"
printf '\nBuilt: %s\n' "$huh_root/huh.app"
