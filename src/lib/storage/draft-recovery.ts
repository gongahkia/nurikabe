import { invoke } from "@tauri-apps/api/core";
export type RecoveryEnvelope<T> = { version: 1; savedAt: number; payload: T };
const queues = new Map<string, Promise<unknown>>();
/** Serialize writes/deletes for each draft, including during component changes. */
export function writeRecovery(
  key: string,
  payload: unknown | null,
): Promise<void> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() =>
      payload === null
        ? invoke<void>("delete_recovery_draft", { key })
        : invoke<void>("save_recovery_draft", { key, payload }),
    );
  queues.set(key, next);
  void next
    .finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    })
    .catch(() => {});
  return next;
}
export async function readRecovery<T>(
  key: string,
): Promise<RecoveryEnvelope<T> | null> {
  await queues.get(key)?.catch(() => {});
  return (
    (await invoke<RecoveryEnvelope<T> | null>("load_recovery_draft", {
      key,
    })) ?? null
  );
}
