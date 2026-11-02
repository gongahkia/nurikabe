import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { getAllSystemPrompts } from "@/lib/database/system-prompt.action";
import type { SystemPrompt } from "@/types/system-prompts";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type Mention = { start: number; end: number; query: string };
type Props = Omit<ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  value: string;
  onValueChange: (value: string, insertedPrompt?: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  pickerSide?: "top" | "bottom";
  onPickerOpenChange?: (open: boolean) => void;
};

function findMention(value: string, caret: number): Mention | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret));
  return match
    ? { start: caret - match[1].length - 1, end: caret, query: match[1] }
    : null;
}

export function PromptInput({
  value,
  onValueChange,
  inputRef,
  pickerSide = "bottom",
  onPickerOpenChange,
  className,
  disabled,
  onKeyDown,
  onSelect,
  ...props
}: Props) {
  const listId = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const dismissed = useRef<string | null>(null);
  const [mention, setMention] = useState<Mention | null>(null);
  const [prompts, setPrompts] = useState<SystemPrompt[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const open = !disabled && mention !== null;
  const query = mention?.query.toLocaleLowerCase() ?? "";
  const matches = prompts.filter((prompt) =>
    prompt.name.toLocaleLowerCase().includes(query),
  );

  useEffect(() => {
    onPickerOpenChange?.(open);
  }, [open, onPickerOpenChange]);

  useEffect(() => {
    if (disabled) {
      setMention(null);
    }
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setPrompts([]);
    getAllSystemPrompts()
      .then((items) => {
        if (!cancelled) setPrompts(items);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({
        block: "nearest",
      });
    }
  }, [activeIndex, open, prompts, query, listId]);

  // Sending, clearing, or replacing the draft also dismisses its suggestions.
  useEffect(() => {
    if (
      mention &&
      value.slice(mention.start, mention.end) !== `@${mention.query}`
    ) {
      setMention(null);
    }
  }, [value, mention]);

  const close = () => {
    dismissed.current = `${value}\0${inputRef.current?.selectionStart}`;
    setMention(null);
  };

  const updateMention = (text: string, caret: number) => {
    if (dismissed.current === `${text}\0${caret}`) return;
    const next = findMention(text, caret);
    if (
      next?.start !== mention?.start ||
      next?.end !== mention?.end ||
      next?.query !== mention?.query
    ) {
      setActiveIndex(0);
    }
    setMention(next);
  };

  const choose = (prompt: SystemPrompt) => {
    const draft = (
      mention ? value.slice(0, mention.start) + value.slice(mention.end) : value
    ).trim();
    const next = `${prompt.prompt.trim()}\n\n${draft}`;
    close();
    onValueChange(draft);
    onValueChange(next, prompt.prompt.trim());
    requestAnimationFrame(() => {
      const input = inputRef.current;
      input?.focus();
      input?.setSelectionRange(next.length, next.length);
      if (input) input.scrollTop = input.scrollHeight;
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((index) =>
          matches.length ? (index + step + matches.length) % matches.length : 0,
        );
        return;
      }
      if (event.key === "Enter" || (event.key === "Tab" && matches.length)) {
        event.preventDefault();
        event.stopPropagation();
        if (!loading && matches[activeIndex]) choose(matches[activeIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
    }
    onKeyDown?.(event);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <PopoverAnchor asChild>
        <div ref={anchorRef} className="relative">
          <Textarea
            {...props}
            ref={inputRef}
            value={value}
            disabled={disabled}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={
              open && matches[activeIndex]
                ? `${listId}-${activeIndex}`
                : undefined
            }
            className={className}
            onChange={(event) => {
              dismissed.current = null;
              onValueChange(event.target.value);
              updateMention(event.target.value, event.target.selectionStart);
            }}
            onSelect={(event) => {
              const input = event.currentTarget;
              if (input.selectionStart === input.selectionEnd) {
                updateMention(input.value, input.selectionStart);
              } else {
                setMention(null);
              }
              onSelect?.(event);
            }}
            onKeyDown={handleKeyDown}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        side={pickerSide}
        align="start"
        collisionPadding={8}
        className="z-60 w-[min(24rem,calc(100vw-1rem))] bg-popover p-0 shadow-none"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (anchorRef.current?.contains(event.target as Node))
            event.preventDefault();
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="border-b px-3 py-2 text-xs text-muted-foreground">
          System prompts
        </div>
        <div
          id={listId}
          role="listbox"
          aria-label="System prompts"
          className="max-h-64 overflow-y-auto overscroll-contain"
        >
          {loading || failed || matches.length === 0 ? (
            <p
              className="px-3 py-3 text-xs text-muted-foreground"
              role="status"
            >
              {loading
                ? "Loading prompts…"
                : failed
                  ? "Couldn’t load system prompts."
                  : query
                    ? "No matching prompts."
                    : "Create a prompt in Settings → System prompts."}
            </p>
          ) : (
            matches.map((prompt, index) => (
              <button
                key={prompt.id}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-label={prompt.name}
                aria-selected={index === activeIndex}
                tabIndex={-1}
                className={cn(
                  "block min-h-10 w-full px-3 py-2 text-left",
                  index === activeIndex && "bg-muted",
                )}
                onMouseDown={(event) => event.preventDefault()}
                onPointerMove={() => setActiveIndex(index)}
                onClick={() => choose(prompt)}
              >
                <span className="block text-sm">{prompt.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {prompt.prompt}
                </span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
