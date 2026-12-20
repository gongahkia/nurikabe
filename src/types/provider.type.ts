export interface TYPE_PROVIDER {
  id?: string;
  streaming?: boolean;
  responseContentPath?: string;
  isCustom?: boolean;
  curl: string;
  cli?: "claude" | "codex" | "gemini" | "opencode"; // local agent CLI instead of curl
}
