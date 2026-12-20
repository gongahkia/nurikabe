import { getItem } from "@/lib/personal-keys";
import {
  buildDynamicMessages,
  deepVariableReplacer,
  extractVariables,
  getByPath,
  getStreamingContent,
} from "./common.function";
import { Message, TYPE_PROVIDER } from "@/types";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { isTauri } from "@tauri-apps/api/core";
import { requestDeadline } from "./request-deadline";
import { budgetContext, type ContextNotice } from "./context-budget";
import { cliPrompt, cliResponse } from "./cli-response.function";
import {
  completionStatus,
  checkCompletionReason,
  readResponseStream,
} from "./response-stream";
import curl2Json from "@bany/curl-to-json";
import { getResponseSettings, RESPONSE_LENGTHS, LANGUAGES } from "@/lib";
import { MARKDOWN_FORMATTING_INSTRUCTIONS } from "@/config/constants";

function buildEnhancedSystemPrompt(baseSystemPrompt?: string): string {
  const responseSettings = getResponseSettings();
  const prompts: string[] = [];

  if (baseSystemPrompt) {
    prompts.push(baseSystemPrompt);
  }

  const lengthOption = RESPONSE_LENGTHS.find(
    (l) => l.id === responseSettings.responseLength,
  );
  if (lengthOption?.prompt?.trim()) {
    prompts.push(lengthOption.prompt);
  }

  const languageOption = LANGUAGES.find(
    (l) => l.id === responseSettings.language,
  );
  if (languageOption?.prompt?.trim()) {
    prompts.push(languageOption.prompt);
  }

  // Add markdown formatting instructions
  prompts.push(MARKDOWN_FORMATTING_INSTRUCTIONS);

  return prompts.join(" ");
}

