const SERVICE: &str = "com.gongahkia.nurikabe";
// Existing local installations may still hold references to previous app names.
const HUH_SERVICE: &str = "com.gongahkia.huh";
const LEGACY_SERVICE: &str = "local.personal.companion";
fn service_for(key: &str) -> Result<&'static str, String> {
    if key.len() > 200 {
        return Err("Invalid nurikabe credential identifier".into());
    }
    if key.starts_with("nurikabe.") {
        return Ok(SERVICE);
    }
    if key.starts_with("huh.") {
        return Ok(HUH_SERVICE);
    }
    if key.starts_with("companion.") {
        return Ok(LEGACY_SERVICE);
    }
    Err("Invalid nurikabe credential identifier".into())
}
#[cfg(target_os = "linux")]
async fn linux_entry<T: Send + 'static>(
    service: &'static str,
    key: String,
    f: impl FnOnce(keyring::Entry) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(move || {
        let entry = keyring::Entry::new(service, &key)
            .map_err(|e| format!("Secret Service could not open the key: {e}"))?;
        f(entry)
    })
    .await
    .map_err(|e| e.to_string())? // D-Bus calls block, keep them off the async runtime
}
#[tauri::command]
pub async fn personal_key_save(key: String, password: String) -> Result<(), String> {
    let service = service_for(&key)?;
    #[cfg(target_os = "macos")]
    {
        security_framework::passwords::set_generic_password(service, &key, password.as_bytes())
            .map_err(|e| format!("Keychain could not save the key: {e}"))
    }
    #[cfg(target_os = "linux")]
    {
        linux_entry(service, key, move |entry| {
            entry
                .set_password(&password)
                .map_err(|e| format!("Secret Service could not save the key: {e}"))
        })
        .await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (service, password);
        Err("This personal build supports macOS Keychain and Linux Secret Service".into())
    }
}
#[tauri::command]
pub async fn personal_key_get(key: String) -> Result<Option<String>, String> {
    let service = service_for(&key)?;
    #[cfg(target_os = "macos")]
    {
        match security_framework::passwords::get_generic_password(service, &key) {
            Ok(value) => String::from_utf8(value)
                .map(Some)
                .map_err(|_| "Invalid credential encoding".into()),
            Err(e) if e.code() == -25300 => Ok(None),
            Err(e) => Err(format!("Keychain could not read the key: {e}")),
        }
    }
    #[cfg(target_os = "linux")]
    {
        linux_entry(service, key, |entry| match entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(keyring::Error::BadEncoding(_)) => Err("Invalid credential encoding".into()),
            Err(e) => Err(format!("Secret Service could not read the key: {e}")),
        })
        .await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = service;
        Err("This personal build supports macOS Keychain and Linux Secret Service".into())
    }
}
#[tauri::command]
pub async fn personal_key_remove(key: String) -> Result<(), String> {
    let service = service_for(&key)?;
    #[cfg(target_os = "macos")]
    {
        match security_framework::passwords::delete_generic_password(service, &key) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == -25300 => Ok(()),
            Err(e) => Err(format!("Keychain could not remove the key: {e}")),
        }
    }
    #[cfg(target_os = "linux")]
    {
        linux_entry(service, key, |entry| match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Secret Service could not remove the key: {e}")),
        })
        .await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = service;
        Err("This personal build supports macOS Keychain and Linux Secret Service".into())
    }
}
