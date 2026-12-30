// local coding-agent CLIs (Claude Code, Codex, Gemini CLI, OpenCode) as chat providers
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;

const CLIS: [&str; 4] = ["claude", "codex", "gemini", "opencode"];

#[derive(Default)]
pub struct CliState(Mutex<HashMap<String, oneshot::Sender<()>>>);

#[derive(Serialize)]
pub struct CliInfo { id: String, found: bool, path: Option<String>, version: Option<String> }

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum CliEvent { Text { text: String }, Done, Error { message: String } }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliRequest { request_id: String, cli: String, model: Option<String>, system: Option<String>, prompt: String, #[serde(default)] images: Vec<String> }

pub(crate) fn search_path() -> OsString { // gui launches often miss shell PATH additions
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        for d in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", ".opencode/bin", ".cargo/bin", ".volta/bin"] { dirs.push(home.join(d)); }
    }
    for d in ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin"] { dirs.push(PathBuf::from(d)); }
    std::env::join_paths(dirs).unwrap_or_default()
}

pub(crate) fn resolve(bin: &str) -> Option<PathBuf> {
    std::env::split_paths(&search_path()).map(|d| d.join(bin)).find(|p| is_exec(p))
}

#[cfg(unix)]
fn is_exec(p: &Path) -> bool { use std::os::unix::fs::PermissionsExt; p.metadata().map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false) }
#[cfg(not(unix))]
fn is_exec(p: &Path) -> bool { p.is_file() }

#[tauri::command]
pub async fn cli_status() -> Vec<CliInfo> {
    let mut out = Vec::new();
    for id in CLIS {
        let path = resolve(id);
        let version = match &path {
            Some(p) => {
                let run = Command::new(p).arg("--version").env("PATH", search_path()).stdin(Stdio::null()).output();
                match tokio::time::timeout(Duration::from_secs(8), run).await {
                    Ok(Ok(o)) if o.status.success() => String::from_utf8_lossy(&o.stdout).split_whitespace().find(|w| w.chars().next().is_some_and(|c| c.is_ascii_digit() || c == 'v')).map(|v| v.trim_start_matches('v').to_string()),
                    _ => None,
                }
            }
            None => None,
        };
        out.push(CliInfo { id: id.into(), found: path.is_some(), path: path.map(|p| p.display().to_string()), version });
    }
    out
}

fn split_image(image: &str) -> (&str, &str) { // data url or bare base64 (screenshots, always png) -> (mime, base64)
    image.strip_prefix("data:").and_then(|r| r.split_once(";base64,")).unwrap_or(("image/png", image))
}

fn image_ext(mime: &str) -> &str { match mime { "image/jpeg" | "image/jpg" => "jpg", "image/gif" => "gif", "image/webp" => "webp", _ => "png" } }

fn opencode_config() -> Value { // OpenCode 2 config, read from the run's own directory
    let deny = json!([{"action": "*", "resource": "*", "effect": "deny"}]);
    json!({
        "$schema": "https://opencode.ai/config.json",
        "policies": [{"action": "tool.use", "resource": "*", "effect": "deny"}],
        "permissions": deny,
        "agents": {"nurikabe": {"mode": "primary", "description": "Answers without tools", "permissions": deny}}
    })
}

