import { invoke } from "@tauri-apps/api/core";
export const getItem = (key: string) =>
  invoke<string | null>("personal_key_get", { key });
export const saveItem = (key: string, password: string) =>
  invoke<void>("personal_key_save", { key, password });
export const removeItem = (key: string) =>
  invoke<void>("personal_key_remove", { key });
export const keyStoreName = () => (/mac/i.test(navigator.platform) ? "macOS Keychain" : "system keyring"); // Linux uses Secret Service
