"""Copy a previous local app's data (huh, or the older companion) into nurikabe without changing the original.

Close all apps before running. Existing nurikabe data is never overwritten. macOS only.
"""
import json
import shutil
import sqlite3
from pathlib import Path

library = Path.home() / "Library"
previous = ["com.gongahkia.huh", "local.personal.companion"]  # newest first
current = "com.gongahkia.nurikabe"
root = Path(__file__).resolve().parents[1]

for folder in ["Application Support", "WebKit"]:
    destination = library / folder / current
    source = next((library / folder / p for p in previous if (library / folder / p).exists()), None)
    if source and not destination.exists():
        shutil.copytree(source, destination)
        print(f"Copied {folder} data from {source.name} to nurikabe; original retained.")

data = library / "Application Support" / current
new_db = data / "nurikabe.db"
old_db = next((data / n for n in ["huh.db", "pluely.db"] if (data / n).exists()), None)
if old_db and not new_db.exists():
    with sqlite3.connect(old_db) as source, sqlite3.connect(new_db) as destination:
        source.backup(destination)

config = data / "local-whisper.json"
if config.exists():
    settings = json.loads(config.read_text())
    settings["python_path"] = str(root / ".venv/bin/python")
    config.write_text(json.dumps(settings, indent=2) + "\n")
