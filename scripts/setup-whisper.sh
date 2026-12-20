#!/bin/zsh
set -euo pipefail
nurikabe_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$nurikabe_root"
if ! command -v uv >/dev/null; then
  print 'Install uv (https://docs.astral.sh/uv/), then run this script again.'
  exit 1
fi
uv venv --python 3.11.16 --allow-existing .venv
uv pip install --python .venv/bin/python --build-constraint scripts/whisper-build-constraints.txt -r scripts/whisper-lock.txt
.venv/bin/python - <<'PY'
import json
from pathlib import Path
import torch, whisper
root=Path.cwd()
data=Path.home()/'Library/Application Support/com.gongahkia.nurikabe'
data.mkdir(parents=True,exist_ok=True)
config_path=data/'local-whisper.json'
config=json.loads(config_path.read_text()) if config_path.exists() else {'model':'tiny.en'}
config['python_path']=str(root/'.venv/bin/python')
torch.set_num_threads(2)
whisper.load_model(config['model'],device='cpu',download_root=str(data/'whisper-models'))
config_path.write_text(json.dumps(config,indent=2)+'\n')
print('Local Whisper is ready. Open nurikabe to connect your AI provider.')
PY
