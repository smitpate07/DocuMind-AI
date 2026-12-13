// The user's own AI key lives only in this browser - never on the DocuMind server.
// "Remember on this device" -> localStorage (until removed or sign-out); otherwise sessionStorage (until the
// browser closes). The key is sent to the DocuMind API with each request that needs it, over HTTPS.
import { useEffect, useState } from "react";

export type AiProvider = "gemini" | "openai" | "groq";
export type AiKeys = { provider: AiProvider; apiKey: string; hfToken?: string };

const STORAGE_KEY = "documind-ai-key";
const CHANGED = "documind-ai-key-changed";
const REQUIRED = "documind-ai-key-required";

export const PROVIDERS: { id: AiProvider; name: string; keyLabel: string; keyUrl: string; note: string }[] = [
  { id: "gemini", name: "Google Gemini", keyLabel: "Gemini API key", keyUrl: "https://aistudio.google.com/apikey", note: "One key for answers, summaries and search." },
  { id: "openai", name: "OpenAI", keyLabel: "OpenAI API key", keyUrl: "https://platform.openai.com/api-keys", note: "One key for answers, summaries and search." },
  { id: "groq", name: "Groq", keyLabel: "Groq API key", keyUrl: "https://console.groq.com/keys", note: "Groq writes answers; a Hugging Face token is also needed to index and search documents." },
];
export const HF_TOKEN_URL = "https://huggingface.co/settings/tokens";

function storages(): Storage[] {
  try {
    return [window.sessionStorage, window.localStorage];
  } catch {
    return []; // storage blocked: the key can't be kept, the dialog will ask each time
  }
}

export function readAiKeys(): AiKeys | null {
  for (const store of storages()) {
    try {
      const raw = store.getItem(STORAGE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as AiKeys;
      if (parsed.provider && parsed.apiKey) return parsed;
    } catch {
      /* unreadable entry: ignore */
    }
  }
  return null;
}

export function saveAiKeys(keys: AiKeys, remember: boolean) {
  clearAiKeys(false);
  try {
    (remember ? window.localStorage : window.sessionStorage).setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch {
    /* storage blocked */
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function clearAiKeys(notify = true) {
  for (const store of storages()) {
    try {
      store.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  if (notify) window.dispatchEvent(new Event(CHANGED));
}

export function isRemembered(): boolean {
  try {
    return !!window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
}

/** Headers that carry the key to the DocuMind API (empty when no key is set). */
export function aiKeyHeaders(): Record<string, string> {
  const keys = readAiKeys();
  if (!keys) return {};
  return {
    "X-AI-Provider": keys.provider,
    "X-AI-Key": keys.apiKey,
    ...(keys.provider === "groq" && keys.hfToken ? { "X-HF-Token": keys.hfToken } : {}),
  };
}

/** Last 4 characters only, for showing which key is set. */
export function keyHint(key?: string) {
  return key ? `••••${key.slice(-4)}` : "";
}

/** Ask the app to show the key dialog (e.g. the API said a key is missing or was rejected). */
export function requestAiKey(message?: string) {
  window.dispatchEvent(new CustomEvent(REQUIRED, { detail: message }));
}

export function onAiKeyRequested(handler: (message?: string) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<string | undefined>).detail);
  window.addEventListener(REQUIRED, listener);
  return () => window.removeEventListener(REQUIRED, listener);
}

/** The current key (re-renders when it's saved or removed, in this tab or another). */
export function useAiKeys(): AiKeys | null | undefined {
  const [keys, setKeys] = useState<AiKeys | null | undefined>(undefined);
  useEffect(() => {
    const update = () => setKeys(readAiKeys());
    update();
    window.addEventListener(CHANGED, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(CHANGED, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return keys;
}
