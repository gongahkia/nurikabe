import { useCallback, useEffect, useRef, useState } from "react";
import { readRecovery, writeRecovery } from "@/lib/storage/draft-recovery";

/** Recovery never submits. Await initial load before allowing autosave to erase it.
 * Writes are debounced; blur/unmount flush the latest snapshot best-effort.
 */
export function useDraftRecovery<T>(
  key: string,
  snapshot: T | null,
  restore: (
    payload: T,
    isCurrent: () => boolean,
  ) => Promise<void | boolean | string> | void | boolean | string,
) {
  const [notice, setNotice] = useState("");
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const scopeRef = useRef({ key, snapshot, enabled: false });
  if (scopeRef.current.key !== key)
    scopeRef.current = { key, snapshot, enabled: false };
  const scope = scopeRef.current;
  scope.snapshot = snapshot;
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const flushScope = useCallback(async (value: typeof scope) => {
    if (!value.enabled) return;
    try {
      await writeRecovery(value.key, value.snapshot);
      setNotice((current) =>
        current ===
        "Draft recovery could not be saved. Keep the app open until you finish this draft."
          ? ""
          : current,
      );
    } catch {
      setNotice(
        "Draft recovery could not be saved. Keep the app open until you finish this draft.",
      );
    }
  }, []);
  const flush = useCallback(
    (override?: T | null) => {
      const active = scopeRef.current;
      return flushScope(
        override === undefined ? active : { ...active, snapshot: override },
      );
    },
    [flushScope],
  );
  useEffect(() => {
    let cancelled = false;
    const active = scopeRef.current;
    const baseline = active.snapshot;
    setReadyKey(null);
    setNotice("");
    readRecovery<T>(key)
      .then(async (entry) => {
        if (cancelled) return;
        if (entry) {
          // Don't overwrite typing that happened while the disk read was pending.
          if (active.snapshot !== baseline && active.snapshot !== null) {
            setNotice(
              "A saved draft exists. Current edits are not being saved for recovery. Finish this draft and reopen the conversation to recover the saved one.",
            );
            return;
          }
          const restored = await restoreRef.current(
            entry.payload,
            () => !cancelled && active.snapshot === baseline,
          );
          if (cancelled) return;
          if (restored === false) {
            setNotice(
              "A saved draft was kept because the current draft changed during recovery. Reopen this conversation to recover it.",
            );
            return;
          }
          if (active.snapshot === baseline) active.snapshot = entry.payload;
          setNotice(
            typeof restored === "string"
              ? restored
              : "Recovered an unsent draft from this device. Review it before sending.",
          );
        }
        active.enabled = true;
        setReadyKey(key);
      })
      .catch(() => {
        if (!cancelled)
          setNotice(
            "Draft recovery could not be read. The saved file has been kept.",
          );
      });
    return () => {
      cancelled = true;
      void flushScope(active);
    };
  }, [key, flushScope]);
  useEffect(() => {
    if (readyKey !== key) return;
    if (snapshot === null) setNotice("");
    const timer = setTimeout(() => {
      void flush();
    }, 300);
    return () => clearTimeout(timer);
  }, [snapshot, key, readyKey, flush]);
  useEffect(() => {
    const save = () => {
      void flush();
    };
    window.addEventListener("blur", save);
    window.addEventListener("pagehide", save);
    return () => {
      save();
      window.removeEventListener("blur", save);
      window.removeEventListener("pagehide", save);
    };
  }, [flush]);
  return {
    recoveryNotice: notice,
    flushRecovery: flush,
    dismissRecovery: () => setNotice(""),
  };
}
