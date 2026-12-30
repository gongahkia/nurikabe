import { invoke } from "@tauri-apps/api/core";
export const getItem = (key: string) =>
  invoke<string | null>("personal_key_get", { key });
export const saveItem = (key: string, password: string) =>
  invoke<void>("personal_key_save", { key, password });
export const removeItem = (key: string) =>
  invoke<void>("personal_key_remove", { key });
export const keyStoreName = () => (/mac/i.test(navigator.platform) ? "macOS Keychain" : "system keyring"); // Linux uses Secret Service

const REF = "@keychain:";
export const isKeyRef = (value?: string) => !!value?.startsWith(REF);
/** Save a secret and return the reference that settings may hold in its place. */
export const saveKeyRef = async (id: string, secret: string) => { await saveItem(id, secret); return REF + id; };
export const removeKeyRef = (ref: string) => (isKeyRef(ref) ? removeItem(ref.slice(REF.length)) : Promise.resolve());
export const sttKeyId = (provider: string) => `nurikabe.stt.${provider}`;
/** Replace references with their secrets, just before a request. */
export const resolveKeyRefs = async (variables: Record<string, string>): Promise<Record<string, string>> => {
  const resolved = { ...variables };
  for (const [name, value] of Object.entries(variables)) {
    if (!isKeyRef(value)) continue;
    const secret = await getItem(value.slice(REF.length));
    if (!secret) throw new Error("The saved API key could not be read from the system keyring. Save it again in Setup.");
    resolved[name] = secret;
  }
  return resolved;
};
