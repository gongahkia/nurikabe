import { FlatSelect } from "@/components/FlatSelect";
import { useEffect, useMemo, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { saveItem, keyStoreName } from "@/lib/personal-keys";
import { CheckCircle2, CircleAlert, LoaderCircle, SlidersHorizontal } from "lucide-react";
import { Button, Input, Popover, PopoverContent, PopoverTrigger } from "@/components";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { PageLayout } from "@/layouts";
import { useApp } from "@/contexts";
import { useSettings } from "@/hooks";
import { fetchAIResponse, safeLocalStorage, usesVariable } from "@/lib";
import { providerMeta } from "@/config/provider-meta";
import { CustomProviders as CustomAiProviders } from "@/pages/dev/components/ai-configs/CustomProvider";
import { STTProviders } from "@/pages/dev/components";
import type { TYPE_PROVIDER } from "@/types";

type WhisperStatus = { available: boolean; uv: boolean; model_ready: boolean; python_path: string; model: string };
type CliInfo = { id: string; found: boolean; version?: string | null };
type Check = { state: "idle" | "checking" | "ok" | "error"; message?: string };
const CHECK_KEY = "nurikabe_connection_ok"; // signature of the last config that answered
const CLI_MODELS: Record<string, string[]> = { claude: ["sonnet", "opus", "haiku"], gemini: ["gemini-2.5-pro", "gemini-2.5-flash"] };
const modelLabel = (cli: string | undefined, model: string) => // "sonnet" reads "Sonnet"; the CLI still gets the lowercase alias
  cli === "claude" && CLI_MODELS.claude.includes(model) ? model[0].toUpperCase() + model.slice(1) : model;
const modelFromInput = (cli: string | undefined, model: string, typed: string) => {
  const shown = modelLabel(cli, model);
  const next = shown && typed.startsWith(shown) ? model + typed.slice(shown.length) : typed;
  return cli === "claude" && CLI_MODELS.claude.includes(next.toLowerCase()) ? next.toLowerCase() : next;
};

const ProviderIcon = ({ id }: { id?: string }) => {
  const { icon, label } = providerMeta(id);
  return icon ? <img src={icon} alt="" className="size-4 shrink-0 rounded-sm" />
    : <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-sm bg-muted text-[9px] font-semibold">{label[0]}</span>;
};

const Reveal = ({ children }: { children: React.ReactNode }) => ( // slides in once ready, takes no space before that
  <div className="nk-reveal"><p role="status" className="flex min-h-0 items-center gap-2 overflow-hidden text-sm"><CheckCircle2 className="size-4 shrink-0" />{children}</p></div>
);

const Step = ({ title, settingsLabel, settings, busy, children }: { title: string; settingsLabel: string; settings: React.ReactNode; busy?: boolean; children: React.ReactNode }) => (
  <section className="space-y-4 border-b pb-6">
    <div className="flex items-center gap-2">
      <h2 className="font-semibold leading-7">{title}</h2>
      {busy && <LoaderCircle aria-hidden className="nk-fade size-3.5 animate-spin text-muted-foreground" />}
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="ml-auto size-8 text-muted-foreground" title={settingsLabel} aria-label={settingsLabel}><SlidersHorizontal className="size-4" /></Button>
        </PopoverTrigger>
        <PopoverContent align="end" aria-label={settingsLabel} className="w-[460px] max-w-[calc(100vw-2rem)] max-h-[calc(var(--radix-popover-content-available-height)-1rem)] overflow-y-auto rounded-xl p-4"
          onInteractOutside={(e) => { if ((e.currentTarget as HTMLElement | null)?.querySelector("textarea")) e.preventDefault(); }}>{/* keep a half-filled provider form open */}
          {settings}
        </PopoverContent>
      </Popover>
    </div>
    {children}
  </section>
);

const Dashboard = () => {
  const app = useApp();
  const settings = useSettings();
  const [key, setKey] = useState("");
  const [whisper, setWhisper] = useState<WhisperStatus | null>(null);
  const [readyModel, setReadyModel] = useState(""); // model the last status check found on disk
  const [clis, setClis] = useState<Record<string, CliInfo>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [whisperStep, setWhisperStep] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const [retry, setRetry] = useState(0);
  const selected = app.selectedAIProvider;
  const provider = app.allAiProviders.find((p) => p.id === selected.provider);
  const isCli = !!provider?.cli;
  const needsKey = !!provider && !isCli && selected.provider !== "ollama" && usesVariable(provider, "API_KEY");
  const needsModel = !!provider && !isCli && usesVariable(provider, "MODEL");
  const update = (variables: Record<string, string>) =>
    app.onSetSelectedAIProvider({ provider: selected.provider, variables: { ...selected.variables, ...variables } });
  const refreshWhisper = async () => {
    const status = await invoke<WhisperStatus>("local_whisper_status");
    setWhisper(status);
    setReadyModel(status?.model_ready ? status.model : "");
  };
  useEffect(() => {
    refreshWhisper().catch((e) => setError(String(e)));
    invoke<CliInfo[]>("cli_status").then((list) => setClis(Object.fromEntries((list ?? []).map((c) => [c.id, c])))).catch(() => {});
  }, []);

  const groups = useMemo(() => {
    const by = (f: (p: TYPE_PROVIDER) => boolean) => app.allAiProviders.filter((p) => p.id && f(p));
    return { cli: by((p) => !!p.cli), api: by((p) => !p.cli && !p.isCustom), custom: by((p) => !!p.isCustom) };
  }, [app.allAiProviders]);

  const sig = JSON.stringify([selected.provider, selected.variables.model ?? "", selected.variables.api_key ?? ""]);
  useEffect(() => { // connection is checked automatically whenever provider, model or key change
    if (!provider || (needsModel && !selected.variables.model?.trim()) || (needsKey && !selected.variables.api_key)) { setCheck({ state: "idle" }); return; }
    if (retry === 0 && safeLocalStorage.getItem(CHECK_KEY) === sig) { setCheck({ state: "ok" }); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setCheck({ state: "checking" });
      try {
        for await (const _ of fetchAIResponse({ provider, selectedProvider: selected, userMessage: "Reply with the single word Ready.", signal: ctrl.signal })) void _;
        safeLocalStorage.setItem(CHECK_KEY, sig);
        setCheck({ state: "ok" });
      } catch (e) {
        if (!ctrl.signal.aborted) setCheck({ state: "error", message: e instanceof Error ? e.message : String(e) });
      }
    }, 800);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [sig, retry]);

  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name); setError(""); setNotice("");
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };
  const cliLabel = (p: TYPE_PROVIDER) => {
    const info = clis[p.cli!];
    return info && !info.found ? "not installed" : "";
  };
  const item = (p: TYPE_PROVIDER, extra?: string, disabled?: boolean) => (
    <SelectItem key={p.id} value={p.id!} disabled={disabled} className="h-9 rounded-md px-2.5">
      <span className="flex items-center gap-2"><ProviderIcon id={p.id} />{providerMeta(p.id).label}
        {extra && <span className="text-xs text-muted-foreground">{extra}</span>}</span>
    </SelectItem>
  );
  const modelReady = !!whisper && whisper.model === readyModel;
  const whisperReady = !!whisper?.available && modelReady && busy !== "whisper";

  return (
    <PageLayout title="Setup" description="Connect an AI and speech.">
      <Step title="AI provider" settingsLabel="AI provider settings" busy={check.state === "checking"} settings={<CustomAiProviders {...settings} />}>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm space-y-2">
            <span>Provider</span>
            <Select value={selected.provider || undefined} onValueChange={(value) => { app.onSetSelectedAIProvider({ provider: value, variables: {} }); setKey(""); setRetry(0); }}>
              <SelectTrigger aria-label="AI provider" className="w-full data-[size=default]:h-10">
                <SelectValue placeholder="Choose a provider" />
              </SelectTrigger>
              <SelectContent position="popper" className="max-h-96">
                <SelectGroup><SelectLabel>Local CLI · uses your subscription</SelectLabel>
                  {groups.cli.map((p) => item(p, cliLabel(p), clis[p.cli!] && !clis[p.cli!].found))}</SelectGroup>
                <SelectSeparator />
                <SelectGroup><SelectLabel>API key</SelectLabel>{groups.api.map((p) => item(p))}</SelectGroup>
                {groups.custom.length > 0 && <><SelectSeparator /><SelectGroup><SelectLabel>Custom</SelectLabel>
                  {groups.custom.map((p, i) => <SelectItem key={p.id} value={p.id!} className="h-9 rounded-md px-2.5">Custom provider {i + 1}</SelectItem>)}</SelectGroup></>}
              </SelectContent>
            </Select>
          </label>
          <label className="text-sm space-y-2">
            <span>Model</span>
            <Input aria-label="Model" list="model-suggestions" className="h-10" value={modelLabel(provider?.cli, selected.variables.model || "")}
              placeholder={isCli ? "Default from the CLI's config" : "Enter a model available to your account"}
              onChange={(e) => update({ model: modelFromInput(provider?.cli, selected.variables.model || "", e.target.value) })} />
            <datalist id="model-suggestions">{(CLI_MODELS[provider?.cli ?? ""] ?? []).map((m) => <option key={m} value={modelLabel(provider?.cli, m)} />)}</datalist>
          </label>
        </div>
        {needsKey && (
          <div className="flex gap-2 items-end">
            <label className="text-sm space-y-2 flex-1">
              <span>API key {selected.variables.api_key?.startsWith("@keychain:") && <span className="text-muted-foreground">· saved in {keyStoreName()}</span>}</span>
              <Input aria-label="API key" type="password" autoComplete="off" placeholder="Paste your API key" value={key} onChange={(e) => setKey(e.target.value)} className="h-10" />
            </label>
            <Button className="h-10" disabled={!key.trim() || !!busy} onClick={() => run("key", async () => {
              const id = `nurikabe.ai.${selected.provider}`;
              await saveItem(id, key.trim());
              update({ api_key: `@keychain:${id}` });
              setKey("");
              setNotice(`API key saved in ${keyStoreName()}.`);
            })}>Save key</Button>
          </div>
        )}
        {check.state === "ok" && <Reveal>Connected via {providerMeta(selected.provider).label} · checked automatically</Reveal>}
        {check.state === "error" && (
          <p role="alert" className="nk-enter flex items-center gap-2 text-sm">
            <CircleAlert className="size-4 shrink-0 text-destructive" /><span className="min-w-0 break-words text-destructive">Couldn't connect: {check.message}</span>
            <button className="shrink-0 underline underline-offset-4" onClick={() => setRetry((r) => r + 1)}>Try again</button>
          </p>
        )}
      </Step>
      <Step title="Speech" settingsLabel="Speech settings" settings={<STTProviders {...settings} />}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm space-y-2">
            <span>Local Whisper model</span>
            <span className="flex items-center gap-2">
              <ProviderIcon id="local-whisper" />
              <FlatSelect label="Whisper model" value={whisper?.model ?? "tiny.en"} className="w-auto min-w-56" disabled={!whisper || !!busy}
                onValueChange={(model) => whisper && setWhisper({ ...whisper, model })}
                options={[{ value: "tiny.en", label: "Tiny · English · faster" }, { value: "base.en", label: "Base · English · balanced" }, { value: "tiny", label: "Tiny · multilingual" }, { value: "base", label: "Base · multilingual" }]} />
            </span>
          </label>
          <Button variant="outline" className="h-10" disabled={!whisper || (!whisper.available && !whisper.uv) || !!busy} onClick={() => whisper && run("whisper", async () => {
            setWhisperStep("");
            if (whisper.available) await invoke("configure_local_whisper", { pythonPath: whisper.python_path, model: whisper.model });
            else {
              const onProgress = new Channel<string>();
              onProgress.onmessage = (line) => setWhisperStep(line);
              await invoke("setup_local_whisper", { model: whisper.model, onProgress });
            }
            setWhisperStep(`Downloading the ${whisper.model} model…`);
            await invoke("warmup_local_whisper");
            await refreshWhisper();
            app.onSetSelectedSttProvider({ provider: "local-whisper", variables: {} });
            setNotice("Local Whisper is ready. Your first recording can now be transcribed.");
          })}>
            {busy === "whisper" && <LoaderCircle className="size-4 animate-spin" />}
            {busy === "whisper" ? "Setting up…" : whisper && !whisper.available ? "Set up & use local Whisper" : "Prepare & use local Whisper"}
          </Button>
        </div>
        {whisperReady ? <Reveal>Python ready · model downloaded</Reveal> : (
          <p className="text-sm text-muted-foreground truncate" title={busy === "whisper" ? whisperStep : undefined}>
            {busy === "whisper" ? whisperStep || "Starting…" : whisper ? `${whisper.available ? "Python ready" : "Python setup needed"} · ${modelReady ? "model downloaded" : "model not downloaded"}` : "Checking…"}
          </p>
        )}
        {whisper && !whisper.available && busy !== "whisper" && (whisper.uv
          ? <p className="text-sm">Setup installs Python 3.11, Whisper and PyTorch for CPU once (about 1 GB on disk). Transcription stays on this device.</p>
          : <p className="text-sm">Install <button className="underline underline-offset-4" onClick={() => openUrl("https://docs.astral.sh/uv/")}>uv</button>, then reopen this page to set up local Whisper.</p>)}
      </Step>
      {(error || notice) && (
        <div key={error || notice} role={error ? "alert" : "status"} className={`nk-enter sticky bottom-4 rounded-lg border p-4 text-sm bg-background ${error ? "text-destructive border-destructive/40" : ""}`}>{error || notice}</div>
      )}
    </PageLayout>
  );
};
export default Dashboard;
