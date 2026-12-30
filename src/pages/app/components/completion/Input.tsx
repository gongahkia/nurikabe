import { ContextNotice } from "@/components/ContextNotice";
import { PencilIcon, RotateCcwIcon, SquareIcon } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { Popover, PopoverContent, PopoverTrigger, Button, ScrollArea, Markdown, CopyButton } from "@/components";
import { ChatMessage, UseCompletionReturn } from "@/types";
import { useApp } from "@/contexts";
import { MessageHistory } from "./MessageHistory";
import { PromptInput } from "@/components/PromptInput";
import { ConversationImages, useConversationImages } from "@/components/ConversationImages";

const Actions = ({ children }: { children: React.ReactNode }) => ( // shown on hover/focus, like most chat apps
  <div className="absolute bottom-0 right-0 z-10 flex gap-0.5 rounded-md bg-muted opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 motion-reduce:transition-none">{children}</div>
);

export const Input = ({
  isPopoverOpen, isLoading, isRetrying, reset, input, setInput, handleKeyPress, handlePaste, currentConversationId, conversationHistory,
  startNewConversation, messageHistoryOpen, setMessageHistoryOpen, error, contextNotice, recoveryNotice, submit, response,
  cancel, scrollAreaRef, inputRef, isHidden, attachedFiles, isPromptPickerOpen, setIsPromptPickerOpen,
}: UseCompletionReturn & { isHidden: boolean }) => {
  const { selectedAIProvider, allAiProviders } = useApp();
  const provider = allAiProviders.find((p) => p.id === selectedAIProvider.provider);
  const needsSetup = !provider || (!provider.cli && !selectedAIProvider.variables.model?.trim());
  const imagesByMessage = useConversationImages(currentConversationId, conversationHistory, attachedFiles, isLoading);
  const thread = [...conversationHistory].filter((m) => m.role !== "system").sort((a, b) => a.timestamp - b.timestamp);
  const lastUser = [...thread].reverse().find((m) => m.role === "user");
  const hasThread = !!currentConversationId && thread.length > 0;
  const focusInput = (text?: string) => { if (text !== undefined) setInput(text); setTimeout(() => inputRef?.current?.focus(), 50); };

  const UserBubble = ({ m, pending }: { m: Pick<ChatMessage, "content" | "id">; pending?: boolean }) => (
    <div className={`group relative flex flex-col items-end gap-0.5 self-end max-w-[80%] ${pending ? "nk-enter" : ""}`}>
      <div className="rounded-xl border bg-background px-3 py-1.5 text-sm whitespace-pre-wrap">{m.content}</div>
      <ConversationImages files={pending ? attachedFiles : imagesByMessage[m.id] ?? (m as ChatMessage).attachedFiles} />
      {!pending && <Actions>
        <CopyButton content={m.content} />
        <Button variant="ghost" size="icon" className="size-6" title="Edit" aria-label="Edit question" onClick={() => focusInput(m.content)}><PencilIcon className="size-3.5" /></Button>
      </Actions>}
    </div>
  );
  const Answer = ({ content, last }: { content: string; last?: boolean }) => (
    <div className="group relative" data-answer="">
      <Markdown>{content}</Markdown>
      <Actions>
        <CopyButton content={content} />
        {last && lastUser && <Button variant="ghost" size="icon" className="size-6" title="Retry" aria-label="Retry answer" disabled={isLoading} onClick={() => submit(lastUser.content)}><RotateCcwIcon className="size-3.5" /></Button>}
      </Actions>
    </div>
  );

  return (
    <div className="relative flex-1">
      <Popover open={isPopoverOpen} onOpenChange={(open) => { if (!open && !isLoading && !isPromptPickerOpen) reset(); }}>
        <PopoverTrigger asChild className="!border-none !bg-transparent" data-answer-trigger="">
          <div className="relative select-none">
            <PromptInput
              inputRef={inputRef}
              placeholder={needsSetup ? "Connect an AI provider to start…" : hasThread ? "Ask a follow-up…" : "Ask me anything or @..."}
              value={input}
              onValueChange={setInput}
              onKeyDown={handleKeyPress}
              onPickerOpenChange={setIsPromptPickerOpen}
              onPaste={handlePaste}
              disabled={isLoading || isHidden}
              rows={1}
              className={`h-9 min-h-9 field-sizing-fixed resize-none border-0 bg-transparent py-1 text-[15px] focus-visible:outline-none ${hasThread ? "pr-14" : "pr-2"}`}
            />
            {hasThread && !isLoading && (
              <div className="absolute select-none right-1 top-1/2 -translate-y-1/2 flex items-center gap-1">
                <MessageHistory conversationHistory={conversationHistory} imagesByMessage={imagesByMessage} currentConversationId={currentConversationId}
                  onStartNewConversation={startNewConversation} messageHistoryOpen={messageHistoryOpen} setMessageHistoryOpen={setMessageHistoryOpen} />
              </div>
            )}
            {isLoading && (
              <Button size="icon" variant="ghost" className="absolute right-1 top-1/2 size-7 -translate-y-1/2" title="Stop" aria-label="Stop answer" onClick={cancel}>
                <SquareIcon className="size-3.5 fill-current" />
              </Button>
            )}
          </div>
        </PopoverTrigger>

        <PopoverContent data-answer-panel="" data-fit-panel="" align="end" side="bottom" sideOffset={9} className="w-screen p-0 border border-t-0 rounded-t-none rounded-b-xl bg-muted shadow-none overflow-hidden">
          <ScrollArea ref={scrollAreaRef} className="flex max-h-[534px] flex-col [&>[data-slot=scroll-area-viewport]]:h-auto [&>[data-slot=scroll-area-viewport]]:min-h-0">
            <div className="flex flex-col gap-3 p-4 text-sm">
              {recoveryNotice && <p role="status" className="text-xs">{recoveryNotice}</p>}
              <ContextNotice notice={contextNotice} />
              {error && needsSetup ? (
                <div className="nk-enter flex items-start gap-4">
                  <div className="flex-1">
                    <p className="mb-2 font-semibold">Finish setting up nurikabe</p>
                    <ol className="list-decimal pl-5 leading-7 text-muted-foreground">
                      <li>Connect an AI provider: an API key, or Claude Code / Codex</li>
                      <li>Optional: prepare local Whisper for speech</li>
                    </ol>
                  </div>
                  <Button onClick={() => invoke("open_dashboard")}>Open setup →</Button>
                </div>
              ) : (
                <>
                  {thread.map((m, i) => m.role === "user"
                    ? <UserBubble key={m.id} m={m} />
                    : <Answer key={m.id} content={m.content} last={!isLoading && i === thread.length - 1} />)}
                  {isLoading && input && <UserBubble m={{ id: "pending", content: input }} pending />}
                  {isLoading && (response
                    ? <div className="nk-fade"><Markdown>{response}</Markdown></div>
                    : <div role="status" aria-label="Thinking" className="nk-enter flex h-6 items-center gap-2 text-muted-foreground"><span className="nk-dots flex items-center gap-1"><span /><span /><span /></span>{isRetrying && "Connection lost. Retrying…"}</div>)}
                  {!isLoading && !hasThread && response && <Answer content={response} />}
                  {error && (
                    <div role="alert" className="nk-enter flex items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-destructive">
                      <span className="min-w-0 flex-1 break-words">{error}</span>
                      <Button size="sm" variant="destructive" className="shrink-0" disabled={isLoading} onClick={() => submit()}><RotateCcwIcon className="size-3.5" />Retry</Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </ScrollArea>
        </PopoverContent>
      </Popover>
    </div>
  );
};
