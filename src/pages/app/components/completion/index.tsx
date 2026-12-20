import { useCompletion } from "@/hooks";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components";
import { Files } from "./Files";
import { Audio } from "./Audio";
import { Input } from "./Input";

export const Completion = ({ isHidden }: { isHidden: boolean }) => {
  const completion = useCompletion();
  const hasChat = !!completion.currentConversationId && completion.conversationHistory.length > 0;
  return (
    <>
      <Audio {...completion} />
      <Input {...completion} isHidden={isHidden} />
      {hasChat && (
        <Button size="icon" variant="secondary" title="New chat (Ctrl+K)" aria-label="New chat" disabled={completion.isLoading}
          onClick={() => { completion.startNewConversation(); setTimeout(() => completion.inputRef?.current?.focus(), 50); }}>
          <PlusIcon className="size-4" />
        </Button>
      )}
      <Files {...completion} />
    </>
  );
};
