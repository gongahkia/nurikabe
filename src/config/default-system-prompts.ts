import pairProgramming from "../../prompts/Pair-Programming.md?raw";
import technicalDiscussion from "../../prompts/Technical-Discussion.md?raw";

export const DEFAULT_SYSTEM_PROMPTS = [
  { name: "Pair Programming", prompt: pairProgramming.trim() },
  { name: "Technical Discussion", prompt: technicalDiscussion.trim() },
] as const;
