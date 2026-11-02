use tauri_plugin_sql::{Migration, MigrationKind};

/// Returns all database migrations
pub fn migrations() -> Vec<Migration> {
    vec![
        // Migration 1: Create system_prompts table with indexes and triggers
        Migration {
            version: 1,
            description: "create_system_prompts_table",
            sql: include_str!("migrations/system-prompts.sql"),
            kind: MigrationKind::Up,
        },
        // Migration 2: Create chat history tables (conversations and messages)
        Migration {
            version: 2,
            description: "create_chat_history_tables",
            sql: include_str!("migrations/chat-history.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "pin_explicit_prompt_prefixes",
            sql: include_str!("migrations/pinned-prompts.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn fresh_database_migrations_apply_in_order() {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        let migrations = super::migrations();
        assert!(migrations
            .windows(2)
            .all(|pair| pair[0].version < pair[1].version));
        for migration in migrations {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        sqlx::query(
            "INSERT INTO conversations(id,title,created_at,updated_at) VALUES('test','Test',1,1)",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("INSERT INTO messages(id,conversation_id,role,content,timestamp,pinned_prompt) VALUES('test','test','user','prompt then question',1,'prompt')").execute(&pool).await.unwrap();
        let pinned: String =
            sqlx::query_scalar("SELECT pinned_prompt FROM messages WHERE id='test'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(pinned, "prompt");
    }
}
