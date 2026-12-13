// Choose an AI provider and add your own API key. The key is checked with one small call, then kept ONLY in this
// browser ("Remember on this device" -> until removed or sign-out; otherwise until the browser closes).
// The DocuMind server never stores it.
import { useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Eye, EyeOff, KeyRound, Loader2, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  HF_TOKEN_URL,
  PROVIDERS,
  clearAiKeys,
  isRemembered,
  keyHint,
  readAiKeys,
  saveAiKeys,
  type AiKeys,
  type AiProvider,
} from "@/lib/ai-keys";
import { api } from "@/lib/documind-api";

type Step = "edit" | "reindex";

function SecretInput({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder: string }) {
  const [shown, setShown] = useState(false);
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium">{label}</span>
      <span className="relative block">
        <input
          type={shown ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          maxLength={512}
          className="w-full rounded-xl border border-input bg-background/40 py-2 pl-3 pr-10 font-mono text-xs outline-hidden focus:border-primary/60"
        />
        <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? "Hide" : "Show"} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground">
          {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </span>
    </label>
  );
}

export function AiKeyDialog({
  open,
  onOpenChange,
  required = false,
  reason,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** No closing until a key is saved (first visit to the workspace). */
  required?: boolean;
  /** Why the dialog opened, e.g. "Gemini rejected the API key." */
  reason?: string | undefined;
}) {
  const queryClient = useQueryClient();
  const current = open ? readAiKeys() : null;
  const [provider, setProvider] = useState<AiProvider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [hfToken, setHfToken] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("edit");
  const [reindexCount, setReindexCount] = useState(0);

  // Fresh form each time it opens (keys are never pre-filled into inputs; only a hint is shown).
  useEffect(() => {
    if (!open) return;
    const keys = readAiKeys();
    setProvider(keys?.provider ?? "gemini");
    setApiKey("");
    setHfToken("");
    setRemember(keys ? isRemembered() : true);
    setError(null);
    setStep("edit");
  }, [open]);

  const meta = PROVIDERS.find((p) => p.id === provider)!;
  const sameProvider = current?.provider === provider;
  const canClose = !required || !!current;

  async function save() {
    // Leaving a field empty keeps the saved value (only when the provider is unchanged).
    const candidate: AiKeys = {
      provider,
      apiKey: apiKey.trim() || (sameProvider ? current!.apiKey : ""),
      ...(provider === "groq" ? { hfToken: hfToken.trim() || (sameProvider ? current?.hfToken ?? "" : "") } : {}),
    };
    if (!candidate.apiKey) return setError(`Paste your ${meta.keyLabel}.`);
    if (provider === "groq" && !candidate.hfToken) return setError("Paste your Hugging Face token as well.");
    setBusy(true);
    setError(null);
    try {
      await api.checkAiKey(candidate); // one small test call; the server doesn't keep the key
      saveAiKeys(candidate, remember);
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      const status = await api.aiKeyStatus().catch(() => null);
      if (status && status.reindex_needed > 0) {
        setReindexCount(status.reindex_needed);
        setStep("reindex");
      } else {
        onOpenChange(false);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reindex() {
    setBusy(true);
    setError(null);
    try {
      await api.reindexDocuments();
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    clearAiKeys();
    setApiKey("");
    setHfToken("");
    if (!required) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next || canClose) && onOpenChange(next)}>
      <DialogContent
        className={`max-h-[92dvh] overflow-y-auto sm:max-w-lg ${canClose ? "" : "[&>button:last-child]:hidden"}`}
        onEscapeKeyDown={(event) => !canClose && event.preventDefault()}
        onInteractOutside={(event) => !canClose && event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display font-light">
            <KeyRound className="h-4 w-4 text-primary" /> {step === "reindex" ? "Re-index your documents" : "Your AI provider & API key"}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {step === "reindex"
              ? `${reindexCount} document${reindexCount === 1 ? " was" : "s were"} indexed with a different AI provider. Re-index ${reindexCount === 1 ? "it" : "them"} so Ask AI can search ${reindexCount === 1 ? "it" : "them"} with your new key.`
              : "DocuMind runs on your own AI account. Choose a provider and paste your key to get started."}
          </DialogDescription>
        </DialogHeader>

        {step === "edit" ? (
          <div className="space-y-4">
            {reason && <p className="rounded-xl border border-chart-5/30 bg-chart-5/10 px-3 py-2 text-[11px] text-chart-5">{reason}</p>}

            <div role="radiogroup" aria-label="AI provider" className="grid grid-cols-3 gap-2">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={provider === p.id}
                  onClick={() => { setProvider(p.id); setError(null); }}
                  className={`rounded-xl border px-2 py-2.5 text-xs transition-colors ${provider === p.id ? "glow-border bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"}`}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{meta.note}</p>

            <div className="space-y-1">
              <SecretInput value={apiKey} onChange={setApiKey} label={meta.keyLabel} placeholder={sameProvider ? `Saved: ${keyHint(current?.apiKey)} (leave empty to keep)` : "Paste your key"} />
              <a href={meta.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
                Get a {meta.name} key <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            {provider === "groq" && (
              <div className="space-y-1">
                <SecretInput value={hfToken} onChange={setHfToken} label="Hugging Face token (for indexing and search)" placeholder={sameProvider && current?.hfToken ? `Saved: ${keyHint(current.hfToken)} (leave empty to keep)` : "hf_…"} />
                <a href={HF_TOKEN_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
                  Get a Hugging Face token (read access) <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            )}

            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="mt-0.5 accent-[var(--primary)]" />
              <span>
                Remember on this device
                <span className="block text-[11px] text-muted-foreground">
                  {remember ? "Kept in this browser until you remove it or sign out." : "Forgotten when you close the browser."}
                </span>
              </span>
            </label>

            <p className="flex items-start gap-2 rounded-xl border border-border bg-background/30 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              Your key stays in this browser. DocuMind uses it only while handling your request and never stores it on its servers.
            </p>

            {error && <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">{error}</p>}

            <div className="flex items-center justify-between gap-2">
              {current ? (
                <button type="button" onClick={remove} className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" /> Remove key from this browser
                </button>
              ) : (
                <span />
              )}
              <button type="button" onClick={save} disabled={busy} className="glow-border inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-4 py-2 text-xs transition-colors hover:bg-primary/25 disabled:opacity-50">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> : <Check className="h-3.5 w-3.5 text-primary" />}
                {busy ? "Checking key…" : "Check & save"}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {error && <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">{error}</p>}
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => onOpenChange(false)} className="rounded-full border border-border px-4 py-2 text-xs text-muted-foreground hover:text-foreground">
                Later
              </button>
              <button type="button" onClick={reindex} disabled={busy} className="glow-border inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-4 py-2 text-xs transition-colors hover:bg-primary/25 disabled:opacity-50">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> : <RefreshCw className="h-3.5 w-3.5 text-primary" />}
                Re-index {reindexCount} document{reindexCount === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
