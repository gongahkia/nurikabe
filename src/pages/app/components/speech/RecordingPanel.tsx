import { Button } from "@/components";
import { MicIcon, StopCircleIcon, XIcon, Loader2 } from "lucide-react";

interface RecordingPanelProps {
  isVadMode: boolean;
  isRecording: boolean;
  draftReason?: "requested" | "limit" | "ended" | "recovered";
  isProcessing: boolean;
  isAIProcessing: boolean;
  recordingProgress: number;
  maxDuration: number;
  onStartRecording: () => void;
  onStopAndSend: () => void;
  onIgnore: () => void;
}

export const RecordingPanel = ({
  isVadMode,
  isRecording,
  draftReason,
  isProcessing,
  isAIProcessing,
  recordingProgress,
  maxDuration,
  onStartRecording,
  onStopAndSend,
  onIgnore,
}: RecordingPanelProps) => {
  const hasDraft = !!draftReason;
  const isWorking = isProcessing || isAIProcessing;

  return (
    <div className="rounded-none border border-border/50 bg-muted/30 overflow-hidden">
      {/* Manual Mode */}
      {!isVadMode && (
        <div className="p-3 space-y-2">
          {/* Status when working */}
          {isWorking && (
            <div className="flex items-center justify-end gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />
              <span className="text-[9px] text-muted-foreground">
                {isProcessing ? "Transcribing..." : "Generating..."}
              </span>
            </div>
          )}

          {/* Buttons - Always at top when not working */}
          {!isWorking && (
            <>
              <div className="flex gap-2">
                {!isRecording && !hasDraft ? (
                  <Button
                    onClick={onStartRecording}
                    className="flex-1 gap-1.5"
                    size="sm"
                  >
                    <MicIcon className="w-3.5 h-3.5" />
                    Start Recording
                  </Button>
                ) : (
                  <>
                    <Button
                      onClick={onIgnore}
                      variant="outline"
                      size="sm"
                      className="flex-1 gap-1"
                    >
                      <XIcon className="w-3 h-3" />
                      Discard
                    </Button>
                    <Button
                      onClick={onStopAndSend}
                      size="sm"
                      className="flex-1 gap-1"
                    >
                      <StopCircleIcon className="w-3 h-3" />
                      {hasDraft ? "Send recording" : "Stop & Send"}
                    </Button>
                  </>
                )}
              </div>

              <p className="text-xs text-muted-foreground" role="status">
                {hasDraft
                  ? draftReason === "recovered"
                    ? "Recovered recording. Review context, then send or discard; nothing has been sent."
                    : draftReason === "limit"
                      ? "Recording limit reached. Nothing has been sent; send or discard this recording."
                      : "Recording ready. Send when you want an answer."
                  : isRecording
                    ? "Recording the whole question. Waiting for you to send."
                    : "Record first, then send the whole question once."}
              </p>
              {/* Progress bar when recording */}
              {isRecording && (
                <div className="space-y-1">
                  <div className="w-full bg-muted rounded-none h-1">
                    <div
                      className="bg-red-500 h-1 rounded-none transition-colors duration-500"
                      style={{
                        width: `${(recordingProgress / maxDuration) * 100}%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-between text-[9px] text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-none bg-red-500 animate-pulse" />
                      Recording {recordingProgress}s
                    </span>
                    <span>{maxDuration}s max</span>
                  </div>
                </div>
              )}

              {/* Keyboard hints - bottom right */}
              <div className="flex justify-end gap-3 text-[8px] text-muted-foreground/60">
                {!isRecording && !hasDraft ? (
                  <span>
                    <kbd className="px-1 py-0.5 rounded-none bg-muted font-mono">
                      Space
                    </kbd>{" "}
                    /{" "}
                    <kbd className="px-1 py-0.5 rounded-none bg-muted font-mono">
                      Enter
                    </kbd>{" "}
                    start
                  </span>
                ) : (
                  <>
                    <span>
                      <kbd className="px-1 py-0.5 rounded-none bg-muted font-mono">
                        Enter
                      </kbd>{" "}
                      send
                    </span>
                    <span>
                      <kbd className="px-1 py-0.5 rounded-none bg-muted font-mono">
                        Esc
                      </kbd>{" "}
                      discard
                    </span>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
