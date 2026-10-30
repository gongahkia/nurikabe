import { useEffect, useRef, useState } from "react";
import type { AttachedFile, ChatMessage } from "@/types/completion";

export type ConversationImageMap = Record<string, AttachedFile[]>;

export function ConversationImages({ files = [] }: { files?: AttachedFile[] }) {
  const images = files.filter((file) => file.type.startsWith("image/"));
  if (!images.length) return null;

  return (
    <div className="mt-2 flex flex-wrap gap-2" aria-label="Attached images">
      {images.map((file) => (
        <img
          key={file.id}
          src={
            file.base64.startsWith("data:")
              ? file.base64
              : `data:${file.type};base64,${file.base64}`
          }
          alt={file.name}
          title={file.name}
          loading="lazy"
          className="h-14 w-20 border border-border bg-background object-contain"
        />
      ))}
    </div>
  );
}

// Keep thumbnails in the view only; requests and saved conversations are untouched.
export function useConversationImages(
  conversationId: string | null,
  messages: ChatMessage[],
  files: AttachedFile[],
  isSubmitting: boolean,
) {
  const [imagesByMessage, setImagesByMessage] = useState<ConversationImageMap>({});
  const previousId = useRef(conversationId);
  const wasSubmitting = useRef(false);
  const pending = useRef<{
    files: AttachedFile[];
    startedAt: number;
    existingIds: Set<string>;
  } | null>(null);

  useEffect(() => {
    if (previousId.current && previousId.current !== conversationId) {
      pending.current = null;
      setImagesByMessage({});
    }
    previousId.current = conversationId;

    if (isSubmitting && !wasSubmitting.current) {
      pending.current = {
        files: files.filter((file) => file.type.startsWith("image/")),
        startedAt: Date.now(),
        existingIds: new Set(messages.map((message) => message.id)),
      };
    }
    wasSubmitting.current = isSubmitting;

    const draft = pending.current;
    const sentMessage =
      draft &&
      messages.find(
        (message) =>
          message.role === "user" &&
          !draft.existingIds.has(message.id) &&
          message.timestamp >= draft.startedAt,
      );
    if (draft && sentMessage) {
      pending.current = null;
      if (draft.files.length) {
        setImagesByMessage((previous) => ({
          ...previous,
          [sentMessage.id]: draft.files,
        }));
      }
    }
  }, [conversationId, messages, files, isSubmitting]);

  return imagesByMessage;
}
