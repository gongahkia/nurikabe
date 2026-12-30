import { useDraftRecovery } from "./useDraftRecovery";
import { readRecovery, writeRecovery } from "@/lib/storage/draft-recovery";
import { getConversationById } from "@/lib/database/chat-history.action";
import type { ContextNotice } from "@/lib/functions/context-budget";
import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useWindowResize, useGlobalShortcuts } from ".";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useApp } from "@/contexts";
import { fetchSTT, fetchAIResponse, withAutoRetry } from "@/lib/functions";
import { DEFAULT_QUICK_ACTIONS, STORAGE_KEYS } from "@/config";
import {
  safeLocalStorage,
  shouldUseHostedAPI,
  generateConversationTitle,
  saveConversation,
  generateConversationId,
  generateMessageId,
} from "@/lib";
import { Message } from "@/types/completion";

// VAD Configuration interface matching Rust
export interface VadConfig {
  enabled: boolean;
  hop_size: number;
  sensitivity_rms: number;
  peak_threshold: number;
  silence_chunks: number;
  min_speech_chunks: number;
  pre_speech_chunks: number;
  noise_gate_threshold: number;
  max_recording_duration_secs: number;
}

// OPTIMIZED VAD defaults - matches backend exactly for perfect performance
const DEFAULT_VAD_CONFIG: VadConfig = {
  enabled: false,
  hop_size: 1024,
  sensitivity_rms: 0.012, // Much less sensitive - only real speech
  peak_threshold: 0.035, // Higher threshold - filters clicks/noise
  silence_chunks: 45, // ~1.0s of required silence
  min_speech_chunks: 7, // ~0.16s - captures short answers
  pre_speech_chunks: 12, // ~0.27s - enough to catch word start
  noise_gate_threshold: 0.003, // Stronger noise filtering
  max_recording_duration_secs: 180, // 3 minutes default
};

interface ManualAudioDraft {
  recording_id: string;
  audio_base64: string;
  reason: "requested" | "limit" | "ended" | "recovered";
}

// Chat message interface (reusing from useCompletion)
interface ChatMessage {
  pinnedPrompt?: string;
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  attachedFiles?: import("@/types").AttachedFile[];
}

// Conversation interface (reusing from useCompletion)
export interface ChatConversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export type useSystemAudioType = ReturnType<typeof useSystemAudio>;

