"""Benchmark actual CPU transcription on the bundled, synthetic speech fixture."""
import json, subprocess, time
from pathlib import Path
root = Path(__file__).resolve().parents[1]
worker = subprocess.Popen([str(root/'.venv/bin/python'), '-u', str(root/'src-tauri/resources/whisper_worker.py')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
print(worker.stdout.readline(), flush=True)
for model in ['tiny.en', 'tiny.en', 'base.en', 'base.en']:
    start=time.monotonic()
    worker.stdin.write(json.dumps({'id':model, 'action':'transcribe', 'model':model, 'device':'cpu', 'model_dir':str(Path.home()/'Library/Application Support/com.gongahkia.nurikabe/whisper-models'), 'audio_path':str(root/'tests/fixtures/speech.wav')})+'\n'); worker.stdin.flush()
    result=json.loads(worker.stdout.readline())
    print(json.dumps({'model':model,'seconds':round(time.monotonic()-start,2),'text':result.get('text'),'ok':result.get('ok')}),flush=True)
    assert result.get('ok') and 'meeting' in result.get('text','').lower()
worker.stdin.write('{"id":"end","action":"shutdown"}\n');worker.stdin.flush();worker.wait(timeout=15)
