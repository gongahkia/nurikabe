# Attribution and changes

## Pluely

The desktop application is derived from Pluely by Srikanth Nani and contributors:
https://github.com/iamsrikanthnani/pluely

The root LICENSE retains Pluely's GPL-3.0 license text. The supplied source snapshot identified itself as version 0.1.9. huh modifies the product identity, personal setup, credential storage, streaming error handling, conversation transactions, local transcription, audio request ordering, and macOS build configuration. Unused hosted-service and subscription modules were removed from this fork.

## OpenCluely

The following files are adapted from OpenCluely by TechyCSR and contributors:
https://github.com/TechyCSR/OpenCluely

- `src-tauri/resources/whisper_worker.py`
- `src/config/presets/dsa.txt`

The worker is integrated with Tauri, defaults to a small CPU model, and limits CPU threads. The prompt is selectable through huh's setup flow. The supplied snapshot's package metadata declared ISC; the upstream repository's LICENSE retrieved on 2026-10-30 is Apache-2.0 and is preserved in `licenses/OpenCluely-LICENSE`.

## cidre

Vendored Apple framework bindings by Yury Korolev:
https://github.com/yury/cidre

`src-tauri/vendor/cidre` contains version 0.11.3. Its MIT license is preserved in `licenses/cidre-LICENSE`. The macOS build script was modified to compile Objective-C shims with Command Line Tools (`clang` and `ar`), retaining the upstream Xcode build for other targets. Vendor package names and authorship remain unchanged.

Other dependencies retain their respective licenses and package metadata.
