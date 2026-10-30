//! Serialized, persistent local Whisper worker adapted from OpenCluely's worker protocol.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout},
    sync::Mutex,
};

#[derive(Clone, Serialize, Deserialize)]
pub struct WhisperConfig {
    pub python_path: String,
    pub model: String,
}
struct Worker {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    python: String,
}
#[derive(Default)]
pub struct WhisperState(Mutex<Option<Worker>>);

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("local-whisper.json"))
}
fn config(app: &AppHandle) -> Result<WhisperConfig, String> {
    let path = config_path(app)?;
    if path.exists() {
        return serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string());
    }
    Ok(WhisperConfig {
        python_path: concat!(env!("CARGO_MANIFEST_DIR"), "/../.venv/bin/python").into(),
        model: "tiny.en".into(),
    })
}
#[tauri::command]
pub fn local_whisper_status(app: AppHandle) -> Result<Value, String> {
    let c = config(&app)?;
    let models = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("whisper-models");
    Ok(json!({"python_path": c.python_path, "model": c.model,
        "available": std::path::Path::new(&c.python_path).is_file(),
        "model_ready": models.join(format!("{}.pt", c.model)).is_file()}))
}
#[tauri::command]
pub async fn configure_local_whisper(
    app: AppHandle,
    state: tauri::State<'_, WhisperState>,
    python_path: String,
    model: String,
) -> Result<(), String> {
    if !["tiny", "tiny.en", "base", "base.en", "small", "small.en"].contains(&model.as_str()) {
        return Err("Choose a supported Whisper model".into());
    }
    if !std::path::Path::new(&python_path).is_file() {
        return Err("Python executable was not found. Run scripts/setup-whisper.sh first.".into());
    }
    let c = WhisperConfig { python_path, model };
    let path = config_path(&app)?;
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(path, serde_json::to_vec(&c).unwrap()).map_err(|e| e.to_string())?;
    if let Some(mut worker) = state.0.lock().await.take() {
        let _ = worker.child.kill().await;
    }
    Ok(())
}
async fn request(
    app: &AppHandle,
    state: &WhisperState,
    mut request: Value,
) -> Result<Value, String> {
    let c = config(app)?;
    let models = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("whisper-models");
    std::fs::create_dir_all(&models).map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    request["id"] = json!(id);
    request["model"] = json!(c.model);
    request["model_dir"] = json!(models);
    request["device"] = json!("cpu");
    let mut slot = state.0.lock().await;
    if slot.as_ref().is_some_and(|w| w.python != c.python_path) {
        if let Some(mut w) = slot.take() {
            let _ = w.child.kill().await;
        }
    }
    if slot.is_none() {
        let bundled = app
            .path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("resources/whisper_worker.py");
        let script = if bundled.is_file() {
            bundled
        } else {
            PathBuf::from(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/resources/whisper_worker.py"
            ))
        };
        let mut child = tokio::process::Command::new(&c.python_path)
            .args(["-u"])
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| {
                format!("Cannot start local Whisper: {e}. Run scripts/setup-whisper.sh.")
            })?;
        let input = child.stdin.take().ok_or("Worker stdin unavailable")?;
        let output = BufReader::new(child.stdout.take().ok_or("Worker stdout unavailable")?);
        *slot = Some(Worker {
            child,
            input,
            output,
            python: c.python_path,
        });
    }
    let worker = slot.as_mut().unwrap();
    let operation = async {
        worker
            .input
            .write_all(format!("{}\n", request).as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        worker.input.flush().await.map_err(|e| e.to_string())?;
        loop {
            let mut line = String::new();
            if worker
                .output
                .read_line(&mut line)
                .await
                .map_err(|e| e.to_string())?
                == 0
            {
                return Err(
                    "Local Whisper exited unexpectedly. Check its Python installation.".into(),
                );
            }
            let result: Value = serde_json::from_str(&line)
                .map_err(|e| format!("Invalid Whisper response: {e}"))?;
            if result["id"] != id {
                continue;
            } // ready event
            if result["ok"] != true {
                return Err(result["error"]
                    .as_str()
                    .unwrap_or("Transcription failed")
                    .to_string());
            }
            return Ok(result);
        }
    };
    let result = tokio::time::timeout(Duration::from_secs(180), operation).await
        .unwrap_or_else(|_| Err("Local Whisper timed out after 180 seconds. Try the tiny model for faster CPU transcription.".into()));
    if result.is_err() {
        if let Some(mut w) = slot.take() {
            let _ = w.child.kill().await;
        }
    }
    result
}
#[tauri::command]
pub async fn warmup_local_whisper(
    app: AppHandle,
    state: tauri::State<'_, WhisperState>,
) -> Result<Value, String> {
    request(&app, &state, json!({"action": "warmup"})).await
}
#[tauri::command]
pub async fn transcribe_local_audio(
    app: AppHandle,
    state: tauri::State<'_, WhisperState>,
    audio_base64: String,
) -> Result<String, String> {
    if audio_base64.len() > 28_000_000 {
        return Err("Audio exceeds the 20 MB local transcription limit".into());
    }
    let bytes = STANDARD
        .decode(&audio_base64)
        .map_err(|_| "Invalid audio encoding")?;
    if bytes.len() < 44 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("Local Whisper needs PCM WAV audio".into());
    }
    let file = tempfile::Builder::new()
        .suffix(".wav")
        .tempfile()
        .map_err(|e| e.to_string())?;
    std::fs::write(file.path(), bytes).map_err(|e| e.to_string())?;
    let result = request(
        &app,
        &state,
        json!({"action": "transcribe", "audio_path": file.path()}),
    )
    .await?;
    Ok(result["text"].as_str().unwrap_or("").trim().to_string())
}
