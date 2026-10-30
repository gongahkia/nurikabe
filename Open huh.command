#!/bin/zsh
set -euo pipefail
huh_root="$(cd "$(dirname "$0")" && pwd)"
if [[ -d "$huh_root/huh.app" ]]; then
  open "$huh_root/huh.app"
else
  print 'Build the application with scripts/build-mac.sh first.'
  exit 1
fi
