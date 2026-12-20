import openai from "@/assets/providers/openai.png";
import anthropic from "@/assets/providers/anthropic.png";
import grok from "@/assets/providers/grok.png";
import gemini from "@/assets/providers/gemini.png";
import mistral from "@/assets/providers/mistral.png";
import groq from "@/assets/providers/groq.png";
import openrouter from "@/assets/providers/openrouter.png";
import ollama from "@/assets/providers/ollama.png";
import claudecode from "@/assets/providers/claudecode.png";
import codex from "@/assets/providers/codex.png";
import opencode from "@/assets/providers/opencode.png";

// icons: Lobe Icons (MIT), see assets/providers/LOBE-ICONS-LICENSE
export type ProviderGroup = "cli" | "api" | "custom";
export const PROVIDER_META: Record<string, { label: string; icon?: string }> = {
  openai: { label: "OpenAI", icon: openai },
  claude: { label: "Anthropic", icon: anthropic },
  grok: { label: "xAI Grok", icon: grok },
  gemini: { label: "Gemini", icon: gemini },
  mistral: { label: "Mistral", icon: mistral },
  cohere: { label: "Cohere" },
  groq: { label: "Groq", icon: groq },
  perplexity: { label: "Perplexity" },
  openrouter: { label: "OpenRouter", icon: openrouter },
  ollama: { label: "Ollama", icon: ollama },
  "cli-claude": { label: "Claude Code", icon: claudecode },
  "cli-codex": { label: "Codex", icon: codex },
  "cli-gemini": { label: "Gemini CLI", icon: gemini },
  "cli-opencode": { label: "OpenCode", icon: opencode },
  "openai-whisper": { label: "OpenAI Whisper", icon: openai },
  "local-whisper": { label: "Local Whisper", icon: openai },
};
export const providerMeta = (id?: string) => PROVIDER_META[id ?? ""] ?? { label: id || "Custom" };
