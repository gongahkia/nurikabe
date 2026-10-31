const SERVICE: &str = "com.gongahkia.huh";
// Existing local installations may still hold references to the previous app.
const LEGACY_SERVICE: &str = "local.personal.companion";
fn service_for(key: &str) -> Result<&'static str, String> {
    if key.len() > 200 {
        return Err("Invalid huh credential identifier".into());
    }
    if key.starts_with("huh.") {
        return Ok(SERVICE);
    }
    if key.starts_with("companion.") {
        return Ok(LEGACY_SERVICE);
    }
    Err("Invalid huh credential identifier".into())
}
#[tauri::command]
pub async fn personal_key_save(key: String, password: String) -> Result<(), String> {
    let service = service_for(&key)?;
    #[cfg(target_os = "macos")]
    {
        security_framework::passwords::set_generic_password(service, &key, password.as_bytes())
            .map_err(|e| format!("Keychain could not save the key: {e}"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = password;
        Err("This personal build supports macOS Keychain".into())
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
    #[cfg(not(target_os = "macos"))]
    {
        Err("This personal build supports macOS Keychain".into())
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
    #[cfg(not(target_os = "macos"))]
    {
        Err("This personal build supports macOS Keychain".into())
    }
}
