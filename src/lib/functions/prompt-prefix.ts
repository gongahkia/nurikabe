/** Track the explicitly inserted prefix as the user edits it; unrelated pasted
 * text never acquires prompt status. The saved body is always ordinary chat text.
 */
export function editedPromptPrefix(
  previous: string,
  next: string,
  prefix: string,
): string {
  if (!prefix || !previous.startsWith(prefix)) return "";
  let start = 0;
  while (
    start < previous.length &&
    start < next.length &&
    previous[start] === next[start]
  )
    start++;
  let end = 0;
  while (
    end < previous.length - start &&
    end < next.length - start &&
    previous[previous.length - 1 - end] === next[next.length - 1 - end]
  )
    end++;
  const oldEnd = previous.length - end;
  if (start > prefix.length) return prefix;
  if (oldEnd <= prefix.length)
    return next.slice(
      0,
      Math.max(0, prefix.length + next.length - previous.length),
    );
  return next.slice(0, Math.min(start, prefix.length));
}
