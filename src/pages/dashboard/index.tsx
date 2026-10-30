import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { saveItem } from "@/lib/personal-keys";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  KeyRound,
  Mic,
  MessageSquare,
  LoaderCircle,
  ArrowRight,
} from "lucide-react";
import { Button, Input } from "@/components";
import { PageLayout } from "@/layouts";
import { useApp } from "@/contexts";
import { fetchAIResponse, safeLocalStorage } from "@/lib";
import { DEFAULT_SYSTEM_PROMPT, STORAGE_KEYS } from "@/config";
import dsaPrompt from "@/config/presets/dsa.txt?raw";

type WhisperStatus = {
  available: boolean;
  model_ready: boolean;
  python_path: string;
  model: string;
};
const Dashboard = () => {
  const app = useApp();
  const navigate = useNavigate();
  const [key, setKey] = useState("");
  const [whisper, setWhisper] = useState<WhisperStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [testReply, setTestReply] = useState("");
  const [language, setLanguage] = useState("Python");
  const abort = useRef<AbortController | null>(null);
  const selected = app.selectedAIProvider;
  const provider = app.allAiProviders.find((p) => p.id === selected.provider);
  const update = (variables: Record<string, string>) =>
    app.onSetSelectedAIProvider({
      provider: selected.provider || "gemini",
      variables: { ...selected.variables, ...variables },
    });
  const refreshWhisper = async () =>
    setWhisper(await invoke<WhisperStatus>("local_whisper_status"));
  useEffect(() => {
    refreshWhisper().catch((e) => setError(String(e)));
    return () => abort.current?.abort();
  }, []);
  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError"))
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const selectPrompt = (coding: boolean) => {
    const prompt = coding
      ? `${dsaPrompt}\n\nUse ${language} for all code.`
      : DEFAULT_SYSTEM_PROMPT;
    app.setSystemPrompt(prompt);
    safeLocalStorage.setItem(STORAGE_KEYS.SYSTEM_PROMPT, prompt);
    setNotice(
      coding
        ? `Coding practice selected · ${language}`
        : "General assistant selected",
    );
  };
  return (
    <PageLayout
      title="huh — your personal assistant"
      description="Your AI provider. Speech processed on this Mac. A workspace that stays yours."
    >
      <div className="rounded-2xl border bg-muted/30 p-5 flex items-center justify-between gap-4">
        <div>
          <p className="font-medium">Make it yours in three steps</p>
          <p className="text-sm text-muted-foreground mt-1">
            Connect a model, check local speech, then open a conversation.
          </p>
        </div>
        <span className="text-xs rounded-full border bg-background px-3 py-1.5 whitespace-nowrap">
          Personal edition
        </span>
      </div>
      <section className="rounded-2xl border p-5 space-y-4">
        <div className="flex gap-3 items-start">
          <KeyRound className="size-5 mt-0.5 text-muted-foreground" />
          <div>
            <h2 className="font-semibold">1. Connect your AI</h2>
            <p className="text-sm text-muted-foreground mt-1">
              API keys saved here use macOS Keychain. Requests go directly to
              your chosen provider.
            </p>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm space-y-2">
            <span>Provider</span>
            <select
              aria-label="AI provider"
              value={selected.provider}
              className="block w-full h-10 rounded-md border bg-background px-3"
              onChange={(e) => {
                app.onSetSelectedAIProvider({
                  provider: e.target.value,
                  variables: {},
                });
                setKey("");
                setTestReply("");
              }}
            >
              <option value="">Choose a provider</option>
              {app.allAiProviders.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm space-y-2">
            <span>Model ID</span>
            <Input
              aria-label="Model ID"
              placeholder="Enter a model available to your account"
              value={selected.variables.model || ""}
              onChange={(e) => update({ model: e.target.value })}
              className="h-10"
            />
          </label>
        </div>
        {selected.provider !== "ollama" && (
          <div className="flex gap-2 items-end">
            <label className="text-sm space-y-2 flex-1">
              <span>
                API key{" "}
                {selected.variables.api_key?.startsWith("@keychain:") && (
                  <span className="text-muted-foreground">
                    · saved in Keychain
                  </span>
                )}
              </span>
              <Input
                aria-label="API key"
                type="password"
                autoComplete="off"
                placeholder="Paste your API key"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                className="h-10"
              />
            </label>
            <Button
              className="h-10"
              disabled={!key.trim() || !selected.provider || !!busy}
              onClick={() =>
                run("key", async () => {
                  const id = `huh.ai.${selected.provider}`;
                  await saveItem(id, key.trim());
                  update({ api_key: `@keychain:${id}` });
                  setKey("");
                  setNotice("API key saved in macOS Keychain.");
                })
              }
            >
              Save key
            </Button>
          </div>
        )}
        <div className="flex flex-wrap gap-3 items-center">
          <Button
            variant="outline"
            disabled={!provider || !selected.variables.model || !!busy}
            onClick={() =>
              run("ai", async () => {
                abort.current = new AbortController();
                setTestReply("");
                for await (const chunk of fetchAIResponse({
                  provider,
                  selectedProvider: selected,
                  userMessage: "Reply with the single word Ready.",
                  signal: abort.current.signal,
                }))
                  setTestReply((prev) => prev + chunk);
                setNotice("Connection works. You can start chatting.");
              })
            }
          >
            {busy === "ai" ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            Test connection
          </Button>
          {busy === "ai" && (
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              Cancel
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            Sends one short request using your provider account.
          </span>
        </div>
        {testReply && (
          <p className="text-sm rounded-lg bg-muted p-3" aria-live="polite">
            {testReply}
          </p>
        )}
        <button
          className="text-xs text-muted-foreground underline underline-offset-4"
          onClick={() => navigate("/dev-space")}
        >
          Custom endpoints and advanced provider settings
        </button>
      </section>
      <section className="rounded-2xl border p-5 space-y-4">
        <div className="flex gap-3 items-start">
          <Mic className="size-5 mt-0.5 text-muted-foreground" />
          <div>
            <h2 className="font-semibold">2. Local speech with Whisper</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Audio is transcribed locally. The transcript is sent to your AI
              provider when you ask for a response.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm">
            {whisper
              ? `${whisper.available ? "Python ready" : "Python setup needed"} · ${whisper.model_ready ? "model downloaded" : "model not downloaded"}`
              : "Checking this Mac…"}
          </span>
        </div>
        {whisper && (
          <div className="flex flex-wrap gap-3 items-center">
            <label className="text-sm">
              Model{" "}
              <select
                aria-label="Whisper model"
                className="ml-2 h-10 rounded-md border bg-background px-3"
                value={whisper.model}
                disabled={!!busy}
                onChange={(e) =>
                  setWhisper({ ...whisper, model: e.target.value })
                }
              >
                <option value="tiny.en">Tiny · English · faster</option>
                <option value="base.en">Base · English · balanced</option>
                <option value="tiny">Tiny · multilingual</option>
                <option value="base">Base · multilingual</option>
              </select>
            </label>
            <Button
              variant="outline"
              disabled={!whisper.available || !!busy}
              onClick={() =>
                run("whisper", async () => {
                  await invoke("configure_local_whisper", {
                    pythonPath: whisper.python_path,
                    model: whisper.model,
                  });
                  await invoke("warmup_local_whisper");
                  await refreshWhisper();
                  app.onSetSelectedSttProvider({
                    provider: "local-whisper",
                    variables: {},
                  });
                  setNotice(
                    "Local Whisper is ready. Your first recording can now be transcribed.",
                  );
                })
              }
            >
              {busy === "whisper" && (
                <LoaderCircle className="size-4 animate-spin" />
              )}
              {busy === "whisper"
                ? "Preparing model…"
                : "Prepare & use local Whisper"}
            </Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Preparing downloads the selected model once if needed. Microphone and
          system-audio permissions are requested when you use those features.
        </p>
        {whisper && !whisper.available && (
          <p className="text-sm">
            Run <code>scripts/setup-whisper.sh</code> from the combined project,
            then reopen huh.
          </p>
        )}
      </section>
      <section className="rounded-2xl border p-5 space-y-4">
        <div className="flex gap-3 items-start">
          <MessageSquare className="size-5 mt-0.5 text-muted-foreground" />
          <div>
            <h2 className="font-semibold">3. Choose a starting point</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Choose a general assistant or a focused coding practice prompt.
              You can edit prompts later.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => selectPrompt(false)}>
            General assistant
          </Button>
          <select
            aria-label="Coding language"
            className="h-9 border rounded-md bg-background px-2 text-sm"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            {["Python", "JavaScript", "Java", "C++"].map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          <Button variant="outline" onClick={() => selectPrompt(true)}>
            Coding practice
          </Button>
        </div>
        <Button onClick={() => navigate("/chats")}>
          Open chats <ArrowRight className="size-4" />
        </Button>
      </section>
      {(error || notice) && (
        <div
          role={error ? "alert" : "status"}
          className={`sticky bottom-4 rounded-xl border p-4 text-sm shadow-sm bg-background ${error ? "text-destructive border-destructive/40" : "text-foreground"}`}
        >
          {error || notice}
        </div>
      )}
    </PageLayout>
  );
};
export default Dashboard;
