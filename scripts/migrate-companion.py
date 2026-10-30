"""Copy the previous local app's data into huh without changing the original.

Close both apps before running. Existing huh data is never overwritten.
"""
import json
import shutil
import sqlite3
from pathlib import Path

library = Path.home() / "Library"
previous = "local.personal.companion"
current = "com.gongahkia.huh"
root = Path(__file__).resolve().parents[1]

for folder in ["Application Support", "WebKit"]:
    source, destination = library / folder / previous, library / folder / current
    if source.exists() and not destination.exists():
        shutil.copytree(source, destination)
        print(f"Copied {folder} data to huh; original retained.")

data = library / "Application Support" / current
old_db, new_db = data / "pluely.db", data / "huh.db"
if old_db.exists() and not new_db.exists():
    with sqlite3.connect(old_db) as source, sqlite3.connect(new_db) as destination:
        source.backup(destination)

config = data / "local-whisper.json"
if config.exists():
    settings = json.loads(config.read_text())
    settings["python_path"] = str(root / ".venv/bin/python")
    config.write_text(json.dumps(settings, indent=2) + "\n")
