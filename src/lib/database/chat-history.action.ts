import { invoke } from "@tauri-apps/api/core";
import { getDatabase } from "./config";
import { ChatConversation } from "@/types";
import { safeLocalStorage } from "@/lib";

// Legacy localStorage key for migration purposes
const LEGACY_CHAT_HISTORY_KEY = "chat_history";

/**
 * Database conversation type (flattened for SQL)
 */
interface DbConversation {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
}

/**
 * Database message type (flattened for SQL)
 */
interface DbMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  pinned_prompt?: string;
  attached_files: string | null; // JSON string
}

/**
 * Safely parse JSON with error handling
 */
function safeJsonParse<T>(jsonString: string | null, fallback: T): T {
  if (!jsonString) return fallback;
  try {
    return JSON.parse(jsonString) as T;
  } catch (error) {
    console.error("Failed to parse JSON:", error);
    return fallback;
  }
}

/**
 * Validate conversation data
 */
function validateConversation(conversation: ChatConversation): boolean {
  if (!conversation.id || typeof conversation.id !== "string") {
    console.error("Invalid conversation: missing or invalid id");
    return false;
  }
  if (!conversation.title || typeof conversation.title !== "string") {
    console.error("Invalid conversation: missing or invalid title");
    return false;
  }
  if (!Array.isArray(conversation.messages)) {
    console.error("Invalid conversation: messages is not an array");
    return false;
  }
  return true;
}

/**
 * Validate message data
 */
function validateMessage(message: any): boolean {
  if (!message.id || typeof message.id !== "string") {
    console.error("Invalid message: missing or invalid id");
    return false;
  }
  if (
    !message.role ||
    !["user", "assistant", "system"].includes(message.role)
  ) {
    console.error("Invalid message: missing or invalid role");
    return false;
  }
  if (typeof message.content !== "string") {
    console.error("Invalid message: content must be a string");
    return false;
  }
  if (typeof message.timestamp !== "number" || message.timestamp < 0) {
    console.error("Invalid message: invalid timestamp");
    return false;
  }
  return true;
}

/**
 * Create a new conversation with transaction safety
 */
export async function createConversation(
  conversation: ChatConversation,
): Promise<ChatConversation> {
  if (
    !validateConversation(conversation) ||
    !conversation.messages.every(validateMessage)
  )
    throw new Error("Invalid conversation data");
  await getDatabase();
  await invoke("save_conversation_atomic", { conversation });
  return conversation;
}

export async function getAllConversations(
  includeAttachments = true,
): Promise<ChatConversation[]> {
  const db = await getDatabase();

  try {
    // Get all conversations
    const conversations = await db.select<DbConversation[]>(
      "SELECT * FROM conversations ORDER BY updated_at DESC",
    );

    if (conversations.length === 0) {
      return [];
    }

    // Get all messages for these conversations in one query
    const conversationIds = conversations.map((c) => c.id);
    const placeholders = conversationIds.map(() => "?").join(",");
    // List views avoid loading every screenshot in the library into memory.
    const columns = includeAttachments
      ? "*"
      : "id, conversation_id, role, content, timestamp, pinned_prompt, NULL AS attached_files";
    const allMessages = await db.select<DbMessage[]>(
      `SELECT ${columns} FROM messages WHERE conversation_id IN (${placeholders}) ORDER BY conversation_id, timestamp ASC`,
      conversationIds,
    );

    // Group messages by conversation_id
    const messagesByConversation = new Map<string, DbMessage[]>();
    for (const msg of allMessages) {
      if (!messagesByConversation.has(msg.conversation_id)) {
        messagesByConversation.set(msg.conversation_id, []);
      }
      messagesByConversation.get(msg.conversation_id)!.push(msg);
    }

    // Build result
    return conversations.map((conv) => ({
      id: conv.id,
      title: conv.title,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
      messages:
        messagesByConversation.get(conv.id)?.map((msg) => ({
          id: msg.id,
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp,
          pinnedPrompt: msg.pinned_prompt,
          attachedFiles: safeJsonParse(msg.attached_files, undefined),
        })) || [],
    }));
  } catch (error) {
    console.error("Failed to get all conversations:", error);
    throw error;
  }
}

/**
 * Get a single conversation by ID
 */