export async function* fetchAIResponse(params: {
  provider: TYPE_PROVIDER | undefined;
  selectedProvider: {
    provider: string;
    variables: Record<string, string>;
  };
  systemPrompt?: string;
  history?: Message[];
  userMessage: string;
  imagesBase64?: string[];
  signal?: AbortSignal;
  onContextUpdate?: (notice: ContextNotice | null) => void;
}): AsyncIterable<string> {
  const settings = getResponseSettings();
  const deadline = requestDeadline(params.signal, {
    firstResponseMs: (settings.firstResponseSeconds ?? 45) * 1000,
    idleMs: (settings.idleSeconds ?? 60) * 1000,
    totalMs: (settings.requestSeconds ?? 300) * 1000,
  });
  try {
    const {
      provider,
      selectedProvider: configuredProvider,
      systemPrompt,
      history = [],
      userMessage,
      imagesBase64 = [],
    } = params;

    const selectedProvider = {
      ...configuredProvider,
      variables: { ...configuredProvider.variables },
    };
    for (const [key, value] of Object.entries(selectedProvider.variables)) {
      if (value.startsWith("@keychain:")) {
        const secret = await deadline.wait(getItem(value.slice(10)));
        if (!secret)
          throw new Error(
            "The saved API key could not be read from the system keyring. Save it again in Setup.",
          );
        selectedProvider.variables[key] = secret;
      }
    }

    // Check if already aborted
    deadline.signal.throwIfAborted();

    const enhancedSystemPrompt = buildEnhancedSystemPrompt(systemPrompt);

    if (!provider) {
      throw new Error(`Provider not provided`);
    }
    if (!selectedProvider) {
      throw new Error(`Selected provider not provided`);
    }

    if (provider.cli) { // local agent CLI, no curl template
      if (!userMessage) throw new Error("User message is required");
      if (imagesBase64.length > 6) throw new Error("Remove extra attachments: at most six images can be sent at once.");
      const context = budgetContext(history, userMessage, enhancedSystemPrompt, settings.contextCharacters ?? 48000, imagesBase64.length);
      params.onContextUpdate?.(context.notice);
      yield* cliResponse({
        cli: provider.cli,
        model: selectedProvider.variables.model,
        system: enhancedSystemPrompt,
        prompt: cliPrompt(context.history, userMessage),
        images: imagesBase64,
        signal: deadline.signal,
        activity: () => deadline.activity(),
        wait: (x) => deadline.wait(x),
      });
      return;
    }

    let curlJson;
    try {
      curlJson = curl2Json(provider.curl);
    } catch (error) {
      throw new Error(
        `Failed to parse curl: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const extractedVariables = extractVariables(provider.curl);
    const requiredVars = extractedVariables.filter(
      ({ key }) => key !== "SYSTEM_PROMPT" && key !== "TEXT" && key !== "IMAGE",
    );
    for (const { key } of requiredVars) {
      if (
        !selectedProvider.variables?.[key] ||
        selectedProvider.variables[key].trim() === ""
      ) {
        throw new Error(
          `Missing required variable: ${key}. Please configure it in settings.`,
        );
      }
    }

    if (!userMessage) {
      throw new Error("User message is required");
    }
    if (imagesBase64.length > 6)
      throw new Error(
        "Remove extra attachments: at most six images can be sent at once.",
      );
    if (imagesBase64.length > 0 && !provider.curl.includes("{{IMAGE}}")) {
      throw new Error(
        `Provider ${provider?.id ?? "unknown"} does not support image input`,
      );
    }

    const context = budgetContext(
      history,
      userMessage,
      enhancedSystemPrompt,
      settings.contextCharacters ?? 48000,
      imagesBase64.length,
    );
    params.onContextUpdate?.(context.notice);

    let bodyObj: any = curlJson.data
      ? JSON.parse(JSON.stringify(curlJson.data))
      : {};
    const allVariables = {
      ...Object.fromEntries(
        Object.entries(selectedProvider.variables)
          .filter(
            ([key]) =>
              !["TEXT", "IMAGE", "SYSTEM_PROMPT"].includes(key.toUpperCase()),
          )
          .map(([key, value]) => [key.toUpperCase(), value]),
      ),
      SYSTEM_PROMPT: enhancedSystemPrompt || "",
    };

    bodyObj = deepVariableReplacer(bodyObj, allVariables);
    const messagesKey = Object.keys(bodyObj).find((key) =>
      ["messages", "contents", "conversation", "history"].includes(key),
    );

    if (messagesKey && Array.isArray(bodyObj[messagesKey])) {
      const finalMessages = buildDynamicMessages(
        bodyObj[messagesKey],
        context.history,
        userMessage,
        imagesBase64,
      );
      bodyObj[messagesKey] = finalMessages;
    }

    let url = deepVariableReplacer(curlJson.url || "", allVariables);

    const headers = deepVariableReplacer(curlJson.header || {}, allVariables);
    headers["Content-Type"] = "application/json";

    if (provider?.streaming) {
      if (typeof bodyObj === "object" && bodyObj !== null) {
        const streamKey = Object.keys(bodyObj).find(
          (k) => k.toLowerCase() === "stream",
        );
        if (streamKey) {
          bodyObj[streamKey] = true;
        } else {
          bodyObj.stream = true;
        }
      }
    }

    const fetchFunction = isTauri() ? tauriFetch : fetch;
    const response = await deadline.wait(
      fetchFunction(url, {
        method: curlJson.method || "POST",
        headers,
        body: curlJson.method === "GET" ? undefined : JSON.stringify(bodyObj),
        signal: deadline.signal,
      }),
    );
    deadline.activity();
    if (!response.ok) {
      const detail = (await deadline.wait(response.text())).slice(0, 500);
      throw new Error(
        `API request failed (${response.status}): ${detail || response.statusText}`,
      );
    }
    if (!provider.streaming) {
      const json = await deadline.wait(response.json());
      if (json.error) throw new Error(json.error.message || String(json.error));
      const content = getByPath(json, provider.responseContentPath || "");
      if (typeof content !== "string" || !content.trim())
        throw new Error("The provider returned an empty response.");
      yield content;
      checkCompletionReason(completionStatus(json).reason);
      return;
    }
    yield* readResponseStream(
      response,
      (parsed) =>
        getStreamingContent(parsed, provider.responseContentPath || "") || "",
      deadline.signal,
      () => deadline.activity(),
      (read) => deadline.wait(read),
    );
  } catch (error) {
    if (params.signal?.aborted)
      throw new DOMException("Request cancelled", "AbortError");
    if (deadline.signal.aborted) throw deadline.signal.reason;
    throw error;
  } finally {
    deadline.dispose();
  }
}
