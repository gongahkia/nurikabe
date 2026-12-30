import { useDraftRecovery } from "./useDraftRecovery";
import type { ContextNotice } from "@/lib/functions/context-budget";
import { editedPromptPrefix } from "@/lib/functions/prompt-prefix";
import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { useWindowResize } from "./useWindow";
import { useGlobalShortcuts } from "@/hooks";
import { MAX_FILES } from "@/config";
import { useApp } from "@/contexts";
import {
  fetchAIResponse,
  withAutoRetry,
  saveConversation,
  getConversationById,
  generateConversationTitle,
  shouldUseHostedAPI,
  MESSAGE_ID_OFFSET,
  generateConversationId,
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

interface CompletionState {
  pinnedPrompt?: string;
  input: string;
  response: string;
  isLoading: boolean;
  isRetrying?: boolean;
  error: string | null;
  attachedFiles: AttachedFile[];
  currentConversationId: string | null;
  conversationHistory: ChatMessage[];
}

export const useCompletion = () => {
  const {
    selectedAIProvider,
    allAiProviders,
    screenshotConfiguration,
    setScreenshotConfiguration,
  } = useApp();
  const globalShortcuts = useGlobalShortcuts();

  const [contextNotice, setContextNotice] = useState<ContextNotice | null>(
    null,
  );
  const [state, setState] = useState<CompletionState>({
    input: "",
    response: "",
    isLoading: false,
    error: null,
    attachedFiles: [],
    currentConversationId: null,
    conversationHistory: [],
  });
  const recoverySnapshot = useMemo(
    () =>
      state.input || state.attachedFiles.length
        ? {
            input: state.input,
            attachedFiles: state.attachedFiles,
            pinnedPrompt: state.pinnedPrompt,
            conversationId: state.currentConversationId,
          }
        : null,
    [
      state.input,
      state.attachedFiles,
      state.pinnedPrompt,
      state.currentConversationId,
    ],
  );
  const { recoveryNotice, flushRecovery, dismissRecovery } = useDraftRecovery(
    "overlay",
    recoverySnapshot,
    async (draft, isCurrent) => {
      if (
        typeof draft.input !== "string" ||
        !Array.isArray(draft.attachedFiles)
      )
        throw new Error("Invalid saved draft");
      const conversation = draft.conversationId
        ? await getConversationById(draft.conversationId)
        : null;
      if (!isCurrent()) return false;
      setState((prev) => ({
        ...prev,
        input: draft.input,
        attachedFiles: draft.attachedFiles,
        pinnedPrompt: draft.pinnedPrompt,
        currentConversationId: conversation?.id ?? null,
        conversationHistory: conversation?.messages ?? [],
      }));
      if (draft.conversationId && !conversation)
        return "Recovered your draft as a new chat because the original conversation was deleted. Review before sending.";
    },
  );
  const [micOpen, setMicOpen] = useState(false);
  const [enableVAD, setEnableVAD] = useState(false);
  const [messageHistoryOpen, setMessageHistoryOpen] = useState(false);
  const [isFilesPopoverOpen, setIsFilesPopoverOpen] = useState(false);
  const [isPromptPickerOpen, setIsPromptPickerOpen] = useState(false);
  const [isScreenshotLoading, setIsScreenshotLoading] = useState(false);
  const keepEngaged = false; // chats are always persistent; new chat via button or ctrl+k
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const isProcessingScreenshotRef = useRef(false);
  const screenshotConfigRef = useRef(screenshotConfiguration);
  const hasCheckedPermissionRef = useRef(false);
  const screenshotInitiatedByThisContext = useRef(false);

  const { resizeWindow } = useWindowResize();

  useEffect(() => {
    screenshotConfigRef.current = screenshotConfiguration;
  }, [screenshotConfiguration]);

  const scrollAreaRef = useRef<HTMLDivElement>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const currentRequestIdRef = useRef<string | null>(null);

  const pendingTurn = useRef<{
    input: string;
    response: string;
    files: AttachedFile[];
    conversation?: ChatConversation;
  } | null>(null);
  const selectionVersion = useRef(0);

  const setInput = useCallback((value: string, insertedPrompt?: string) => {
    setState((prev) => ({
      ...prev,
      input: value,
      pinnedPrompt: insertedPrompt
        ? [insertedPrompt, prev.pinnedPrompt].filter(Boolean).join("\n\n")
        : editedPromptPrefix(prev.input, value, prev.pinnedPrompt ?? ""),
    }));
  }, []);

  const setResponse = useCallback((value: string) => {
    setState((prev) => ({ ...prev, response: value }));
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
    async (speechText?: string) => {
      const input = speechText || state.input;
      if (!input.trim() || currentRequestIdRef.current) return;
      selectionVersion.current++;
      const requestId = generateRequestId();
      currentRequestIdRef.current = requestId;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const current = () =>
        currentRequestIdRef.current === requestId && !controller.signal.aborted;
      setState((prev) => ({
        ...prev,
        input,
        isLoading: true,
        isRetrying: false,
        error: null,
        response: "",
      }));
      try {
        await flushRecovery({
          input,
          attachedFiles: state.attachedFiles,
          pinnedPrompt: state.pinnedPrompt,
          conversationId: state.currentConversationId,
        });
        const provider = allAiProviders.find(
          (p) => p.id === selectedAIProvider.provider,
        );
        if (!provider)
          throw new Error("Please select a valid AI provider in settings");
        const cached = pendingTurn.current;
        let fullResponse =
          cached?.input === input &&
          cached.files.map((f) => f.id).join() ===
            state.attachedFiles.map((f) => f.id).join()
            ? cached.response
            : "";
        if (fullResponse)
          setState((prev) => ({ ...prev, response: fullResponse }));
        else {
          for await (const chunk of withAutoRetry(() => fetchAIResponse({
            onContextUpdate: setContextNotice,
            provider,
            selectedProvider: selectedAIProvider,
            history: [...state.conversationHistory].sort(
              (a, b) => a.timestamp - b.timestamp,
            ),
            userMessage: input,
            imagesBase64: state.attachedFiles
              .filter((f) => f.type.startsWith("image/"))
              .map((f) => `data:${f.type};base64,${f.base64}`),
            signal: controller.signal,
          }), { signal: controller.signal, onRetry: () => setState((prev) => ({ ...prev, isRetrying: true })) })) {
            if (!current()) return;
            fullResponse += chunk;
            setState((prev) => ({ ...prev, response: fullResponse }));
          }
        }
        if (!current()) return;
        await saveCurrentConversation(
          input,
          fullResponse,
          state.attachedFiles,
          requestId,
        );
        if (!current()) return;
        pendingTurn.current = null;
        setState((prev) => ({
          ...prev,
          input: "",
          pinnedPrompt: "",
          attachedFiles: [],
        }));
        inputRef.current?.focus();
      } catch (error) {
        if (current())
          setState((prev) => ({
            ...prev,
            error: error instanceof Error ? error.message : String(error),
          }));
      } finally {
        if (currentRequestIdRef.current === requestId) {
          currentRequestIdRef.current = null;
          setState((prev) => ({ ...prev, isLoading: false }));
        }
      }
    },
    [
      state.input,
      state.pinnedPrompt,
      state.attachedFiles,
      state.currentConversationId,
      state.conversationHistory,
      selectedAIProvider,
      allAiProviders,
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

  const reset = useCallback(() => {
    // Don't reset if keep engaged mode is active
    if (keepEngaged) {
      return;
    }
    cancel();
    dismissRecovery();
    setContextNotice(null);
    setState((prev) => ({
      ...prev,
      input: "",
      pinnedPrompt: "",
      response: "",
      error: null,
      attachedFiles: [],
    }));
  }, [cancel, keepEngaged]);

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

  // Note: saveConversation, getConversationById, and generateConversationTitle
  // are now imported from lib/database/chat-history.action.ts

  const loadConversation = useCallback((conversation: ChatConversation) => {
    selectionVersion.current++;
    cancel();
    pendingTurn.current = null;
    dismissRecovery();
    setContextNotice(null);
    setState((prev) => ({
      ...prev,
      attachedFiles: [],
      currentConversationId: conversation.id,
      conversationHistory: conversation.messages,
      input: "",
      pinnedPrompt: "",
      response: "",
      error: null,
      isLoading: false,
    }));
  }, []);

  const startNewConversation = useCallback(() => {
    selectionVersion.current++;
    cancel();
    pendingTurn.current = null;
    dismissRecovery();
    setContextNotice(null);
    setState((prev) => ({
      ...prev,
      currentConversationId: null,
      conversationHistory: [],
      input: "",
      pinnedPrompt: "",
      response: "",
      error: null,
      isLoading: false,
      attachedFiles: [],
    }));
  }, []);

  const saveCurrentConversation = useCallback(
    async (
      userMessage: string,
      assistantResponse: string,
      attachedFiles: AttachedFile[],
      requestId: string,
    ) => {
      const current = () => currentRequestIdRef.current === requestId;
      if (!current()) return;
      // Validate inputs
      if (!userMessage || !assistantResponse) {
        throw new Error("Cannot save an empty conversation turn");
      }

      const conversationId =
        state.currentConversationId || generateConversationId("chat");
      const timestamp = Date.now();

      const userMsg: ChatMessage = {
        id: generateMessageId("user", timestamp),
        role: "user",
        content: userMessage,
        pinnedPrompt:
          state.pinnedPrompt && userMessage.startsWith(state.pinnedPrompt)
            ? state.pinnedPrompt
            : "",
        attachedFiles,
        timestamp,
      };

      const assistantMsg: ChatMessage = {
        id: generateMessageId("assistant", timestamp + MESSAGE_ID_OFFSET),
        role: "assistant",
        content: assistantResponse,
        timestamp: timestamp + MESSAGE_ID_OFFSET,
      };

      const newMessages = [...state.conversationHistory]
        .sort((a, b) => a.timestamp - b.timestamp)
        .concat(userMsg, assistantMsg);

      // Get existing conversation if updating
      let existingConversation = null;
      if (state.currentConversationId) {
        try {
          existingConversation = await getConversationById(
            state.currentConversationId,
          );
        } catch (error) {
          console.error("Failed to get existing conversation:", error);
        }
      }

      const title =
        state.conversationHistory.length === 0
          ? generateConversationTitle(userMessage)
          : existingConversation?.title ||
            generateConversationTitle(userMessage);

      if (!current()) return;
      const cached = pendingTurn.current;
      const conversation: ChatConversation =
        cached?.input === userMessage &&
        cached.response === assistantResponse &&
        cached.files.map((f) => f.id).join() ===
          attachedFiles.map((f) => f.id).join() &&
        cached.conversation
          ? cached.conversation
          : {
              id: conversationId,
              title,
              messages: newMessages,
              createdAt: existingConversation?.createdAt || timestamp,
              updatedAt: timestamp,
            };

      pendingTurn.current = {
        input: userMessage,
        response: assistantResponse,
        files: attachedFiles,
        conversation,
      };
      try {
        await saveConversation(conversation);
        if (!current()) return;

        setState((prev) => ({
          ...prev,
          currentConversationId: conversation.id,
          conversationHistory: conversation.messages,
        }));
      } catch (error) {
        if (current())
          setState((prev) => ({
            ...prev,
            input: userMessage,
            attachedFiles,
            response: assistantResponse,
          }));
        throw new Error(
          "Failed to save conversation. Your draft is preserved; send again to retry saving.",
        );
      }
    },
    [
      state.currentConversationId,
      state.conversationHistory,
      state.pinnedPrompt,
    ],
  );

  // Listen for conversation events from the main ChatHistory component
  useEffect(() => {
    const handleConversationSelected = async (event: any) => {
      console.log(event, "event");
      // Only the conversation ID is passed through the event
      const { id } = event.detail;
      console.log(id, "id");
      if (!id || typeof id !== "string") {
        console.error("No conversation ID provided");
        setState((prev) => ({
          ...prev,
          error: "Invalid conversation selected",
        }));
        return;
      }
      console.log(id, "id");
      const version = ++selectionVersion.current;
      cancel();
      try {
        // Fetch the full conversation from SQLite
        const conversation = await getConversationById(id);

        if (version !== selectionVersion.current) return;
        if (conversation) {
          loadConversation(conversation);
        } else {
          console.error(`Conversation ${id} not found in database`);
          setState((prev) => ({
            ...prev,
            error: "Conversation not found. It may have been deleted.",
          }));
        }
      } catch (error) {
        if (version !== selectionVersion.current) return;
        console.error("Failed to load conversation:", error);
        setState((prev) => ({
          ...prev,
          error: "Failed to load conversation. Please try again.",
        }));
      }
    };

    const handleNewConversation = () => {
      startNewConversation();
    };

    const handleConversationDeleted = (event: any) => {
      const deletedId = event.detail;
      // If the currently active conversation was deleted, start a new one
      if (state.currentConversationId === deletedId) {
        startNewConversation();
      }
    };

    const handleStorageChange = async (e: StorageEvent) => {
      if (e.key === "nurikabe-conversation-selected" && e.newValue) {
        try {
          const data = JSON.parse(e.newValue);
          const { id } = data;
          if (id && typeof id === "string") {
            const version = ++selectionVersion.current;
            cancel();
            const conversation = await getConversationById(id);
            if (version !== selectionVersion.current) return;
            if (conversation) {
              loadConversation(conversation);
            }
          }
        } catch (error) {
          console.error("Failed to parse conversation selection:", error);
        }
      }
    };

    window.addEventListener("conversationSelected", handleConversationSelected);
    window.addEventListener("newConversation", handleNewConversation);
    window.addEventListener("conversationDeleted", handleConversationDeleted);
    window.addEventListener("storage", handleStorageChange);

    return () => {
      window.removeEventListener(
        "conversationSelected",
        handleConversationSelected,
      );
      window.removeEventListener("newConversation", handleNewConversation);
      window.removeEventListener(
        "conversationDeleted",
        handleConversationDeleted,
      );
      window.removeEventListener("storage", handleStorageChange);
    };
  }, [loadConversation, startNewConversation, state.currentConversationId]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const MAX_FILES = 6;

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
      if (state.attachedFiles.length >= MAX_FILES) {
        setState((prev) => ({
          ...prev,
          error: `You can only upload ${MAX_FILES} files`,
        }));
        return;
      }

      try {
        if (prompt) {
          if (currentRequestIdRef.current) return;
          // Auto mode: Submit directly to AI with screenshot
          const attachedFile: AttachedFile = {
            id: Date.now().toString(),
            name: `screenshot_${Date.now()}.png`,
            type: "image/png",
            base64: base64,
            size: base64.length,
          };

          // Generate unique request ID
          selectionVersion.current++;
          const requestId = generateRequestId();
          currentRequestIdRef.current = requestId;

          // Cancel any existing request
          if (abortControllerRef.current) {
            abortControllerRef.current.abort();
          }

          abortControllerRef.current = new AbortController();
          const signal = abortControllerRef.current.signal;

          try {
            // Prepare message history for the AI
            const messageHistory = [...state.conversationHistory]
              .sort((a, b) => a.timestamp - b.timestamp)
              .map((msg) => ({
                role: msg.role,
                content: msg.content,
                pinnedPrompt: msg.pinnedPrompt,
                attachedFiles: msg.attachedFiles,
              }));

            let fullResponse = "";

            const useHostedAPI = await shouldUseHostedAPI();
            // Check if AI provider is configured
            if (!selectedAIProvider.provider && !useHostedAPI) {
              setState((prev) => ({
                ...prev,
                error: "Please select an AI provider in settings",
              }));
              return;
            }

            const provider = allAiProviders.find(
              (p) => p.id === selectedAIProvider.provider,
            );
            if (!provider && !useHostedAPI) {
              setState((prev) => ({
                ...prev,
                error: "Invalid provider selected",
              }));
              return;
            }

            // Clear previous response and set loading state
            setState((prev) => ({
              ...prev,
              input: prompt,
              pinnedPrompt: "",
              isLoading: true,
              isRetrying: false,
              error: null,
              response: "",
            }));

            // Use the fetchAIResponse function with image and signal
            await flushRecovery({
              input: prompt,
              attachedFiles: [...state.attachedFiles, attachedFile],
              pinnedPrompt: undefined,
              conversationId: state.currentConversationId,
            });
            for await (const chunk of withAutoRetry(() => fetchAIResponse({
              onContextUpdate: setContextNotice,
              provider: useHostedAPI ? undefined : provider,
              selectedProvider: selectedAIProvider,
              history: messageHistory,
              userMessage: prompt,
              imagesBase64: [base64],
              signal,
            }), { signal, onRetry: () => setState((prev) => ({ ...prev, isRetrying: true })) })) {
              // Only update if this is still the current request
              if (currentRequestIdRef.current !== requestId || signal.aborted) {
                return; // Request was superseded or cancelled
              }

              fullResponse += chunk;
              setState((prev) => ({
                ...prev,
                response: prev.response + chunk,
              }));
            }

            // Only proceed if this is still the current request
            if (currentRequestIdRef.current !== requestId || signal.aborted) {
              return;
            }

            // Focus input after screenshot AI response is complete
            setTimeout(() => {
              inputRef.current?.focus();
            }, 100);

            // Save the conversation after successful completion
            if (fullResponse) {
              await saveCurrentConversation(
                prompt,
                fullResponse,
                [attachedFile],
                requestId,
              );
              if (currentRequestIdRef.current !== requestId || signal.aborted)
                return;
              pendingTurn.current = null;
              // Clear input after saving
              setState((prev) => ({
                ...prev,
                input: "",
                pinnedPrompt: "",
                attachedFiles: [],
              }));
            }
          } catch (e: any) {
            // Only show error if this is still the current request and not aborted
            if (currentRequestIdRef.current === requestId && !signal.aborted) {
              setState((prev) => ({
                ...prev,
                error: e.message || "An error occurred",
              }));
            }
          } finally {
            // Only update loading state if this is still the current request
            if (currentRequestIdRef.current === requestId && !signal.aborted) {
              currentRequestIdRef.current = null;
              setState((prev) => ({ ...prev, isLoading: false }));
            }
          }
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
    [
      state.attachedFiles.length,
      state.conversationHistory,
      selectedAIProvider,
      allAiProviders,
      saveCurrentConversation,
      inputRef,
    ],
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

  const isPopoverOpen =
    state.isLoading ||
    state.response !== "" ||
    state.error !== null ||
    !!recoveryNotice ||
    keepEngaged;

  useEffect(() => {
    resizeWindow(
      isPopoverOpen ||
        micOpen ||
        messageHistoryOpen ||
        isFilesPopoverOpen ||
        isPromptPickerOpen,
    );
  }, [
    isPopoverOpen,
    micOpen,
    messageHistoryOpen,
    resizeWindow,
    isFilesPopoverOpen,
    isPromptPickerOpen,
  ]);

  // Auto scroll to bottom when a question is sent, its response updates, or it fails
  useEffect(() => {
    const responseSettings = getResponseSettings();
    if (
      !keepEngaged &&
      (state.response || state.isLoading || state.error) &&
      scrollAreaRef.current &&
      responseSettings.autoScroll
    ) {
      const scrollElement = scrollAreaRef.current.querySelector(
        "[data-radix-scroll-area-viewport]",
      );
      if (scrollElement) {
        scrollElement.scrollTo({
          top: scrollElement.scrollHeight,
          behavior: "smooth",
        });
      }
    }
  }, [state.response, state.isLoading, state.error, keepEngaged]);

  // Keyboard arrow key support for scrolling
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isPopoverOpen) return;

      const activeScrollRef = scrollAreaRef.current || scrollAreaRef.current;
      const scrollElement = activeScrollRef?.querySelector(
        "[data-radix-scroll-area-viewport]",
      ) as HTMLElement;

      if (!scrollElement) return;

      const scrollAmount = 100; // pixels to scroll

      if (e.key === "ArrowDown") {
        e.preventDefault();
        scrollElement.scrollBy({ top: scrollAmount, behavior: "smooth" });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        scrollElement.scrollBy({ top: -scrollAmount, behavior: "smooth" });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isPopoverOpen, scrollAreaRef]);

  // cmd/ctrl+k starts a new chat
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        startNewConversation();
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startNewConversation]);

  const captureScreenshot = useCallback(async () => {
    if (!handleScreenshotSubmit) return;

    const config = screenshotConfigRef.current;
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
        screenshotInitiatedByThisContext.current = false;
      } else {
        // Selection Mode: Open overlay to select an area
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
  }, [handleScreenshotSubmit]);

  useEffect(() => {
    let unlisten: any;

    const setupListener = async () => {
      unlisten = await listen("captured-selection", async (event: any) => {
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

  const toggleRecording = useCallback(() => {
    setEnableVAD(!enableVAD);
    setMicOpen(!micOpen);
  }, [enableVAD, micOpen]);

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

  // register callbacks for global shortcuts
  useEffect(() => {
    globalShortcuts.registerAudioCallback(toggleRecording);
    globalShortcuts.registerInputRef(inputRef.current);
    globalShortcuts.registerScreenshotCallback(captureScreenshot);
  }, [
    globalShortcuts.registerAudioCallback,
    globalShortcuts.registerInputRef,
    globalShortcuts.registerScreenshotCallback,
    toggleRecording,
    captureScreenshot,
    inputRef,
  ]);

  return {
    recoveryNotice,
    contextNotice,
    input: state.input,
    setInput,
    response: state.response,
    setResponse,
    isLoading: state.isLoading,
    isRetrying: !!state.isRetrying,
    error: state.error,
    attachedFiles: state.attachedFiles,
    addFile,
    removeFile,
    clearFiles,
    submit,
    cancel,
    reset,
    setState,
    enableVAD,
    setEnableVAD,
    micOpen,
    setMicOpen,
    currentConversationId: state.currentConversationId,
    conversationHistory: state.conversationHistory,
    loadConversation,
    startNewConversation,
    messageHistoryOpen,
    setMessageHistoryOpen,
    screenshotConfiguration,
    setScreenshotConfiguration,
    handleScreenshotSubmit,
    handleFileSelect,
    handleKeyPress,
    handlePaste,
    isPopoverOpen,
    scrollAreaRef,
    resizeWindow,
    isFilesPopoverOpen,
    setIsFilesPopoverOpen,
    isPromptPickerOpen,
    setIsPromptPickerOpen,
    onRemoveAllFiles,
    inputRef,
    captureScreenshot,
    isScreenshotLoading,
  };
};
