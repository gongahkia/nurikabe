// Local integration harness, enabled only by explicit environment variables.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
#[tauri::command]
pub fn native_smoke_config() -> Result<Value, String> {
    if !cfg!(debug_assertions) || std::env::var("NURIKABE_SMOKE_REPORT").is_err() {
        return Ok(json!(null));
    }
    let fixture = std::env::var("NURIKABE_SMOKE_AUDIO").map_err(|e| e.to_string())?;
    let audio = std::fs::read(fixture).map_err(|e| e.to_string())?;
    Ok(json!({ "audio": STANDARD.encode(audio), "endpoint": "http://127.0.0.1:17843" }))
}
#[tauri::command]
pub fn native_smoke_report(report: Value) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("Disabled in release builds".into());
    }
    let output = std::env::var("NURIKABE_SMOKE_REPORT").map_err(|_| "Smoke tests are disabled")?;
    std::fs::write(output, serde_json::to_vec_pretty(&report).unwrap()).map_err(|e| e.to_string())
}
