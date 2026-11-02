import type { Message } from "@/types";
export type ContextNotice = {
  omittedMessages: number;
  budgetCharacters: number;
};
const text = (m: Message) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((part) => part.text ?? "").join("\n");
const cost = (m: Message) =>
  text(m).length +
  128 +
  ((m.attachedFiles?.filter((f) => f.type.startsWith("image/")).length ?? 0) +
    (Array.isArray(m.content)
      ? m.content.filter((p) => p.image_url || p.source || p.inline_data).length
      : 0)) *
    4000;

/** A conservative character budget, not a model-specific token/context guarantee.
 * Preserve instruction prefixes, keep recent complete turns, never mutate storage.
 */
export function budgetContext(
  history: Message[],
  current: string,
  system: string,
  budget: number,
  imageCount = 0,
): { history: Message[]; notice: ContextNotice | null } {
  const reserved = current.length + system.length + 256 + imageCount * 4000;
  if (reserved + history.reduce((n, m) => n + cost(m), 0) <= budget)
    return { history, notice: null };
  const firstUser = history.findIndex((m) => m.role === "user");
  const protectedMessages = history.map((m, i): Message | null => {
    if (m.role === "system") return { ...m, attachedFiles: undefined };
    // Older chats predate prompt metadata; conservatively keep their opening text.
    const pinned =
      m.pinnedPrompt === undefined
        ? i === firstUser
          ? text(m)
          : ""
        : text(m).startsWith(m.pinnedPrompt)
          ? m.pinnedPrompt
          : "";
    return pinned ? { ...m, content: pinned, attachedFiles: undefined } : null;
  });
  let used =
    reserved + protectedMessages.reduce((n, m) => n + (m ? cost(m) : 0), 0);
  if (used > budget)
    throw new Error(
      "Your current message and pinned instructions exceed the context budget. Increase it in Responses or shorten the draft. Nothing has been sent.",
    );
  const groups: number[][] = [];
  history.forEach((m, i) => {
    if (m.role === "user" || !groups.length) groups.push([]);
    groups[groups.length - 1].push(i);
  });
  const retained = new Set<number>();
  for (const group of [...groups].reverse()) {
    const extra = group.reduce(
      (n, i) =>
        n +
        cost(history[i]) -
        (protectedMessages[i] ? cost(protectedMessages[i]!) : 0),
      0,
    );
    if (used + extra > budget) break;
    used += extra;
    group.forEach((i) => retained.add(i));
  }
  const result: Message[] = [];
  let omittedMessages = 0;
  history.forEach((m, i) => {
    if (retained.has(i)) result.push(m);
    else {
      const pinned = protectedMessages[i];
      if (pinned) result.push(pinned);
      if (!pinned || pinned.content !== m.content || m.attachedFiles?.length)
        omittedMessages++;
    }
  });
  return {
    history: result,
    notice: omittedMessages
      ? { omittedMessages, budgetCharacters: budget }
      : null,
  };
}
