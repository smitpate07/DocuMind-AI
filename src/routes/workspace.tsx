import { createFileRoute, Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, CloudUpload, FileText, MessagesSquare, Search, Send, Trash2, Info } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { LogoMark } from "@/components/site/Logo";
import { Ambient } from "@/components/site/Ambient";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/workspace")({
  head: () => pageHead("Workspace", "Upload documents, search them and ask questions in the DocuMind AI workspace."),
  component: Workspace,
});

const ACCEPT = [".pdf", ".docx", ".txt"];
type Doc = { id: string; name: string; size: number; ext: string; status: "awaiting" };
type Msg = { role: "user" | "system"; text: string };

function fmt(n: number) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function Workspace() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [drag, setDrag] = useState(false);
  const [query, setQuery] = useState("");
  const [rejected, setRejected] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"docs" | "ask">("docs");
  const input = useRef<HTMLInputElement>(null);

  function add(files: FileList | null) {
    if (!files) return;
    const ok: Doc[] = [];
    const bad: string[] = [];
    Array.from(files).forEach((f) => {
      const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
      if (ACCEPT.includes(ext)) ok.push({ id: `${f.name}-${f.size}-${f.lastModified}`, name: f.name, size: f.size, ext: ext.slice(1).toUpperCase(), status: "awaiting" });
      else bad.push(f.name);
    });
    setRejected(bad.length ? `Not supported: ${bad.join(", ")}` : null);
    setDocs((d) => [...ok.filter((n) => !d.some((x) => x.id === n.id)), ...d]);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDrag(false);
    add(e.dataTransfer.files);
  }

  function ask(e: FormEvent) {
    e.preventDefault();
    const text = q.trim();
    if (!text) return;
    setMsgs((m) => [...m, { role: "user", text }, { role: "system", text: "The AI engine isn't connected yet, so this question can't be answered. Once document processing is connected, answers with source citations will appear here." }]);
    setQ("");
  }

  const shown = docs.filter((d) => d.name.toLowerCase().includes(query.toLowerCase()));

  const docsPanel = (
    <section className="flex min-h-0 flex-col gap-3">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        aria-label="Upload documents"
        className={`relative flex shrink-0 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-dashed p-[clamp(1rem,3.5vh,2rem)] text-center transition-all ${drag ? "border-primary bg-primary/10 shadow-[0_0_40px_-8px_var(--glow)]" : "border-primary/25 bg-card hover:border-primary/50"}`}
      >
        <CloudUpload className="h-[clamp(1.5rem,4vh,2.25rem)] w-[clamp(1.5rem,4vh,2.25rem)] text-primary" strokeWidth={1.3} />
        <div className="font-display text-sm">Drop documents here or <span className="text-primary">browse</span></div>
        <div className="flex gap-1.5">
          {["PDF", "DOCX", "TXT"].map((f) => (
            <span key={f} className="rounded-md border border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">{f}</span>
          ))}
        </div>
        <input ref={input} type="file" multiple accept={ACCEPT.join(",")} className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      </div>
      {rejected && <p className="text-xs text-destructive">{rejected}</p>}

      <div className="glass flex min-h-0 flex-1 flex-col rounded-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-xs font-medium">Documents <span className="text-muted-foreground">({docs.length})</span></span>
          <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Status</span>
        </div>
        <ul className="thin-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {shown.length === 0 && (
            <li className="flex h-full min-h-20 items-center justify-center px-4 text-center text-xs text-muted-foreground">
              {docs.length ? "No documents match your search." : "No documents yet. Upload a file to get started."}
            </li>
          )}
          <AnimatePresence initial={false}>
            {shown.map((d) => (
              <motion.li key={d.id} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} className="group grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-primary/5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10"><FileText className="h-4 w-4 text-primary" /></span>
                <div className="min-w-0">
                  <div className="truncate text-sm">{d.name}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">{d.ext} · {fmt(d.size)}</div>
                </div>
                <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">Awaiting AI connection</span>
                <button type="button" aria-label={`Remove ${d.name}`} onClick={() => setDocs((x) => x.filter((y) => y.id !== d.id))} className="text-muted-foreground transition-colors hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>
    </section>
  );

  const askPanel = (
    <section className="glass flex min-h-0 flex-col rounded-2xl">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <MessagesSquare className="h-4 w-4 text-primary" />
        <span className="text-xs font-medium">Ask your documents</span>
      </div>
      <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {msgs.length === 0 ? (
          <div className="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <div className="relative h-14 w-14 rounded-full bg-primary/10 shadow-[0_0_40px_-6px_var(--glow)]"><LogoMark className="absolute inset-3 h-8 w-8" /></div>
            <p className="text-sm">Ask a question about your uploaded documents.</p>
            <p className="text-xs text-muted-foreground">e.g. "Summarise the key obligations in the vendor contract."</p>
          </div>
        ) : (
          msgs.map((m, i) => (
            <div key={i} className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${m.role === "user" ? "self-end bg-primary/15 text-foreground" : "self-start border border-border bg-card text-muted-foreground"}`}>
              {m.role === "system" && <Info className="mb-1 h-3.5 w-3.5 text-primary" />}
              {m.text}
            </div>
          ))
        )}
      </div>
      <form onSubmit={ask} className="flex items-center gap-2 border-t border-border p-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask a question…" aria-label="Question" className="min-w-0 flex-1 rounded-full border border-input bg-background/40 px-4 py-2.5 text-sm outline-hidden focus:border-primary/60" />
        <button type="submit" aria-label="Send question" className="glow-border flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 hover:bg-primary/20"><Send className="h-4 w-4 text-primary" /></button>
      </form>
    </section>
  );

  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      <Ambient />
      <header className="grid h-16 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 border-b border-border px-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2.5" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="hidden font-display text-sm sm:inline">DocuMind <span className="text-primary">AI</span> <span className="ml-2 text-muted-foreground">Workspace</span></span>
        </Link>
        <label className="relative mx-auto w-full max-w-lg">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents" aria-label="Search documents" className="w-full rounded-full border border-input bg-background/40 py-2 pl-10 pr-4 text-sm outline-hidden focus:border-primary/60" />
        </label>
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> <span className="max-sm:hidden">Back to site</span></Link>
      </header>

      <div className="flex shrink-0 items-center gap-2 px-4 pt-3 sm:px-6">
        <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
        <span className="text-xs text-muted-foreground">AI processing not connected — documents are listed here and will be processed once the engine is connected.</span>
      </div>

      <div className="flex shrink-0 gap-2 px-4 pt-3 lg:hidden" role="tablist">
        {(["docs", "ask"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`flex-1 rounded-full border px-4 py-2 text-xs ${tab === t ? "glow-border bg-primary/10" : "border-border text-muted-foreground"}`}>
            {t === "docs" ? "Documents" : "Ask"}
          </button>
        ))}
      </div>

      <main className="grid min-h-0 flex-1 gap-4 p-4 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:pb-6">
        <div className={`min-h-0 ${tab === "docs" ? "grid" : "hidden"} lg:grid`}>{docsPanel}</div>
        <div className={`min-h-0 ${tab === "ask" ? "grid" : "hidden"} lg:grid`}>{askPanel}</div>
      </main>
    </div>
  );
}