export function useSystemAudio() {
  const { resizeWindow } = useWindowResize();
  const globalShortcuts = useGlobalShortcuts();
  const [contextNotice, setContextNotice] = useState<ContextNotice | null>(
    null,
  );
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isAIProcessing, setIsAIProcessing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isHearing, setIsHearing] = useState(false); // speech is being picked up in auto reply
  const [lastTranscription, setLastTranscription] = useState<string>("");
  const [lastAIResponse, setLastAIResponse] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [setupRequired, setSetupRequired] = useState<boolean>(false);
  const [quickActions, setQuickActions] = useState<string[]>([]);
  const [isManagingQuickActions, setIsManagingQuickActions] =
    useState<boolean>(false);
  const [showQuickActions, setShowQuickActions] = useState<boolean>(true);
  const [vadConfig, setVadConfig] = useState<VadConfig>(DEFAULT_VAD_CONFIG);
  const [recordingProgress, setRecordingProgress] = useState<number>(0); // For continuous mode
  const [isContinuousMode, setIsContinuousMode] = useState<boolean>(false);
  const [isRecordingInContinuousMode, setIsRecordingInContinuousMode] =
    useState<boolean>(false);

  const [conversation, setConversation] = useState<ChatConversation>({
    id: "",
    title: "",
    messages: [],
    createdAt: 0,
    updatedAt: 0,
  });

  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;
  const captureEpoch = useRef(0);
  const capturingRef = useRef(capturing);
  capturingRef.current = capturing;
  const speechQueue = useRef(Promise.resolve());
  const queuedSpeech = useRef(0);
  const speechHandler = useRef<
    (payload: string, epoch: number) => Promise<boolean>
  >(async () => false);
  const [screenshotImage, setScreenshotImage] = useState<string | null>(null);

  const [manualDraft, setManualDraft] = useState<ManualAudioDraft | null>(null);
  const manualDraftRef = useRef<ManualAudioDraft | null>(null);
  const manualSessionRef = useRef<{
    id: string;
    epoch: number;
    sendRequested: boolean;
    submitting: boolean;
  } | null>(null);
  const manualStartingRef = useRef(false);
  const vadModeRef = useRef(vadConfig.enabled);
  vadModeRef.current = vadConfig.enabled;

  const enqueueAudio = useCallback(
    (payload: string, epoch: number, complete?: (success: boolean) => void) => {
      if (!capturingRef.current || epoch !== captureEpoch.current) return false;
      if (queuedSpeech.current >= 4) {
        setError(
          "Speech processing is behind. Wait before sending this recording.",
        );
        return false;
      }
      queuedSpeech.current++;
      speechQueue.current = speechQueue.current
        .then(async () => {
          const success =
            epoch === captureEpoch.current && capturingRef.current
              ? await speechHandler.current(payload, epoch)
              : false;
          complete?.(success);
        })
        .catch((e) => {
          complete?.(false);
          if (epoch === captureEpoch.current) setError(String(e));
        })
        .finally(() => {
          queuedSpeech.current--;
        });
      return true;
    },
    [],
  );

  const submitManualDraft = useCallback(
    (draft: ManualAudioDraft) => {
      const session = manualSessionRef.current;
      if (
        !session ||
        session.submitting ||
        session.id !== draft.recording_id ||
        session.epoch !== captureEpoch.current
      )
        return;
      session.submitting = true;
      const accepted = enqueueAudio(
        draft.audio_base64,
        session.epoch,
        (success) => {
          if (manualSessionRef.current !== session) return;
          if (success) {
            manualSessionRef.current = null;
            manualDraftRef.current = null;
            setManualDraft(null);
            void writeRecovery("audio-recording", null).catch(() =>
              setError(
                "The recording was sent, but its recovery file could not be removed.",
              ),
            );
          } else {
            session.sendRequested = false;
            session.submitting = false;
          }
        },
      );
      if (!accepted) {
        session.sendRequested = false;
        session.submitting = false;
        setIsProcessing(false);
        return;
      }
      setIsProcessing(true);
    },
    [enqueueAudio],
  );

  // Context management states
  const [contextContent, setContextContent] = useState<string>("");

  const {
    selectedSttProvider,
    allSttProviders,
    selectedAIProvider,
    allAiProviders,
    selectedAudioDevices,
  } = useApp();
  const recoverySnapshot = useMemo(
    () =>
      contextContent || screenshotImage || capturing || manualDraft
        ? {
            contextContent,
            screenshotImage,
            conversationId: conversation.id,
            manualDraft,
            recordingId:
              manualDraft?.recording_id ?? manualSessionRef.current?.id,
          }
        : null,
    [
      contextContent,
      screenshotImage,
      capturing,
      manualDraft,
      conversation.id,
      isRecordingInContinuousMode,
    ],
  );
  const { recoveryNotice, flushRecovery, dismissRecovery } = useDraftRecovery(
    "audio",
    recoverySnapshot,
    async (draft, isCurrent) => {
      if (typeof draft.contextContent !== "string")
        throw new Error("Invalid saved audio draft");
      const checkpoint =
        await readRecovery<ManualAudioDraft>("audio-recording");
      const held =
        checkpoint && checkpoint.payload.recording_id === draft.recordingId
          ? checkpoint.payload
          : draft.manualDraft;
      const previous = draft.conversationId
        ? await getConversationById(draft.conversationId)
        : null;
      if (!isCurrent()) return false;
      const recoveredConversation = previous ?? {
        id: draft.conversationId || generateConversationId("sysaudio"),
        title: "",
        messages: [],
        createdAt: Date.now(),
        updatedAt: 0,
      };
      conversationRef.current = recoveredConversation;
      setConversation(recoveredConversation);
      setContextContent(draft.contextContent);
      setScreenshotImage(draft.screenshotImage);
      if (held?.recording_id && held.audio_base64) {
        const restored: ManualAudioDraft = { ...held, reason: "recovered" };
        manualDraftRef.current = restored;
        setManualDraft(restored);
        manualSessionRef.current = {
          id: restored.recording_id,
          epoch: captureEpoch.current,
          sendRequested: false,
          submitting: false,
        };
        capturingRef.current = true;
        setCapturing(true);
        setIsContinuousMode(true);
        vadModeRef.current = false;
        setVadConfig((current) => ({ ...current, enabled: false }));
      }
      setIsPopoverOpen(true);
    },
  );
  useEffect(() => {
    if (recoveryNotice) setIsPopoverOpen(true);
  }, [recoveryNotice]);
  const abortControllerRef = useRef<AbortController | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  // Load recording settings. Prompt context belongs to this conversation only.
  useEffect(() => {
    // Load VAD config
    const savedVadConfig = safeLocalStorage.getItem("vad_config");
    if (savedVadConfig) {
      try {
        const parsed = JSON.parse(savedVadConfig);
        setVadConfig({
          ...DEFAULT_VAD_CONFIG,
          ...parsed,
          enabled:
            safeLocalStorage.getItem("system_audio_reply_mode") === "auto",
        });
      } catch (error) {
        console.error("Failed to load VAD config:", error);
      }
    }
  }, []);

  // Load quick actions from localStorage on mount
  useEffect(() => {
    const savedActions = safeLocalStorage.getItem(
      STORAGE_KEYS.SYSTEM_AUDIO_QUICK_ACTIONS,
    );
    if (savedActions) {
      try {
        const parsed = JSON.parse(savedActions);
        setQuickActions(parsed);
      } catch (error) {
        console.error("Failed to load quick actions:", error);
        setQuickActions(DEFAULT_QUICK_ACTIONS);
      }
    } else {
      setQuickActions(DEFAULT_QUICK_ACTIONS);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    const register = async <T>(name: string, handler: (payload: T) => void) => {
      const unlisten = await listen<T>(name, (event) => {
        if (!disposed) handler(event.payload);
      });
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    };
    const current = (id: string) => {
      const session = manualSessionRef.current;
      return (
        !!session &&
        session.id === id &&
        session.epoch === captureEpoch.current &&
        capturingRef.current
      );
    };
    Promise.all([
      register<{ recording_id: string; seconds: number }>(
        "recording-progress",
        (p) => {
          if (current(p.recording_id)) setRecordingProgress(p.seconds);
        },
      ),
      register<string>("continuous-recording-start", (id) => {
        if (current(id)) setIsRecordingInContinuousMode(true);
      }),
      register<string>("continuous-recording-stopped", (id) => {
        if (current(id)) setIsRecordingInContinuousMode(false);
      }),
      register<string>("recovery-error", (message) => setError(message)),
      register<ManualAudioDraft>("manual-audio-ready", (draft) => {
        if (!current(draft.recording_id)) return;
        manualDraftRef.current = draft;
        setManualDraft(draft);
        setIsRecordingInContinuousMode(false);
        if (manualSessionRef.current?.sendRequested) submitManualDraft(draft);
      }),
      register<string>("audio-encoding-error", (message) => {
        if (!capturingRef.current || !vadModeRef.current) return;
        setError(`Failed to process audio: ${message}`);
        setIsProcessing(false);
        setIsAIProcessing(false);
        setIsRecordingInContinuousMode(false);
        manualSessionRef.current = null;
      }),
      register<{ recording_id: string; message: string }>(
        "manual-audio-error",
        (payload) => {
          if (!current(payload.recording_id)) return;
          setError(`Failed to process audio: ${payload.message}`);
          setIsProcessing(false);
          setIsRecordingInContinuousMode(false);
          manualSessionRef.current = null;
        },
      ),
      register("speech-start", () => { if (vadModeRef.current && capturingRef.current) setIsHearing(true); }),
      register("speech-discarded", () => setIsHearing(false)),
      register("capture-stopped", () => setIsHearing(false)),
      register<string>("speech-detected", (payload) => {
        setIsHearing(false);
        if (vadModeRef.current) enqueueAudio(payload, captureEpoch.current);
      }),
    ]).catch((e) =>
      setError(`Could not initialize audio events: ${String(e)}`),
    );
    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
      captureEpoch.current++;
    };
  }, [enqueueAudio, submitManualDraft]);

  // The capture task can end by itself, for example when an audio device disappears
  useEffect(() => {
    if (!capturing || !vadConfig.enabled) return;
    let wasRunning = false, misses = 0;
    const timer = setInterval(async () => {
      const running = await invoke<boolean>("get_capture_status").catch(() => true);
      if (!capturingRef.current || !vadModeRef.current) return;
      if (running) { wasRunning = true; misses = 0; return; }
      if (wasRunning && ++misses === 2) { // two misses, since changing modes restarts capture briefly
        setIsHearing(false);
        setError("System audio capture stopped. Check your output device, then stop and start listening again.");
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [capturing, vadConfig.enabled]);

  // Quick actions management
  const saveQuickActions = useCallback((actions: string[]) => {
    try {
      safeLocalStorage.setItem(
        STORAGE_KEYS.SYSTEM_AUDIO_QUICK_ACTIONS,
        JSON.stringify(actions),
      );
    } catch (error) {
      console.error("Failed to save quick actions:", error);
    }
  }, []);

  const addQuickAction = useCallback(
    (action: string) => {
      if (action && !quickActions.includes(action)) {
        const newActions = [...quickActions, action];
        setQuickActions(newActions);
        saveQuickActions(newActions);
      }
    },
    [quickActions, saveQuickActions],
  );

  const removeQuickAction = useCallback(
    (action: string) => {
      const newActions = quickActions.filter((a) => a !== action);
      setQuickActions(newActions);
      saveQuickActions(newActions);
    },
    [quickActions, saveQuickActions],
  );

  const handleQuickActionClick = async (action: string) => {
    setError("");

    // Include the most recent transcription in conversation history if it exists
    let updatedMessages = [...conversation.messages];

    if (lastTranscription && lastTranscription.trim()) {
      // Only add if it's not already the last message
      if (
        !updatedMessages.some(
          (m) => m.role === "user" && m.content === lastTranscription,
        )
      ) {
        const timestamp = Date.now();
        const userMessage = {
          id: generateMessageId("user", timestamp),
          role: "user" as const,
          content: lastTranscription,
          timestamp,
        };
        updatedMessages.push(userMessage);

        // Update conversation state with the latest transcription
        setConversation((prev) => ({
          ...prev,
          messages: [...prev.messages, userMessage],
          updatedAt: timestamp,
          title: prev.title || generateConversationTitle(lastTranscription),
        }));
      }
    }

    const previousMessages = updatedMessages.map((msg) => {
      return {
        role: msg.role,
        content: msg.content,
        pinnedPrompt: msg.pinnedPrompt,
        attachedFiles: msg.attachedFiles,
      };
    });

    await processWithAI(action, contextContent, previousMessages);
  };

  const startContinuousRecording = useCallback(async () => {
    if (
      vadModeRef.current ||
      !capturingRef.current ||
      manualStartingRef.current ||
      manualSessionRef.current
    )
      return;
    manualStartingRef.current = true;
    const epoch = captureEpoch.current;
    const id = crypto.randomUUID();
    manualSessionRef.current = {
      id,
      epoch,
      sendRequested: false,
      submitting: false,
    };
    manualDraftRef.current = null;
    setManualDraft(null);
    setRecordingProgress(0);
    setError("");
    setIsRecordingInContinuousMode(true);
    try {
      await writeRecovery("audio-recording", null);
      await writeRecovery("audio", {
        contextContent,
        screenshotImage,
        conversationId: conversationRef.current.id,
        manualDraft: null,
        recordingId: id,
      });
      await invoke("stop_system_audio_capture");
      if (epoch !== captureEpoch.current || manualSessionRef.current?.id !== id)
        return;
      await invoke("start_system_audio_capture", {
        vadConfig: { ...vadConfig, enabled: false },
        deviceId:
          selectedAudioDevices.output.id !== "default"
            ? selectedAudioDevices.output.id
            : null,
        recordingId: id,
      });
      const session = manualSessionRef.current;
      if (!session || session.id !== id || epoch !== captureEpoch.current) {
        await invoke("stop_system_audio_capture");
      } else if (session.sendRequested) {
        await invoke("manual_stop_continuous", { recordingId: id });
      }
    } catch (e) {
      if (epoch === captureEpoch.current) {
        manualSessionRef.current = null;
        setIsRecordingInContinuousMode(false);
        setError(`Failed to start recording: ${String(e)}`);
      }
    } finally {
      manualStartingRef.current = false;
    }
  }, [
    vadConfig,
    selectedAudioDevices.output.id,
    contextContent,
    screenshotImage,
  ]);

  const ignoreContinuousRecording = useCallback(async () => {
    dismissRecovery();
    manualStartingRef.current = true;
    manualSessionRef.current = null;
    manualDraftRef.current = null;
    setManualDraft(null);
    setIsRecordingInContinuousMode(false);
    setRecordingProgress(0);
    setIsProcessing(false);
    try {
      await invoke("stop_system_audio_capture");
      await writeRecovery("audio-recording", null);
    } catch (e) {
      setError(`Failed to discard recording: ${String(e)}`);
    } finally {
      manualStartingRef.current = false;
    }
  }, []);

  const completedAudioTurn = useRef<{
    transcription: string;
    prompt: string;
    screenshot: string | null;
    conversation: ChatConversation;
    sourceId: string;
  } | null>(null);
  const transcribedAudio = useRef<{ audio: string; text: string } | null>(null);

  // AI Processing function
  const processWithAI = useCallback(
    async (
      transcription: string,
      prompt: string,
      previousMessages: Message[],
    ) => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      const signal = controller.signal;
      const userMessage = prompt.trim()
        ? `${prompt.trim()}\n\n${transcription}`
        : transcription;

      try {
        setIsAIProcessing(true);
        setIsRetrying(false);
        setLastAIResponse("");
        setError("");

        const cached = completedAudioTurn.current;
        if (
          cached &&
          cached.sourceId === conversationRef.current.id &&
          cached.transcription === transcription &&
          cached.prompt === prompt &&
          cached.screenshot === screenshotImage
        ) {
          await saveConversation(cached.conversation);
          if (signal.aborted || abortControllerRef.current !== controller)
            return false;
          conversationRef.current = cached.conversation;
          setConversation(cached.conversation);
          setLastAIResponse(
            cached.conversation.messages[
              cached.conversation.messages.length - 1
            ].content,
          );
          completedAudioTurn.current = null;
          setContextContent((current) => (current === prompt ? "" : current));
          setScreenshotImage(null);
          return true;
        }
        let fullResponse = "";

        const useHostedAPI = await shouldUseHostedAPI();
        if (!selectedAIProvider.provider && !useHostedAPI) {
          setError("No AI provider selected.");
          return false;
        }

        const provider = allAiProviders.find(
          (p) => p.id === selectedAIProvider.provider,
        );
        if (!provider && !useHostedAPI) {
          setError("AI provider config not found.");
          return false;
        }

        try {
          for await (const chunk of withAutoRetry(() => fetchAIResponse({
            onContextUpdate: setContextNotice,
            provider: useHostedAPI ? undefined : provider,
            selectedProvider: selectedAIProvider,
            history: previousMessages,
            userMessage,
            imagesBase64: screenshotImage ? [screenshotImage] : [],
            signal,
          }), { signal, onRetry: () => setIsRetrying(true) })) {
            if (signal.aborted || abortControllerRef.current !== controller)
              return false;
            fullResponse += chunk;
            setLastAIResponse((prev) => prev + chunk);
          }
        } catch (aiError: any) {
          if (!signal.aborted)
            setError(aiError.message || "Failed to get AI response");
          return false;
        }

        if (
          fullResponse &&
          !signal.aborted &&
          abortControllerRef.current === controller
        ) {
          const timestamp = Date.now();
          const previous = conversationRef.current;
          const next = {
            ...previous,
            id: previous.id || generateConversationId("sysaudio"),
            createdAt: previous.createdAt || timestamp,
            messages: [
              ...previous.messages,
              {
                id: generateMessageId("user", timestamp),
                role: "user" as const,
                content: userMessage,
                pinnedPrompt: prompt.trim() || undefined,
                attachedFiles: screenshotImage
                  ? [
                      {
                        id: `screenshot_${timestamp}`,
                        name: "Screenshot",
                        type: "image/png",
                        base64: screenshotImage,
                        size: screenshotImage.length,
                      },
                    ]
                  : [],
                timestamp,
              },
              {
                id: generateMessageId("assistant", timestamp + 1),
                role: "assistant" as const,
                content: fullResponse,
                timestamp: timestamp + 1,
              },
            ],
            updatedAt: timestamp + 1,
            title: previous.title || generateConversationTitle(transcription),
          };
          completedAudioTurn.current = {
            transcription,
            prompt,
            screenshot: screenshotImage,
            conversation: next,
            sourceId: previous.id,
          };
          await saveConversation(next);
          if (signal.aborted || abortControllerRef.current !== controller)
            return false;
          completedAudioTurn.current = null;
          conversationRef.current = next;
          setConversation(next);
          setContextContent((current) => (current === prompt ? "" : current));
          setScreenshotImage(null);
          return true;
        }
      } catch (err) {
        if (!signal.aborted)
          setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (abortControllerRef.current === controller) setIsAIProcessing(false);
        // No auto-restart - user manually controls when to start next recording
      }
      return false;
    },
    [selectedAIProvider, allAiProviders, screenshotImage],
  );

  speechHandler.current = async (payload, epoch) => {
    const current = () =>
      epoch === captureEpoch.current && capturingRef.current;
    try {
      setIsProcessing(true);
      const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
      const transcription =
        transcribedAudio.current?.audio === payload
          ? transcribedAudio.current.text
          : await fetchSTT({
              provider: allSttProviders.find(
                (p) => p.id === selectedSttProvider.provider,
              ),
              selectedProvider: selectedSttProvider,
              audio: new Blob([bytes], { type: "audio/wav" }),
            });
      if (!current()) return false;
      if (!transcription.trim())
        throw new Error("No speech was detected in this recording.");
      transcribedAudio.current = { audio: payload, text: transcription };
      setLastTranscription(transcription);
      setError("");
      return await processWithAI(
        transcription,
        contextContent,
        conversationRef.current.messages.map((m) => ({
          role: m.role,
          content: m.content,
          pinnedPrompt: m.pinnedPrompt,
          attachedFiles: m.attachedFiles,
        })),
      );
    } catch (e) {
      if (current()) {
        setError(e instanceof Error ? e.message : String(e));
        setIsPopoverOpen(true);
      }
      return false;
    } finally {
      if (current()) setIsProcessing(false);
    }
  };

  const startCapture = useCallback(async () => {
    try {
      setError("");

      const hasAccess = await invoke<boolean>("check_system_audio_access");
      if (!hasAccess) {
        setSetupRequired(true);
        setIsPopoverOpen(true);
        return;
      }

      const isContinuous = !vadConfig.enabled;

      captureEpoch.current++;
      // Set up conversation
      const conversationId = generateConversationId("sysaudio");
      setContextContent("");
      setConversation({
        id: conversationId,
        title: "",
        messages: [],
        createdAt: 0,
        updatedAt: 0,
      });

      setCapturing(true);
      setIsPopoverOpen(true);
      setIsContinuousMode(isContinuous);
      setRecordingProgress(0);

      // If continuous mode
      if (isContinuous) {
        setIsRecordingInContinuousMode(false);
        return;
      }

      // VAD mode: Start recording immediately
      // Stop any existing capture
      await invoke<string>("stop_system_audio_capture");

      const deviceId =
        selectedAudioDevices.output.id !== "default"
          ? selectedAudioDevices.output.id
          : null;

      // Start capture with VAD config
      await invoke<string>("start_system_audio_capture", {
        vadConfig: vadConfig,
        deviceId: deviceId,
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      setError(errorMessage);
      setIsPopoverOpen(true);
    }
  }, [vadConfig, selectedAudioDevices.output.id]);

  const stopCapture = useCallback(async () => {
    try {
      let recoveryError = "";
      captureEpoch.current++;
      manualSessionRef.current = null;
      manualDraftRef.current = null;
      setManualDraft(null);
      capturingRef.current = false;
      // Abort any ongoing AI requests
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }

      // Stop the audio capture
      await invoke<string>("stop_system_audio_capture");
      await writeRecovery("audio-recording", null).catch(() => {
        recoveryError =
          "Capture stopped, but the recording recovery file could not be removed.";
      });

      // Reset ALL states
      setCapturing(false);
      setIsProcessing(false);
      setIsAIProcessing(false);
      setIsContinuousMode(false);
      setIsRecordingInContinuousMode(false);
      setRecordingProgress(0);
      setLastTranscription("");
      setLastAIResponse("");
      setError(recoveryError);
      setIsPopoverOpen(!!recoveryError);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      setError(`Failed to stop capture: ${errorMessage}`);
      console.error("Stop capture error:", err);
    }
  }, []);

  const manualStopAndSend = useCallback(async () => {
    const session = manualSessionRef.current;
    if (
      !session ||
      session.sendRequested ||
      session.epoch !== captureEpoch.current
    )
      return;
    dismissRecovery();
    session.sendRequested = true;
    void flushRecovery();
    if (manualDraftRef.current) {
      submitManualDraft(manualDraftRef.current);
      return;
    }
    setIsProcessing(true);
    if (manualStartingRef.current) return;
    try {
      await invoke("manual_stop_continuous", { recordingId: session.id });
    } catch (e) {
      session.sendRequested = false;
      setIsProcessing(false);
      setError(`Failed to stop recording: ${String(e)}`);
    }
  }, [submitManualDraft]);

  const handleSetup = useCallback(async () => {
    try {
      const platform = navigator.platform.toLowerCase();

      if (platform.includes("mac") || platform.includes("win")) {
        await invoke("request_system_audio_access");
      }

      // Delay to give the user time to grant permissions in the system dialog.
      await new Promise((resolve) => setTimeout(resolve, 3000));

      const hasAccess = await invoke<boolean>("check_system_audio_access");
      if (hasAccess) {
        setSetupRequired(false);
        await startCapture();
      } else {
        setSetupRequired(true);
        setError("Permission not granted. Please try the manual steps.");
      }
    } catch (err) {
      setError("Failed to request access. Please try the manual steps below.");
      setSetupRequired(true);
    }
  }, [startCapture]);

  useEffect(() => {
    const shouldOpenPopover =
      capturing ||
      setupRequired ||
      isAIProcessing ||
      !!lastAIResponse ||
      !!error;
    setIsPopoverOpen(shouldOpenPopover);
    resizeWindow(shouldOpenPopover);
  }, [
    capturing,
    setupRequired,
    isAIProcessing,
    lastAIResponse,
    error,
    resizeWindow,
  ]);

  useEffect(() => {
    globalShortcuts.registerSystemAudioCallback(async () => {
      if (capturing) {
        await stopCapture();
      } else {
        await startCapture();
      }
    });
  }, [startCapture, stopCapture]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      invoke("stop_system_audio_capture").catch(() => {});
    };
  }, []);

  const startNewConversation = () => {
    dismissRecovery();
    setContextNotice(null);
    void writeRecovery("audio-recording", null).catch(() =>
      setError("Could not clear the old recording recovery file."),
    );
    captureEpoch.current++;
    completedAudioTurn.current = null;
    transcribedAudio.current = null;
    manualSessionRef.current = null;
    manualDraftRef.current = null;
    setManualDraft(null);
    abortControllerRef.current?.abort();
    const fresh = {
      id: generateConversationId("sysaudio"),
      title: "",
      messages: [],
      createdAt: Date.now(),
      updatedAt: 0,
    };
    conversationRef.current = fresh;
    setConversation(fresh);
    setContextContent("");
    setLastTranscription("");
    setLastAIResponse("");
    setError("");
    setIsAIProcessing(false);
    setIsProcessing(false);
    if (!vadModeRef.current)
      void invoke("stop_system_audio_capture").catch(() => {});
  };

  const updateVadConfiguration = useCallback(
    async (config: VadConfig) => {
      const changedMode = config.enabled !== vadModeRef.current;
      vadModeRef.current = config.enabled;
      setVadConfig(config);
      safeLocalStorage.setItem("vad_config", JSON.stringify(config));
      safeLocalStorage.setItem(
        "system_audio_reply_mode",
        config.enabled ? "auto" : "manual",
      );
      try {
        if (changedMode) {
          captureEpoch.current++;
          abortControllerRef.current?.abort();
          manualSessionRef.current = null;
          manualDraftRef.current = null;
          setManualDraft(null);
          setIsRecordingInContinuousMode(false);
          setIsProcessing(false);
          setIsAIProcessing(false);
          setIsContinuousMode(!config.enabled);
          setRecordingProgress(0);
          setError("");
          const epoch = captureEpoch.current;
          await writeRecovery("audio-recording", null);
          await invoke("stop_system_audio_capture");
          await invoke("update_vad_config", { config });
          if (
            config.enabled &&
            capturingRef.current &&
            epoch === captureEpoch.current
          ) {
            await invoke("start_system_audio_capture", {
              vadConfig: config,
              deviceId:
                selectedAudioDevices.output.id !== "default"
                  ? selectedAudioDevices.output.id
                  : null,
            });
          }
        } else {
          await invoke("update_vad_config", { config });
        }
      } catch (e) {
        setError(`Failed to update audio mode: ${String(e)}`);
      }
    },
    [selectedAudioDevices.output.id],
  );

  useEffect(() => {
    setIsContinuousMode(!vadConfig.enabled);
  }, [vadConfig.enabled]);

  // Keyboard arrow key support for scrolling (local shortcut)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isPopoverOpen) return;

      const scrollElement = scrollAreaRef.current?.querySelector(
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
  }, [isPopoverOpen]);

  // Keyboard shortcuts for continuous mode recording (local shortcuts)
  useEffect(() => {
    const handleRecordingShortcuts = (e: KeyboardEvent) => {
      if (!isPopoverOpen || !isContinuousMode) return;
      if (isProcessing || isAIProcessing) return;
      if (
        e.target instanceof Element &&
        e.target.closest(
          "input, textarea, select, button, a, [contenteditable=true], [role=textbox], [role=combobox]",
        )
      )
        return;

      // Enter: Start recording (when not recording) or Stop & Send (when recording)
      if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        if (!isRecordingInContinuousMode && !manualDraftRef.current) {
          startContinuousRecording();
        } else {
          manualStopAndSend();
        }
      }

      // Escape: Ignore recording (when recording)
      if (
        e.key === "Escape" &&
        (isRecordingInContinuousMode || manualDraftRef.current)
      ) {
        e.preventDefault();
        ignoreContinuousRecording();
      }

      // Space: Start recording (when not recording) - only if not typing in input
      if (
        e.key === " " &&
        !isRecordingInContinuousMode &&
        !manualDraftRef.current &&
        !e.metaKey &&
        !e.ctrlKey &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        startContinuousRecording();
      }
    };

    window.addEventListener("keydown", handleRecordingShortcuts);
    return () =>
      window.removeEventListener("keydown", handleRecordingShortcuts);
  }, [
    isPopoverOpen,
    isContinuousMode,
    isRecordingInContinuousMode,
    isProcessing,
    isAIProcessing,
    startContinuousRecording,
    manualStopAndSend,
    ignoreContinuousRecording,
  ]);

  return {
    contextNotice,
    recoveryNotice,
    manualDraft,
    screenshotImage,
    setScreenshotImage,
    capturing,
    isProcessing,
    isAIProcessing,
    lastTranscription,
    lastAIResponse,
    error,
    setupRequired,
    startCapture,
    stopCapture,
    handleSetup,
    isPopoverOpen,
    setIsPopoverOpen,
    // Conversation management
    conversation,
    setConversation,
    // AI processing
    processWithAI,
    // Context management
    contextContent,
    setContextContent,
    startNewConversation,
    // Window resize
    resizeWindow,
    isRetrying,
    isHearing,
    quickActions,
    addQuickAction,
    removeQuickAction,
    isManagingQuickActions,
    setIsManagingQuickActions,
    showQuickActions,
    setShowQuickActions,
    handleQuickActionClick,
    // VAD configuration
    vadConfig,
    updateVadConfiguration,
    // Continuous recording
    isContinuousMode,
    isRecordingInContinuousMode,
    recordingProgress,
    manualStopAndSend,
    startContinuousRecording,
    ignoreContinuousRecording,
    // Scroll area ref for keyboard navigation
    scrollAreaRef,
  };
}
