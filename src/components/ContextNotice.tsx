import type { ContextNotice as Notice } from "@/lib/functions/context-budget";
export function ContextNotice({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
      Context shortened: {notice.omittedMessages} earlier messages omitted or
      reduced for this request. Pinned prompts kept; full chat history remains
      saved.
    </p>
  );
}