export async function getConversationById(
  id: string,
): Promise<ChatConversation | null> {
  if (!id || typeof id !== "string") {
    console.error("Invalid conversation id");
    return null;
  }

  const db = await getDatabase();

  try {
    // Get conversation
    const conversations = await db.select<DbConversation[]>(
      "SELECT * FROM conversations WHERE id = ?",
      [id],
    );

    if (conversations.length === 0) {
      return null;
    }

    const conv = conversations[0];

    // Get messages
    const messages = await db.select<DbMessage[]>(
      "SELECT * FROM messages WHERE conversation_id = ? ORDER BY timestamp ASC",
      [id],
    );

    return {
      id: conv.id,
      title: conv.title,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
      messages: messages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        timestamp: msg.timestamp,
        pinnedPrompt: msg.pinned_prompt,
        attachedFiles: safeJsonParse(msg.attached_files, undefined),
      })),
    };
  } catch (error) {
    console.error(`Failed to get conversation ${id}:`, error);
    throw error;
  }
}

/**
 * Update a conversation with transaction safety
 */
export async function updateConversation(
  conversation: ChatConversation,
): Promise<ChatConversation> {
  if (
    !validateConversation(conversation) ||
    !conversation.messages.every(validateMessage)
  )
    throw new Error("Invalid conversation data");
  await getDatabase();
  await invoke("save_conversation_atomic", { conversation });
  return conversation;
}

export async function saveConversation(
  conversation: ChatConversation,
): Promise<ChatConversation> {
  if (
    !validateConversation(conversation) ||
    !conversation.messages.every(validateMessage)
  )
    throw new Error("Invalid conversation data");
  await getDatabase();
  await invoke("save_conversation_atomic", { conversation });
  return conversation;
}

export async function deleteConversation(id: string): Promise<boolean> {
  if (!id || typeof id !== "string") {
    console.error("Invalid conversation id");
    return false;
  }

  const db = await getDatabase();

  try {
    const result = await db.execute("DELETE FROM conversations WHERE id = ?", [
      id,
    ]);

    return result.rowsAffected > 0;
  } catch (error) {
    console.error(`Failed to delete conversation ${id}:`, error);
    throw error;
  }
}

/**
 * Delete all conversations and messages
 */
export async function deleteAllConversations(): Promise<void> {
  const db = await getDatabase();

  try {
    // Delete in correct order (messages first due to foreign key)
    await db.execute("DELETE FROM messages");
    await db.execute("DELETE FROM conversations");
  } catch (error) {
    console.error("Failed to delete all conversations:", error);
    throw error;
  }
}

/**
 * Return the user message as the conversation title
 */
export function generateConversationTitle(userMessage: string): string {
  return userMessage.trim();
}

/**
 * Migrate chat history from localStorage to SQLite
 * This function safely moves all existing localStorage chat history to the database
 */
export async function migrateLocalStorageToSQLite(): Promise<{
  success: boolean;
  migratedCount: number;
  error?: string;
}> {
  const migrationKey = "chat_history_migrated_to_sqlite";
  let migratedCount = 0;
  try {
    if (safeLocalStorage.getItem(migrationKey) === "true")
      return { success: true, migratedCount };
    const raw = safeLocalStorage.getItem(LEGACY_CHAT_HISTORY_KEY);
    const conversations = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(conversations))
      throw new Error("Invalid legacy chat history");
    for (const conversation of conversations) {
      if (
        !validateConversation(conversation) ||
        !conversation.messages.every(validateMessage)
      )
        throw new Error(
          "Legacy chat contains invalid data; the original has been retained.",
        );
      if (!(await getConversationById(conversation.id))) {
        await createConversation(conversation);
        migratedCount++;
      }
    }
    safeLocalStorage.setItem(migrationKey, "true");
    safeLocalStorage.removeItem(LEGACY_CHAT_HISTORY_KEY);
    return { success: true, migratedCount };
  } catch (error) {
    return {
      success: false,
      migratedCount,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function countConversations(): Promise<number> { // cheap count for sidebar badge
  const db = await getDatabase();
  const rows = await db.select<{ n: number }[]>("SELECT COUNT(*) AS n FROM conversations");
  return rows[0]?.n ?? 0;
}
