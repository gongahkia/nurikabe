//! Local-only, atomic recovery snapshots. Configured provider credentials are excluded.
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};
static STORE: Mutex<Option<String>> = Mutex::new(None);
const MAX_BYTES: usize = 64 * 1024 * 1024;
fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|p| p.join("drafts"))
        .map_err(|e| e.to_string())
}
fn path(dir: &Path, key: &str) -> Result<PathBuf, String> {
    if key.is_empty()
        || key.len() > 200
        || !key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("Invalid recovery draft key".into());
    }
    Ok(dir.join(format!("{key}.json")))
}
fn write(dir: &Path, key: &str, payload: Value) -> Result<(), String> {
    let target = path(dir, key)?;
    let bytes = serde_json::to_vec(&json!({"version":1,"savedAt":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64,"payload":payload})).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("Recovery draft exceeds 64 MiB".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    file.write_all(&bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    file.persist(target).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    fs::File::open(dir)
        .and_then(|d| d.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(())
}
fn read(dir: &Path, key: &str) -> Result<Option<Value>, String> {
    let file = path(dir, key)?;
    let metadata = match fs::metadata(&file) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if metadata.len() > MAX_BYTES as u64 {
        return Err("Recovery file is too large".into());
    }
    let data: Value = serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Recovery file could not be read: {e}"))?;
    if data["version"] != 1 || data.get("payload").is_none() {
        return Err("Unsupported recovery file version".into());
    }
    Ok(Some(data))
}
#[tauri::command]
pub async fn save_recovery_draft(
    app: AppHandle,
    key: String,
    payload: Value,
) -> Result<(), String> {
    let dir = directory(&app)?;
    tokio::task::spawn_blocking(move || {
        let _guard = STORE.lock().map_err(|e| e.to_string())?;
        write(&dir, &key, payload)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn load_recovery_draft(app: AppHandle, key: String) -> Result<Option<Value>, String> {
    let dir = directory(&app)?;
    tokio::task::spawn_blocking(move || {
        let _guard = STORE.lock().map_err(|e| e.to_string())?;
        read(&dir, &key)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn delete_recovery_draft(app: AppHandle, key: String) -> Result<(), String> {
    let dir = directory(&app)?;
    tokio::task::spawn_blocking(move || {
        let mut guard = STORE.lock().map_err(|e| e.to_string())?;
        if key == "audio-recording" {
            *guard = None;
        }
        match fs::remove_file(path(&dir, &key)?) {
            Ok(_) => {
                #[cfg(unix)]
                fs::File::open(&dir)
                    .and_then(|d| d.sync_all())
                    .map_err(|e| e.to_string())?;
                Ok(())
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
pub fn begin_recording(id: &str) {
    if let Ok(mut guard) = STORE.lock() {
        *guard = Some(id.to_owned());
    }
}
pub fn checkpoint(app: &AppHandle, id: &str, audio: &str, reason: &str) -> Result<(), String> {
    checkpoint_at(&directory(app)?, id, audio, reason)
}
fn checkpoint_at(dir: &Path, id: &str, audio: &str, reason: &str) -> Result<(), String> {
    let guard = STORE.lock().map_err(|e| e.to_string())?;
    if guard.as_deref() != Some(id) {
        return Ok(());
    }
    write(
        dir,
        "audio-recording",
        json!({"recording_id":id,"audio_base64":audio,"reason":reason}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn atomic_round_trip_and_replacement() {
        let temp = tempfile::tempdir().unwrap();
        assert!(read(temp.path(), "overlay").unwrap().is_none());
        write(
            temp.path(),
            "overlay",
            json!({"input":"draft","files":["image"]}),
        )
        .unwrap();
        assert_eq!(
            read(temp.path(), "overlay").unwrap().unwrap()["payload"]["input"],
            "draft"
        );
        write(temp.path(), "overlay", json!({"input":"new"})).unwrap();
        assert_eq!(
            read(temp.path(), "overlay").unwrap().unwrap()["payload"]["input"],
            "new"
        );
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(path(temp.path(), "overlay").unwrap())
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
    }
    #[test]
    fn discarded_recording_cannot_be_resurrected_by_a_late_checkpoint() {
        let temp = tempfile::tempdir().unwrap();
        begin_recording("first");
        checkpoint_at(temp.path(), "first", "audio", "recovered").unwrap();
        assert!(read(temp.path(), "audio-recording").unwrap().is_some());
        {
            let mut guard = STORE.lock().unwrap();
            *guard = None;
            fs::remove_file(path(temp.path(), "audio-recording").unwrap()).unwrap();
        }
        checkpoint_at(temp.path(), "first", "late audio", "recovered").unwrap();
        assert!(read(temp.path(), "audio-recording").unwrap().is_none());
        begin_recording("second");
        checkpoint_at(temp.path(), "first", "stale audio", "recovered").unwrap();
        assert!(read(temp.path(), "audio-recording").unwrap().is_none());
        checkpoint_at(temp.path(), "second", "new audio", "requested").unwrap();
        assert_eq!(
            read(temp.path(), "audio-recording").unwrap().unwrap()["payload"]["audio_base64"],
            "new audio"
        );
        *STORE.lock().unwrap() = None;
    }
    #[test]
    fn invalid_keys_and_corruption_are_not_silently_deleted() {
        let temp = tempfile::tempdir().unwrap();
        for key in ["../secret", "", "a/b"] {
            assert!(write(temp.path(), key, json!({})).is_err());
        }
        fs::write(temp.path().join("overlay.json"), b"broken").unwrap();
        assert!(read(temp.path(), "overlay").is_err());
        assert!(temp.path().join("overlay.json").exists());
    }
}
