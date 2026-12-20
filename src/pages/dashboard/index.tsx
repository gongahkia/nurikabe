import { FlatSelect } from "@/components/FlatSelect";
import { useEffect, useMemo, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { saveItem, keyStoreName } from "@/lib/personal-keys";
import { CheckCircle2, CircleAlert, LoaderCircle, ChevronRight } from "lucide-react";
import { Button, Input } from "@/components";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { PageLayout } from "@/layouts";
import { useApp } from "@/contexts";
import { useSettings } from "@/hooks";
import { fetchAIResponse, safeLocalStorage } from "@/lib";
import { providerMeta } from "@/config/provider-meta";
import { CustomProviders as CustomAiProviders } from "@/pages/dev/components/ai-configs/CustomProvider";
import { STTProviders } from "@/pages/dev/components";
import type { TYPE_PROVIDER } from "@/types";

type WhisperStatus = { available: boolean; uv: boolean; model_ready: boolean; python_path: string; model: string };
type CliInfo = { id: string; found: boolean; version?: string | null };
type Check = { state: "idle" | "checking" | "ok" | "error"; message?: string };
const CHECK_KEY = "nurikabe_connection_ok"; // signature of the last config that answered
const CLI_MODELS: Record<string, string[]> = { claude: ["sonnet", "opus", "haiku"], gemini: ["gemini-2.5-pro", "gemini-2.5-flash"] };

const ProviderIcon = ({ id }: { id?: string }) => {
  const { icon, label } = providerMeta(id);
  return icon ? <img src={icon} alt="" className="size-4 shrink-0 rounded-sm" />
    : <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-sm bg-muted text-[9px] font-semibold">{label[0]}</span>;
};

const Step = ({ n, done, title, children }: { n: number; done?: boolean; title: string; children: React.ReactNode }) => (
  <section className="flex gap-4 border-b pb-6">
    <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${done ? "bg-foreground text-background" : "border"}`}>{done ? "✓" : n}</span>
    <div className="flex-1 min-w-0 space-y-4"><h2 className="font-semibold leading-7">{title}</h2>{children}</div>
  </section>
);

const Advanced = ({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) => (
  <details className="group rounded-lg border">
    <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
      <ChevronRight className="size-4 transition-transform group-open:rotate-90" />
      <span className="font-medium">{title}</span><span className="text-muted-foreground">· {hint}</span>
    </summary>
    <div className="space-y-4 border-t p-4">{children}</div>
  </details>
);

const Dashboard = () => {
  const app = useApp();
  const settings = useSettings();
  const [key, setKey] = useState("");
  const [whisper, setWhisper] = useState<WhisperStatus | null>(null);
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
  const needsKey = !!provider && !isCli && selected.provider !== "ollama";
  const update = (variables: Record<string, string>) =>
    app.onSetSelectedAIProvider({ provider: selected.provider, variables: { ...selected.variables, ...variables } });
  const refreshWhisper = async () => setWhisper(await invoke<WhisperStatus>("local_whisper_status"));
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
    if (!provider || (!isCli && !selected.variables.model?.trim()) || (needsKey && !selected.variables.api_key)) { setCheck({ state: "idle" }); return; }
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
    return info ? (info.found ? `found${info.version ? ` · ${info.version}` : ""}` : "not installed") : "";
  };
  const item = (p: TYPE_PROVIDER, extra?: string, disabled?: boolean) => (
    <SelectItem key={p.id} value={p.id!} disabled={disabled} className="h-9 rounded-md px-2.5">
      <span className="flex items-center gap-2"><ProviderIcon id={p.id} />{providerMeta(p.id).label}
        {extra && <span className="text-xs text-muted-foreground">{extra}</span>}</span>
    </SelectItem>
  );
  const sttReady = app.selectedSttProvider.provider === "local-whisper" && !!whisper?.model_ready;

  return (
    <PageLayout title="Setup" description={`Connect an AI and speech. Keys stay in your ${keyStoreName()}.`}>
      <Step n={1} done={check.state === "ok"} title="AI provider">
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
            <Input aria-label="Model" list="model-suggestions" className="h-10" value={selected.variables.model || ""}
              placeholder={isCli ? "Default from the CLI's config" : "Enter a model available to your account"}
              onChange={(e) => update({ model: e.target.value })} />
            <datalist id="model-suggestions">{(CLI_MODELS[provider?.cli ?? ""] ?? []).map((m) => <option key={m} value={m} />)}</datalist>
            {isCli && <span className="block text-xs text-muted-foreground">Passed to the CLI's model flag</span>}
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
        <p key={check.state} role="status" aria-live="polite" className="nk-fade flex min-h-5 items-center gap-2 text-sm">
          {check.state === "checking" && <><LoaderCircle className="size-4 animate-spin" />Checking connection…</>}
          {check.state === "ok" && <><CheckCircle2 className="size-4" />Connected via {providerMeta(selected.provider).label} · checked automatically</>}
          {check.state === "error" && <><CircleAlert className="size-4 text-destructive" /><span className="text-destructive">Couldn't connect: {check.message}</span>
            <button className="underline underline-offset-4" onClick={() => setRetry((r) => r + 1)}>Try again</button></>}
        </p>
        <Advanced title="Advanced" hint="custom endpoints and providers"><CustomAiProviders {...settings} /></Advanced>
      </Step>
      <Step n={2} done={sttReady} title="Speech">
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
        <p className="text-sm text-muted-foreground truncate" title={busy === "whisper" ? whisperStep : undefined}>
          {busy === "whisper" ? whisperStep || "Starting…" : whisper ? `${whisper.available ? "Python ready" : "Python setup needed"} · ${whisper.model_ready ? "model downloaded" : "model not downloaded"}` : "Checking…"}
        </p>
        {whisper && !whisper.available && busy !== "whisper" && (whisper.uv
          ? <p className="text-sm">Setup installs Python 3.11, Whisper and PyTorch for CPU once (about 1 GB on disk). Transcription stays on this device.</p>
          : <p className="text-sm">Install <button className="underline underline-offset-4" onClick={() => openUrl("https://docs.astral.sh/uv/")}>uv</button>, then reopen this page to set up local Whisper.</p>)}
        <Advanced title="Advanced" hint="use a different speech-to-text provider"><STTProviders {...settings} /></Advanced>
      </Step>
      {(error || notice) && (
        <div key={error || notice} role={error ? "alert" : "status"} className={`nk-enter sticky bottom-4 rounded-lg border p-4 text-sm bg-background ${error ? "text-destructive border-destructive/40" : ""}`}>{error || notice}</div>
      )}
    </PageLayout>
  );
};
export default Dashboard;
