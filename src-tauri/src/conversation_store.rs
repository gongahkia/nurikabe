use serde::Deserialize;
use sqlx::SqlitePool;
use tauri_plugin_sql::{DbInstances, DbPool};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    id: String,
    title: String,
    created_at: i64,
    updated_at: i64,
    messages: Vec<Message>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Message {
    id: String,
    role: String,
    content: String,
    timestamp: i64,
    attached_files: Option<serde_json::Value>,
    pinned_prompt: Option<String>,
}
async fn save(pool: &SqlitePool, c: &Conversation) -> Result<(), String> {
    if c.id.is_empty() || c.title.trim().is_empty() || c.created_at < 0 || c.updated_at < 0 {
        return Err("Invalid conversation".into());
    }
    for m in &c.messages {
        if m.id.is_empty()
            || m.timestamp < 0
            || !["user", "assistant", "system"].contains(&m.role.as_str())
        {
            return Err("Invalid message".into());
        }
    }
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    sqlx::query("INSERT INTO conversations(id,title,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, updated_at=excluded.updated_at")
        .bind(&c.id).bind(&c.title).bind(c.created_at).bind(c.updated_at).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM messages WHERE conversation_id=?")
        .bind(&c.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    for m in &c.messages {
        sqlx::query("INSERT INTO messages(id,conversation_id,role,content,timestamp,attached_files,pinned_prompt) VALUES(?,?,?,?,?,?,?)")
            .bind(&m.id).bind(&c.id).bind(&m.role).bind(&m.content).bind(m.timestamp)
            .bind(m.attached_files.as_ref().map(|v| v.to_string())).bind(&m.pinned_prompt).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    sqlx::query("UPDATE conversations SET updated_at=? WHERE id=?")
        .bind(c.updated_at)
        .bind(&c.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn save_conversation_atomic(
    databases: tauri::State<'_, DbInstances>,
    conversation: Conversation,
) -> Result<(), String> {
    let pool = {
        let instances = databases.0.read().await;
        match instances.get("sqlite:nurikabe.db") {
            Some(DbPool::Sqlite(pool)) => pool.clone(),
            _ => return Err("Chat database is not initialized".into()),
        }
    };
    save(&pool, &conversation).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn failed_replacement_preserves_complete_original() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::raw_sql(include_str!("db/migrations/chat-history.sql"))
            .execute(&pool)
            .await
            .unwrap();
        sqlx::raw_sql(include_str!("db/migrations/pinned-prompts.sql"))
            .execute(&pool)
            .await
            .unwrap();
        let mut c = Conversation {
            id: "one".into(),
            title: "Original".into(),
            created_at: 1,
            updated_at: 2,
            messages: vec![Message {
                id: "m1".into(),
                role: "user".into(),
                content: "Keep me".into(),
                timestamp: 1,
                attached_files: None,
                pinned_prompt: Some("Saved instructions".into()),
            }],
        };
        save(&pool, &c).await.unwrap();
        c.title = "Replacement".into();
        c.messages.push(Message {
            id: "m1".into(),
            role: "assistant".into(),
            content: "Duplicate ID".into(),
            timestamp: 2,
            attached_files: None,
            pinned_prompt: None,
        });
        assert!(save(&pool, &c).await.is_err());
        let title: String = sqlx::query_scalar("SELECT title FROM conversations WHERE id='one'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let messages: Vec<String> =
            sqlx::query_scalar("SELECT content FROM messages WHERE conversation_id='one'")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(title, "Original");
        assert_eq!(messages, vec!["Keep me"]);
        c.messages.pop();
        c.messages[0].content = "Updated".into();
        save(&pool, &c).await.unwrap();
        let content: String = sqlx::query_scalar("SELECT content FROM messages WHERE id='m1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(content, "Updated");
        let pinned: String = sqlx::query_scalar("SELECT pinned_prompt FROM messages WHERE id='m1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(pinned, "Saved instructions");
    }
}
