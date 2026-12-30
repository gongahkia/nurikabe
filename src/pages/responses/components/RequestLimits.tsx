import { useState } from "react";
import {
  getResponseSettings,
  setResponseSettings,
} from "@/lib/storage/response-settings.storage";
function LimitField({
  label,
  min,
  max,
  initial,
  onCommit,
}: {
  label: string;
  min: number;
  max: number;
  initial: number;
  onCommit: (value: number) => void;
}) {
  const [value, setValue] = useState(String(initial));
  const commit = () => {
    const parsed = Number(value);
    const next =
      value.trim() && Number.isFinite(parsed)
        ? Math.min(max, Math.max(min, Math.round(parsed)))
        : initial;
    setValue(String(next));
    onCommit(next);
  };
  return (
    <label className="flex items-center justify-between gap-4 text-xs">
      {label}
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        value={value}
        className="w-28 border bg-background px-2 py-1"
        onChange={(e) => setValue(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}
export function RequestLimits() {
  const [settings, setSettings] = useState(getResponseSettings);
  return (
    <section className="space-y-3 border-t pt-4">
      <h2 className="text-sm font-medium">Request limits</h2>
      <p className="text-xs text-muted-foreground">
        Dropped connections and timeouts retry twice before an answer starts; your draft is kept if they still fail. Context budgeting keeps
        pinned prompts and recent turns; older messages remain in saved history.
        Characters are an estimate, not a model-specific token limit. Images
        reserve additional space.
      </p>
      {(
        [
          ["firstResponseSeconds", "Wait for provider (seconds)", 5, 600],
          ["idleSeconds", "Wait between data (seconds)", 5, 600],
          ["requestSeconds", "Overall deadline (seconds)", 10, 1800],
          ["contextCharacters", "Context budget (characters)", 8000, 200000],
        ] as const
      ).map(([key, label, min, max]) => (
        <LimitField
          key={key}
          label={label}
          min={min}
          max={max}
          initial={settings[key]}
          onCommit={(value) => {
            setSettings((previous) => {
              const next = { ...previous, [key]: value };
              setResponseSettings(next);
              return next;
            });
          }}
        />
      ))}
    </section>
  );
}
