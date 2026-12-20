#!/bin/zsh
set -euo pipefail
nurikabe_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$nurikabe_root"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="$nurikabe_root/src-tauri/target"
# This fork uses CoreAudio process taps and targets macOS 15 or later.
export MACOSX_DEPLOYMENT_TARGET=15.0
npm run build
npm run tauri -- build --bundles app --config '{"build":{"beforeBuildCommand":""}}'
ditto "$CARGO_TARGET_DIR/release/bundle/macos/nurikabe.app" "$nurikabe_root/nurikabe.app"
codesign --force --deep --sign - "$nurikabe_root/nurikabe.app"
printf '\nBuilt: %s\n' "$nurikabe_root/nurikabe.app"
