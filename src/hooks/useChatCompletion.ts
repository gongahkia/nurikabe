import { useDraftRecovery } from "./useDraftRecovery";
import type { ContextNotice } from "@/lib/functions/context-budget";
import { editedPromptPrefix } from "@/lib/functions/prompt-prefix";
import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { useApp } from "@/contexts";
import { MAX_FILES } from "@/config";
import {
  fetchAIResponse,
  withAutoRetry,
  saveConversation,
  generateConversationTitle,
  MESSAGE_ID_OFFSET,
  generateMessageId,
  generateRequestId,
  getResponseSettings,
} from "@/lib";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// Types for completion
interface AttachedFile {
  id: string;
  name: string;
  type: string;
  base64: string;
  size: number;
}

interface ChatMessage {
  pinnedPrompt?: string;
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  attachedFiles?: AttachedFile[];
}

interface ChatConversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

interface ChatCompletionState {
  draftConversationId: string;
  pinnedPrompt?: string;
  input: string;
  isLoading: boolean;
  isRetrying?: boolean;
  error: string | null;
  attachedFiles: AttachedFile[];
}

export const useChatCompletion = (
  conversationId: string,
  messages: ChatConversation | null,
  setMessages: (messages: ChatConversation | null) => void,
) => {
  const {
    selectedAIProvider,
    allAiProviders,
    screenshotConfiguration,
    setScreenshotConfiguration,
    selectedSttProvider,
    allSttProviders,
    selectedAudioDevices,
    localFeaturesEnabled,
  } = useApp();

  const [contextNotice, setContextNotice] = useState<ContextNotice | null>(
    null,
  );
  const [state, setState] = useState<ChatCompletionState>({
    draftConversationId: conversationId,
    input: "",
    isLoading: false,
    error: null,
    attachedFiles: [],
  });

  const [partialResponse, setPartialResponse] = useState("");
  const recoverySnapshot = useMemo(
    () =>
      state.draftConversationId === conversationId &&
      (state.input || state.attachedFiles.length)
        ? {
            input: state.input,
            attachedFiles: state.attachedFiles,
            pinnedPrompt: state.pinnedPrompt,
          }
        : null,
    [
      state.input,
      state.attachedFiles,
      state.pinnedPrompt,
      state.draftConversationId,
      conversationId,
    ],
  );
  const { recoveryNotice, flushRecovery } = useDraftRecovery(
    `chat-${conversationId}`,
    recoverySnapshot,
    (draft) => {
      if (
        typeof draft.input !== "string" ||
        !Array.isArray(draft.attachedFiles)
      )
        throw new Error("Invalid saved draft");
      setState((prev) => ({
        ...prev,
        draftConversationId: conversationId,
        input: draft.input,
        attachedFiles: draft.attachedFiles,
        pinnedPrompt: draft.pinnedPrompt,
      }));
    },
  );
  const [micOpen, setMicOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isFilesPopoverOpen, setIsFilesPopoverOpen] = useState(false);
  const [isScreenshotLoading, setIsScreenshotLoading] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const currentRequestIdRef = useRef<string | null>(null);
  const activeConversation = useRef(conversationId);
  activeConversation.current = conversationId;
  const pendingTurn = useRef<{
    input: string;
    files: AttachedFile[];
    conversation: ChatConversation;
    base: ChatConversation | null;
  } | null>(null);
  useEffect(() => {
    setPartialResponse("");
    setContextNotice(null);
    pendingTurn.current = null;
    setState({
      draftConversationId: conversationId,
      input: "",
      pinnedPrompt: "",
      attachedFiles: [],
      error: null,
      isLoading: false,
    });
    return () => {
      abortControllerRef.current?.abort();
      currentRequestIdRef.current = null;
    };
  }, [conversationId]);
  const isProcessingScreenshotRef = useRef(false);
  const screenshotConfigRef = useRef(screenshotConfiguration);
  const hasCheckedPermissionRef = useRef(false);
  const screenshotInitiatedByThisContext = useRef(false);

  useEffect(() => {
    screenshotConfigRef.current = screenshotConfiguration;
  }, [screenshotConfiguration]);

  const scrollToBottom = () => {
    const responseSettings = getResponseSettings();
    if (responseSettings.autoScroll) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const setInput = useCallback((value: string, insertedPrompt?: string) => {
    setState((prev) => ({
      ...prev,
      input: value,
      pinnedPrompt: insertedPrompt
        ? [insertedPrompt, prev.pinnedPrompt].filter(Boolean).join("\n\n")
        : editedPromptPrefix(prev.input, value, prev.pinnedPrompt ?? ""),
    }));
  }, []);

  const addFile = useCallback(async (file: File) => {
    try {
      const base64 = await fileToBase64(file);
      const attachedFile: AttachedFile = {
        id: Date.now().toString(),
        name: file.name,
        type: file.type,
        base64,
        size: file.size,
      };

      setState((prev) => ({
        ...prev,
        attachedFiles: [...prev.attachedFiles, attachedFile],
      }));
    } catch (error) {
      console.error("Failed to process file:", error);
    }
  }, []);

  const removeFile = useCallback((fileId: string) => {
    setState((prev) => ({
      ...prev,
      attachedFiles: prev.attachedFiles.filter((f) => f.id !== fileId),
    }));
  }, []);

  const clearFiles = useCallback(() => {
    setState((prev) => ({ ...prev, attachedFiles: [] }));
  }, []);

  const submit = useCallback(
    async (speechText?: string, suppliedFiles?: AttachedFile[]) => {
      const input = speechText || state.input;
      if (!input.trim() || currentRequestIdRef.current) return;
      const requestId = generateRequestId();
      currentRequestIdRef.current = requestId;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const current = () =>
        currentRequestIdRef.current === requestId &&
        activeConversation.current === conversationId &&
        !controller.signal.aborted;
      const cached = pendingTurn.current;
      const base =
        cached?.base ?? (messages?.id === conversationId ? messages : null);
      const files = suppliedFiles ?? state.attachedFiles;
      setState((prev) => ({
        ...prev,
        input,
        attachedFiles: files,
        isLoading: true,
        isRetrying: false,
        error: null,
      }));
      await flushRecovery({
        input,
        attachedFiles: files,
        pinnedPrompt: state.pinnedPrompt,
      });
      let completed = false;
      let partial = "";
      setPartialResponse("");
      try {
        let conversation =
          cached?.input === input &&
          cached.files.map((f) => f.id).join() === files.map((f) => f.id).join()
            ? cached.conversation
            : null;
        if (!conversation) {
          const provider = allAiProviders.find(
            (p) => p.id === selectedAIProvider.provider,
          );
          if (!provider)
            throw new Error("Please select a valid AI provider in settings");
          const timestamp = Date.now();
          const userMsg: ChatMessage = {
            id: generateMessageId("user", timestamp),
            role: "user",
            content: input,
            pinnedPrompt:
              state.pinnedPrompt && input.startsWith(state.pinnedPrompt)
                ? state.pinnedPrompt
                : "",
            attachedFiles: files,
            timestamp,
          };
          const assistantMsg: ChatMessage = {
            id: generateMessageId("assistant", timestamp + MESSAGE_ID_OFFSET),
            role: "assistant",
            content: "",
            timestamp: timestamp + MESSAGE_ID_OFFSET,
          };
          const history = [...(base?.messages ?? [])].sort(
            (a, b) => a.timestamp - b.timestamp,
          );
          for await (const chunk of withAutoRetry(() => fetchAIResponse({
            onContextUpdate: setContextNotice,
            provider,
            selectedProvider: selectedAIProvider,
            history,
            userMessage: input,
            imagesBase64: files
              .filter((f) => f.type.startsWith("image/"))
              .map((f) => `data:${f.type};base64,${f.base64}`),
            signal: controller.signal,
          }), { signal: controller.signal, onRetry: () => setState((prev) => ({ ...prev, isRetrying: true })) })) {
            if (!current()) return;
            if (!partial) setState((prev) => ({ ...prev, isRetrying: false }));
            assistantMsg.content += chunk;
            partial = assistantMsg.content;
            setMessages({
              id: conversationId,
              title: base?.title || generateConversationTitle(input),
              createdAt: base?.createdAt || timestamp,
              updatedAt: timestamp,
              messages: [...history, userMsg, { ...assistantMsg }],
            });
            scrollToBottom();
          }
          if (!current()) return;
          conversation = {
            id: conversationId,
            title: base?.title || generateConversationTitle(input),
            createdAt: base?.createdAt || timestamp,
            updatedAt: timestamp,
            messages: [...history, userMsg, assistantMsg],
          };
          pendingTurn.current = { input, files, conversation, base };
        }
        completed = true;
        if (!current()) return;
        await saveConversation(conversation);
        if (!current()) return;
        setMessages(conversation);
        pendingTurn.current = null;
        setState((prev) => ({
          ...prev,
          input: "",
          pinnedPrompt: "",
          attachedFiles: [],
        }));
        inputRef.current?.focus();
      } catch (error) {
        if (current()) {
          if (!completed) {
            setMessages(base);
            setPartialResponse(partial);
          }
          setState((prev) => ({
            ...prev,
            error: completed
              ? "Failed to save conversation. Your draft is preserved; send again to retry saving."
              : error instanceof Error
                ? error.message
                : String(error),
          }));
        }
      } finally {
        if (current()) {
          currentRequestIdRef.current = null;
          setState((prev) => ({ ...prev, isLoading: false }));
        }
      }
    },
    [
      state.input,
      state.pinnedPrompt,
      state.attachedFiles,
      messages,
      conversationId,
      selectedAIProvider,
      allAiProviders,
      setMessages,
    ],
  );

  const cancel = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    currentRequestIdRef.current = null;
    setState((prev) => ({ ...prev, isLoading: false }));
  }, []);

  // Helper function to convert file to base64
  const fileToBase64 = useCallback(async (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const base64 = (reader.result as string)?.split(",")[1] || "";
        resolve(base64);
      };
      reader.onerror = reject;
    });
  }, []);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);

    files.forEach((file) => {
      if (
        file.type.startsWith("image/") &&
        state.attachedFiles.length < MAX_FILES
      ) {
        addFile(file);
      }
    });

    // Reset input so same file can be selected again
    e.target.value = "";
  };

  const handleScreenshotSubmit = useCallback(
    async (base64: string, prompt?: string) => {
      if (currentRequestIdRef.current) return;
      if (state.attachedFiles.length >= MAX_FILES) {
        setState((prev) => ({
          ...prev,
          error: `You can only upload ${MAX_FILES} files`,
        }));
        return;
      }

      try {
        if (prompt) {
          // Auto mode: Submit directly to AI with screenshot
          const attachedFile: AttachedFile = {
            id: Date.now().toString(),
            name: `screenshot_${Date.now()}.png`,
            type: "image/png",
            base64: base64,
            size: base64.length,
          };

          // Store files temporarily and submit
          setState((prev) => ({
            ...prev,
            attachedFiles: [...prev.attachedFiles, attachedFile],
            input: prompt,
          }));

          // Submit with the prompt and screenshot
          await submit(prompt, [...state.attachedFiles, attachedFile]);
        } else {
          // Manual mode: Add to attached files
          const attachedFile: AttachedFile = {
            id: Date.now().toString(),
            name: `screenshot_${Date.now()}.png`,
            type: "image/png",
            base64: base64,
            size: base64.length,
          };

          setState((prev) => ({
            ...prev,
            attachedFiles: [...prev.attachedFiles, attachedFile],
          }));
        }
      } catch (error) {
        console.error("Failed to process screenshot:", error);
        setState((prev) => ({
          ...prev,
          error:
            error instanceof Error
              ? error.message
              : "An error occurred processing screenshot",
          isLoading: false,
        }));
      }
    },
    [state.attachedFiles.length, submit],
  );

  const onRemoveAllFiles = () => {
    clearFiles();
    setIsFilesPopoverOpen(false);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!state.isLoading && state.input.trim()) {
        submit();
      }
    }
  };

  const handlePaste = useCallback(
    async (e: React.ClipboardEvent) => {
      // Check if clipboard contains images
      const items = e.clipboardData?.items;
      if (!items) return;

      const hasImages = Array.from(items).some((item) =>
        item.type.startsWith("image/"),
      );

      // If we have images, prevent default text pasting and process images
      if (hasImages) {
        e.preventDefault();

        const processedFiles: File[] = [];

        Array.from(items).forEach((item) => {
          if (
            item.type.startsWith("image/") &&
            state.attachedFiles.length + processedFiles.length < MAX_FILES
          ) {
            const file = item.getAsFile();
            if (file) {
              processedFiles.push(file);
            }
          }
        });

        // Process all files
        await Promise.all(processedFiles.map((file) => addFile(file)));
      }
    },
    [state.attachedFiles.length, addFile],
  );

  const captureScreenshot = useCallback(async () => {
    if (!handleScreenshotSubmit) return;

    const config = screenshotConfigRef.current;

    // Mark that this context initiated the screenshot
    screenshotInitiatedByThisContext.current = true;

    setIsScreenshotLoading(true);

    try {
      // Check screen recording permission on macOS
      const platform = navigator.platform.toLowerCase();
      if (platform.includes("mac") && !hasCheckedPermissionRef.current) {
        const {
          checkScreenRecordingPermission,
          requestScreenRecordingPermission,
        } = await import("tauri-plugin-macos-permissions-api");

        const hasPermission = await checkScreenRecordingPermission();

        if (!hasPermission) {
          // Request permission
          await requestScreenRecordingPermission();

          // Wait a moment and check again
          await new Promise((resolve) => setTimeout(resolve, 2000));

          const hasPermissionNow = await checkScreenRecordingPermission();

          if (!hasPermissionNow) {
            setState((prev) => ({
              ...prev,
              error:
                "Screen Recording permission required. Please enable it by going to System Settings > Privacy & Security > Screen & System Audio Recording. If you don't see nurikabe in the list, click the '+' button to add it. If it's already listed, make sure it's enabled. Then restart the app.",
            }));
            setIsScreenshotLoading(false);
            screenshotInitiatedByThisContext.current = false;
            return;
          }
        }
        hasCheckedPermissionRef.current = true;
      }

      if (config.enabled) {
        const base64 = await invoke("capture_to_base64");

        if (config.mode === "auto") {
          // Auto mode: Submit directly to AI with the configured prompt
          await handleScreenshotSubmit(base64 as string, config.autoPrompt);
        } else if (config.mode === "manual") {
          // Manual mode: Add to attached files without prompt
          await handleScreenshotSubmit(base64 as string);
        }
        // Reset flag after processing
        screenshotInitiatedByThisContext.current = false;
      } else {
        // Selection Mode: Open overlay to select an area
        // Only allow if user has active license
        if (!localFeaturesEnabled) {
          setState((prev) => ({
            ...prev,
            error: "Selection mode requires an active license",
          }));
          setIsScreenshotLoading(false);
          screenshotInitiatedByThisContext.current = false;
          return;
        }
        isProcessingScreenshotRef.current = false;
        await invoke("start_screen_capture");
      }
    } catch (error) {
      setState((prev) => ({
        ...prev,
        error: "Failed to capture screenshot. Please try again.",
      }));
      isProcessingScreenshotRef.current = false;
      screenshotInitiatedByThisContext.current = false;
    } finally {
      if (config.enabled) {
        setIsScreenshotLoading(false);
      }
    }
  }, [handleScreenshotSubmit, localFeaturesEnabled]);

  useEffect(() => {
    let unlisten: any;

    const setupListener = async () => {
      unlisten = await listen("captured-selection", async (event: any) => {
        // Only process if this context initiated the screenshot
        if (!screenshotInitiatedByThisContext.current) {
          return;
        }

        if (isProcessingScreenshotRef.current) {
          return;
        }

        isProcessingScreenshotRef.current = true;
        const base64 = event.payload;
        const config = screenshotConfigRef.current;

        try {
          if (config.mode === "auto") {
            // Auto mode: Submit directly to AI with the configured prompt
            await handleScreenshotSubmit(base64 as string, config.autoPrompt);
          } else if (config.mode === "manual") {
            // Manual mode: Add to attached files without prompt
            await handleScreenshotSubmit(base64 as string);
          }
        } catch (error) {
          console.error("Error processing selection:", error);
        } finally {
          setIsScreenshotLoading(false);
          screenshotInitiatedByThisContext.current = false;
          setTimeout(() => {
            isProcessingScreenshotRef.current = false;
          }, 100);
        }
      });
    };

    setupListener();

    return () => {
      if (unlisten) {
        unlisten();
      }
    };
  }, [handleScreenshotSubmit]);

  useEffect(() => {
    const unlisten = listen("capture-closed", () => {
      setIsScreenshotLoading(false);
      isProcessingScreenshotRef.current = false;
      screenshotInitiatedByThisContext.current = false;
    });

    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Cleanup abort controller on unmount
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      currentRequestIdRef.current = null;
    };
  }, []);

  return {
    recoveryNotice,
    contextNotice,
    partialResponse,
    input: state.input,
    setInput,
    isLoading: state.isLoading,
    isRetrying: !!state.isRetrying,
    error: state.error,
    attachedFiles: state.attachedFiles,
    addFile,
    removeFile,
    clearFiles,
    submit,
    cancel,
    setState,
    isRecording,
    setIsRecording,
    micOpen,
    setMicOpen,
    screenshotConfiguration,
    setScreenshotConfiguration,
    handleScreenshotSubmit,
    handleFileSelect,
    handleKeyPress,
    handlePaste,
    isFilesPopoverOpen,
    setIsFilesPopoverOpen,
    onRemoveAllFiles,
    inputRef,
    captureScreenshot,
    isScreenshotLoading,
    messagesEndRef,
    selectedSttProvider,
    allSttProviders,
    selectedAudioDevices,
    localFeaturesEnabled,
  };
};
