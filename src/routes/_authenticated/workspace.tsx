import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ArrowLeft,
  LogOut,
  BrainCircuit,
  CloudUpload,
  FileText,
  Files,
  Info,
  MessagesSquare,
  Search,
  Send,
  Trash2,
} from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { LogoMark } from "@/components/site/Logo";
import { ParticleBackground } from "@/components/site/ParticleBackground";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/_authenticated/workspace")({
  head: () => pageHead("Workspace", "Upload documents, explore your files and ask questions in the DocuMind AI Document Intelligence Workspace."),
  component: Workspace,
});

const ACCEPT = [".pdf", ".docx", ".txt"];
type Doc = { id: string; name: string; size: number; ext: string };
type Msg = { role: "user" | "system"; text: string };
type ActivityItem = { id: number; text: string; time: string };
type WorkspaceTab = "overview" | "docs" | "ask";

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function Workspace() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [drag, setDrag] = useState(false);
  const [query, setQuery] = useState("");
  const [rejected, setRejected] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<WorkspaceTab>("docs");
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const input = useRef<HTMLInputElement>(null);

  function record(text: string) {
    setActivity((items) => [
      { id: Date.now(), text, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) },
      ...items,
    ].slice(0, 6));
  }

  function add(files: FileList | null) {
    if (!files) return;
    const accepted: Doc[] = [];
    const bad: string[] = [];
    Array.from(files).forEach((file) => {
      const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      if (ACCEPT.includes(ext)) {
        accepted.push({
          id: `${file.name}-${file.size}-${file.lastModified}`,
          name: file.name,
          size: file.size,
          ext: ext.slice(1).toUpperCase(),
        });
      } else {
        bad.push(file.name);
      }
    });
    const unique = accepted.filter((candidate) => !docs.some((doc) => doc.id === candidate.id));
    setRejected(bad.length ? `Not supported: ${bad.join(", ")}` : null);
    setDocs((current) => [...unique, ...current]);
    if (unique.length) record(`Added ${unique.length} document${unique.length === 1 ? "" : "s"}`);
  }

  function remove(doc: Doc) {
    setDocs((current) => current.filter((item) => item.id !== doc.id));
    record(`Removed ${doc.name}`);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDrag(false);
    add(event.dataTransfer.files);
  }

  function ask(event: FormEvent) {
    event.preventDefault();
    const text = q.trim();
    if (!text) return;
    setMsgs((current) => [
      ...current,
      { role: "user", text },
      {
        role: "system",
        text: "The AI engine isn't connected yet, so this question can't be answered. Once document processing is connected, answers with source citations will appear here.",
      },
    ]);
    record("Asked a question");
    setQ("");
  }

  const shown = docs.filter((doc) => doc.name.toLowerCase().includes(query.toLowerCase()));

  const overviewPanel = (
    <section className="glass flex min-h-0 flex-col rounded-2xl bg-background/35">
      <div className="border-b border-border p-[clamp(0.85rem,2.4vh,1.25rem)]">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-primary/25 bg-primary/10">
            <BrainCircuit className="h-4 w-4 text-primary" />
          </span>
          <div>
            <h1 className="font-display text-sm font-medium">Document Intelligence</h1>
            <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.18em] text-chart-5">Local workspace</p>
          </div>
        </div>
        <p className="mt-[clamp(0.65rem,2vh,1rem)] text-xs leading-relaxed text-muted-foreground">
          Organise your documents here. AI processing is not connected, so files stay on this screen and no answers are fabricated.
        </p>
      </div>

      <div className="grid shrink-0 grid-cols-2 gap-2 p-3">
        <div className="rounded-xl border border-border bg-background/25 p-3">
          <Files className="mb-2 h-3.5 w-3.5 text-primary" />
          <div className="font-display text-xl font-light">{docs.length}</div>
          <div className="text-[10px] text-muted-foreground">Documents</div>
        </div>
        <div className="rounded-xl border border-border bg-background/25 p-3">
          <MessagesSquare className="mb-2 h-3.5 w-3.5 text-chart-5" />
          <div className="font-display text-xl font-light">{msgs.filter((msg) => msg.role === "user").length}</div>
          <div className="text-[10px] text-muted-foreground">Questions</div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col border-t border-border p-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium">
          <Activity className="h-3.5 w-3.5 text-primary" /> Recent Activity
        </div>
        {activity.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-[11px] leading-relaxed text-muted-foreground">
            Your uploads, removals and questions will appear here.
          </p>
        ) : (
          <ul className="thin-scroll min-h-0 space-y-1 overflow-y-auto">
            {activity.map((item) => (
              <li key={item.id} className="rounded-lg px-2 py-2 text-[11px] hover:bg-primary/5">
                <div className="truncate">{item.text}</div>
                <time className="font-mono text-[9px] text-muted-foreground">{item.time}</time>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );

  const docsPanel = (
    <section className="flex min-h-0 flex-col gap-3">
      <div className="glass shrink-0 rounded-2xl bg-background/35 p-3">
        <div className="mb-2 flex items-center gap-2 px-1 text-xs font-medium">
          <CloudUpload className="h-4 w-4 text-primary" /> Upload Documents
        </div>
        <div
          onDragOver={(event) => { event.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
          onClick={() => input.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && input.current?.click()}
          aria-label="Upload documents"
          className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-[clamp(0.65rem,2.4vh,1.4rem)] text-center transition-all ${drag ? "border-primary bg-primary/10 shadow-[0_0_40px_-8px_var(--glow)]" : "border-primary/30 bg-background/20 hover:border-primary/60"}`}
        >
          <CloudUpload className="h-[clamp(1.25rem,3.5vh,2rem)] w-[clamp(1.25rem,3.5vh,2rem)] text-primary" strokeWidth={1.3} />
          <div className="font-display text-xs">Drop files here or <span className="text-primary">browse</span></div>
          <div className="flex gap-1.5">
            {["PDF", "DOCX", "TXT"].map((format) => (
              <span key={format} className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">{format}</span>
            ))}
          </div>
          <input ref={input} type="file" multiple accept={ACCEPT.join(",")} className="hidden" onChange={(event) => { add(event.target.files); event.target.value = ""; }} />
        </div>
        {rejected && <p className="mt-2 text-xs text-destructive">{rejected}</p>}
      </div>

      <div className="glass flex min-h-0 flex-1 flex-col rounded-2xl bg-background/35">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
          <span className="flex items-center gap-2 text-xs font-medium"><Files className="h-3.5 w-3.5 text-chart-5" /> Explore Documents</span>
          <span className="font-mono text-[10px] text-muted-foreground">{docs.length} total</span>
        </div>
        <label className="relative m-3 block shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your documents" aria-label="Search documents" className="w-full rounded-full border border-input bg-background/30 py-2 pl-9 pr-3 text-xs outline-hidden backdrop-blur-md focus:border-primary/60" />
        </label>
        <ul className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {shown.length === 0 && (
            <li className="flex h-full min-h-16 items-center justify-center px-4 text-center text-xs leading-relaxed text-muted-foreground">
              {docs.length ? "No documents match your search." : "No documents yet. Upload a file to start exploring."}
            </li>
          )}
          <AnimatePresence initial={false}>
            {shown.map((doc) => (
              <motion.li key={doc.id} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-primary/5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10"><FileText className="h-4 w-4 text-primary" /></span>
                <div className="min-w-0">
                  <div className="truncate text-sm">{doc.name}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">{doc.ext} · {formatSize(doc.size)} · Awaiting AI connection</div>
                </div>
                <button type="button" aria-label={`Remove ${doc.name}`} onClick={() => remove(doc)} className="text-muted-foreground transition-colors hover:text-destructive">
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
    <section className="glass flex min-h-0 flex-col rounded-2xl bg-background/35">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
        <span className="flex items-center gap-2 text-xs font-medium"><MessagesSquare className="h-4 w-4 text-primary" /> Ask AI</span>
        <span className="rounded-full border border-chart-5/25 bg-chart-5/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-chart-5">Not connected</span>
      </div>
      <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {msgs.length === 0 ? (
          <div className="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <div className="relative h-14 w-14 rounded-full border border-primary/20 bg-primary/10 shadow-[0_0_40px_-6px_var(--glow)]"><LogoMark className="absolute inset-3 h-8 w-8" /></div>
            <p className="text-sm">Ask a question about your uploaded documents.</p>
            <p className="text-xs leading-relaxed text-muted-foreground">e.g. “Summarise the key obligations in the vendor contract.”</p>
          </div>
        ) : (
          msgs.map((msg, index) => (
            <div key={index} className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-sm ${msg.role === "user" ? "self-end border border-primary/20 bg-primary/15 text-foreground" : "self-start border border-border bg-background/45 text-muted-foreground"}`}>
              {msg.role === "system" && <Info className="mb-1 h-3.5 w-3.5 text-primary" />}
              {msg.text}
            </div>
          ))
        )}
      </div>
      <form onSubmit={ask} className="flex shrink-0 items-center gap-2 border-t border-border p-3">
        <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Ask a question…" aria-label="Question" className="min-w-0 flex-1 rounded-full border border-input bg-background/35 px-4 py-2.5 text-sm outline-hidden focus:border-primary/60" />
        <button type="submit" aria-label="Send question" className="glow-border flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 transition-colors hover:bg-primary/25"><Send className="h-4 w-4 text-primary" /></button>
      </form>
    </section>
  );

  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      <ParticleBackground />
      <header className="relative z-10 grid h-16 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 border-b border-border bg-background/25 px-4 backdrop-blur-md sm:px-6">
        <Link to="/" className="flex items-center gap-2.5" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="hidden font-display text-sm sm:inline">DocuMind <span className="text-primary">AI</span> <span className="ml-2 text-muted-foreground">Workspace</span></span>
        </Link>
        <div className="hidden items-center justify-center gap-2 text-[11px] text-muted-foreground md:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-chart-5" /> Files remain on this screen · AI processing not connected
        </div>
        <div className="flex items-center gap-4"><Link to="/welcome" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> <span className="max-sm:hidden">Back to</span> Welcome</Link><SignOutButton /></div>
      </header>

      <div className="relative z-10 flex shrink-0 gap-2 px-3 pt-3 sm:px-4 lg:hidden" role="tablist" aria-label="Workspace panels">
        {(["overview", "docs", "ask"] as const).map((item) => (
          <button key={item} role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={`flex-1 rounded-full border px-2 py-2 text-[11px] backdrop-blur-md transition-colors ${tab === item ? "glow-border bg-primary/15" : "border-border bg-background/25 text-muted-foreground"}`}>
            {item === "overview" ? "Intelligence" : item === "docs" ? "Documents" : "Ask AI"}
          </button>
        ))}
      </div>

      <main className="relative z-10 grid min-h-0 flex-1 gap-3 p-3 sm:p-4 lg:grid-cols-[0.72fr_1.25fr_1fr]">
        <div className={`min-h-0 ${tab === "overview" ? "grid" : "hidden"} lg:grid`}>{overviewPanel}</div>
        <div className={`min-h-0 ${tab === "docs" ? "grid" : "hidden"} lg:grid`}>{docsPanel}</div>
        <div className={`min-h-0 ${tab === "ask" ? "grid" : "hidden"} lg:grid`}>{askPanel}</div>
      </main>
    </div>
  );
}

function SignOutButton() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }
  return (
    <button type="button" onClick={signOut} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
      <LogOut className="h-3.5 w-3.5" /> <span className="max-sm:hidden">Sign out</span>
    </button>
  );
}
