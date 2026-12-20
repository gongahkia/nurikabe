#!/bin/zsh
set -euo pipefail
nurikabe_root="$(cd "$(dirname "$0")" && pwd)"
if [[ -d "$nurikabe_root/nurikabe.app" ]]; then
  open "$nurikabe_root/nurikabe.app"
else
  print 'Build the application with scripts/build-mac.sh first.'
  exit 1
fi