fn build(req: &CliRequest, bin: &Path, dir: &Path, images: &[PathBuf]) -> Result<(Command, Option<String>), String> {
    let mut c = Command::new(bin);
    let model = req.model.as_deref().map(str::trim).filter(|m| !m.is_empty());
    let system = req.system.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let with_system = || match system { Some(s) => format!("{s}\n\n{}", req.prompt), None => req.prompt.clone() };
    let stdin = match req.cli.as_str() {
        "claude" => { // no tools, no mcp, no user settings, no saved session
            c.args(["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence"]);
            if let Some(m) = model { c.args(["--model", m]); }
            if let Some(s) = system { c.args(["--system-prompt", s]); }
            let mut content = vec![json!({"type": "text", "text": req.prompt})];
            for image in &req.images { let (mime, b64) = split_image(image); content.push(json!({"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}})); }
            Some(json!({"type": "user", "message": {"role": "user", "content": content}}).to_string() + "\n")
        }
        "codex" => { // read-only sandbox in an empty dir
            c.args(["exec", "--json", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-C"]).arg(dir);
            if let Some(m) = model { c.args(["-m", m]); }
            for i in images { c.arg("-i").arg(i); }
            c.arg("-");
            Some(with_system())
        }
        "gemini" => { // plan = read-only approval mode
            c.args(["-o", "stream-json", "--approval-mode", "plan"]);
            if let Some(m) = model { c.args(["-m", m]); }
            let refs: String = images.iter().map(|i| format!(" @{}", i.display())).collect();
            c.arg("-p").arg(with_system() + &refs);
            None
        }
        "opencode" => { // no tools: the policy is a hard deny that user config cannot loosen, the agent also stops them being offered
            std::fs::write(dir.join("opencode.json"), opencode_config().to_string()).map_err(|e| e.to_string())?;
            c.args(["run", "--format", "json", "--agent", "nurikabe"]);
            if let Some(m) = model { c.args(["-m", m]); }
            for i in images { c.arg("-f").arg(i); }
            c.arg(with_system());
            None
        }
        other => return Err(format!("Unknown CLI provider: {other}")),
    };
    c.current_dir(dir).env("PATH", search_path()).stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    Ok((c, stdin))
}

fn parse(cli: &str, v: &Value) -> Option<CliEvent> { // one json line -> text/error
    let s = |p: &str| v.pointer(p).and_then(Value::as_str).map(str::to_string);
    let t = s("/type").unwrap_or_default();
    match cli {
        "claude" => match t.as_str() {
            "stream_event" if s("/event/delta/type").as_deref() == Some("text_delta") => s("/event/delta/text").map(|text| CliEvent::Text { text }),
            "result" if v.get("is_error").and_then(Value::as_bool) == Some(true) => Some(CliEvent::Error { message: s("/result").or(s("/subtype")).unwrap_or_else(|| "Claude Code failed".into()) }),
            _ => None,
        },
        "codex" => match t.as_str() {
            "item.completed" if s("/item/type").as_deref() == Some("agent_message") => s("/item/text").map(|text| CliEvent::Text { text }),
            "error" => Some(CliEvent::Error { message: s("/message").unwrap_or_else(|| v.to_string()) }),
            "turn.failed" => Some(CliEvent::Error { message: s("/error/message").unwrap_or_else(|| v.to_string()) }),
            _ => None,
        },
        "gemini" => match t.as_str() { // [unverified] format: gemini was not signed in on the dev machine
            "message" if s("/role").as_deref() == Some("assistant") => s("/content").map(|text| CliEvent::Text { text }),
            "error" => Some(CliEvent::Error { message: s("/message").unwrap_or_else(|| v.to_string()) }),
            "result" if s("/status").as_deref() == Some("error") => Some(CliEvent::Error { message: s("/error/message").unwrap_or_else(|| v.to_string()) }),
            _ => None,
        },
        "opencode" => match t.as_str() {
            "text" => s("/part/text").map(|text| CliEvent::Text { text }),
            "error" => Some(CliEvent::Error { message: s("/error/data/message").or(s("/error/message")).unwrap_or_else(|| v.to_string()) }),
            _ => None,
        },
        _ => None,
    }
}

#[tauri::command]
pub async fn cli_complete(state: State<'_, CliState>, request: CliRequest, on_event: Channel<CliEvent>) -> Result<(), String> {
    let bin = resolve(&request.cli).ok_or_else(|| format!("{} CLI not found on PATH", request.cli))?;
    let dir = tempfile::Builder::new().prefix("nurikabe-cli-").tempdir().map_err(|e| e.to_string())?; // empty cwd, removed on drop
    let mut images = Vec::new();
    for (i, image) in request.images.iter().enumerate() {
        use base64::Engine;
        let (mime, b64) = split_image(image);
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| format!("Invalid image: {e}"))?;
        let p = dir.path().join(format!("image-{i}.{}", image_ext(mime)));
        std::fs::write(&p, bytes).map_err(|e| e.to_string())?;
        images.push(p);
    }
    let (mut cmd, input) = build(&request, &bin, dir.path(), &images)?;
    let mut child = cmd.spawn().map_err(|e| format!("Could not start {}: {e}", request.cli))?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(text.as_bytes()).await.map_err(|e| e.to_string())?;
        drop(stdin); // eof so the CLI starts
    }
    let (tx, mut cancel) = oneshot::channel();
    state.0.lock().unwrap().insert(request.request_id.clone(), tx);
    let mut stderr = child.stderr.take();
    let stderr_task = tokio::spawn(async move { let mut s = String::new(); if let Some(e) = stderr.as_mut() { let _ = e.read_to_string(&mut s).await; } s });
    let mut lines = BufReader::new(child.stdout.take().ok_or("no stdout")?).lines();
    let (mut got_text, mut failed) = (false, None::<String>);
    let cancelled = loop {
        tokio::select! {
            _ = &mut cancel => break true,
            line = lines.next_line() => match line {
                Ok(Some(l)) => if let Ok(v) = serde_json::from_str::<Value>(&l) {
                    match parse(&request.cli, &v) {
                        Some(CliEvent::Text { text }) => { got_text = true; let _ = on_event.send(CliEvent::Text { text }); }
                        Some(CliEvent::Error { message }) => failed = Some(message),
                        _ => {}
                    }
                },
                _ => break false,
            }
        }
    };
    state.0.lock().unwrap().remove(&request.request_id);
    if cancelled { let _ = child.kill().await; return Ok(()); }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    let err_text = stderr_task.await.unwrap_or_default();
    let tail = |s: &str| s.lines().filter(|l| !l.trim().is_empty()).rev().take(3).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
    let event = match failed {
        Some(message) => CliEvent::Error { message },
        None if !status.success() && !got_text => CliEvent::Error { message: format!("{} exited with {status}: {}", request.cli, tail(&err_text)) },
        None if !got_text => CliEvent::Error { message: format!("{} returned no answer. {}", request.cli, tail(&err_text)) },
        None => CliEvent::Done,
    };
    let _ = on_event.send(event);
    Ok(())
}

#[tauri::command]
pub fn cli_cancel(state: State<'_, CliState>, request_id: String) {
    if let Some(tx) = state.0.lock().unwrap().remove(&request_id) { let _ = tx.send(()); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_data_urls_and_bare_base64() {
        assert_eq!(split_image("data:image/jpeg;base64,/9j/"), ("image/jpeg", "/9j/"));
        assert_eq!(split_image("iVBORw0K"), ("image/png", "iVBORw0K"));
        assert_eq!((image_ext("image/jpeg"), image_ext("image/png")), ("jpg", "png"));
        let req = CliRequest { request_id: "r".into(), cli: "claude".into(), model: None, system: None, prompt: "hi".into(), images: vec!["data:image/jpeg;base64,/9j/".into()] };
        let (_, input) = build(&req, Path::new("claude"), Path::new("."), &[]).unwrap();
        let v: Value = serde_json::from_str(&input.unwrap()).unwrap();
        assert_eq!(v.pointer("/message/content/1/source").unwrap(), &json!({"type": "base64", "media_type": "image/jpeg", "data": "/9j/"}));
    }
    #[test]
    fn opencode_runs_without_tools() {
        let dir = tempfile::tempdir().unwrap();
        let req = CliRequest { request_id: "r".into(), cli: "opencode".into(), model: None, system: None, prompt: "hi".into(), images: vec![] };
        let (cmd, _) = build(&req, Path::new("opencode"), dir.path(), &[]).unwrap();
        let args: Vec<_> = cmd.as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(args.windows(2).any(|w| w == ["--agent", "nurikabe"]));
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.path().join("opencode.json")).unwrap()).unwrap();
        for rule in ["/policies/0", "/permissions/0", "/agents/nurikabe/permissions/0"] { assert_eq!(v.pointer(rule).and_then(|r| r["effect"].as_str()), Some("deny"), "{rule}"); }
    }
    #[test]
    fn parses_each_cli() {
        let t = |cli, s: &str| match parse(cli, &serde_json::from_str(s).unwrap()) { Some(CliEvent::Text { text }) => text, _ => String::new() };
        assert_eq!(t("claude", r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Ready."}}}"#), "Ready.");
        assert_eq!(t("codex", r#"{"type":"item.completed","item":{"type":"agent_message","text":"Ready"}}"#), "Ready");
        assert_eq!(t("opencode", r#"{"type":"text","part":{"type":"text","text":"Ready"}}"#), "Ready");
        assert!(matches!(parse("claude", &json!({"type":"result","is_error":true,"result":"bad"})), Some(CliEvent::Error { .. })));
        assert!(parse("codex", &json!({"type":"turn.started"})).is_none());
    }
}
