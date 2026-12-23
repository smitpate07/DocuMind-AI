// The Document Intelligence Workspace UI. The signed-in /workspace route renders it against the real API; the
// public /demo route renders it inside an ApiClientProvider with the in-browser demo client (sample documents,
// precomputed answers, no AI key). Demo-only pieces read `api.demo`, which only the demo client has.
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CloudUpload,
  FilePlus2,
  Files,
  History,
  Info,
  Loader2,
  MessageSquarePlus,
  MessagesSquare,
  Search,
  Send,
  Sparkles,
  UserPlus,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { DemoHint, useDemoGuide } from "@/components/demo/DemoGuide";
import { LogoMark } from "@/components/site/Logo";
import { ParticleBackground } from "@/components/site/ParticleBackground";
import { AiKeyDialog } from "@/components/workspace/AiKeyDialog";
import { ChatHistory } from "@/components/workspace/ChatHistory";
import { DocumentList } from "@/components/workspace/DocumentList";
import { InsightsPanel } from "@/components/workspace/InsightsPanel";
import { ProfileMenu } from "@/components/site/ProfileMenu";
import { useSignedInUser } from "@/hooks/use-signed-in-user";
import { useWorkspaceTheme } from "@/lib/theme";
import { onAiKeyRequested, useAiKeys } from "@/lib/ai-keys";
import { useApi } from "@/lib/api-client";
import { AI_DISCLAIMER, type ChatStep, type Citation, type Conversation } from "@/lib/documind-api";

const ACCEPT = [".pdf", ".docx", ".txt"];
type Msg = { role: "user" | "assistant" | "system"; text: string; citations?: Citation[]; grounded?: boolean; pending?: boolean; step?: ChatStep; scope?: string };
const STEP_LABEL: Record<ChatStep, string> = {
  rewriting: "Understanding your follow-up…",
  searching: "Searching your documents…",
  grading: "Checking which sources answer this…",
  refining: "Nothing useful yet: searching again with different wording…",
};
type WorkspaceTab = "docs" | "ask" | "insights";

export function WorkspaceView() {
  const queryClient = useQueryClient();
  const api = useApi();
  const demo = api.demo;
  const theme = useWorkspaceTheme();
  const user = useSignedInUser();
  // Bring-your-own key: required before AI features work. It lives only in this browser. The demo needs none.
  const aiKeys = useAiKeys(); // undefined while loading, null when this browser has no key
  const [keyDialog, setKeyDialog] = useState<{ open: boolean; reason?: string | undefined }>({ open: false });
  useEffect(() => {
    if (aiKeys === null && !demo) setKeyDialog((d) => (d.open ? d : { open: true }));
  }, [aiKeys, demo]);
  useEffect(() => (demo ? undefined : onAiKeyRequested((reason) => setKeyDialog({ open: true, reason }))), [demo]);
  const [drag, setDrag] = useState(false);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  // Citation whose passage is open on phones, as "<message index>:<citation id>".
  const [openCite, setOpenCite] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [asking, setAsking] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  // What Ask AI searches: "all" workspace documents or one collection. Changing it starts a new chat.
  const [scope, setScope] = useState<string>("all");
  const [askView, setAskView] = useState<"chat" | "history">("chat");
  const [openingChat, setOpeningChat] = useState(false);
  const [tab, setTab] = useState<WorkspaceTab>("docs");
  const input = useRef<HTMLInputElement>(null);
  // Demo tour: show the panel each step talks about (on small screens only one panel is visible).
  const guide = useDemoGuide();
  const tourTab = guide?.step?.tab;
  useEffect(() => {
    if (tourTab) setTab(tourTab);
  }, [tourTab, guide?.step]);
  // Arriving at the "Add a document" step, also with Back: offer the sample again so the step can be done.
  const onUploadStep = guide?.step?.target === "upload";
  useEffect(() => {
    if (!onUploadStep || !demo) return;
    demo.resetSamples();
    queryClient.invalidateQueries({ queryKey: ["documents"] });
    queryClient.invalidateQueries({ queryKey: ["collections"] });
  }, [onUploadStep, demo, queryClient]);

  const documents = useQuery({
    queryKey: ["documents"],
    queryFn: () => api.listDocuments(),
    // Poll only while something is still being processed.
    refetchInterval: (query) => (query.state.data?.some((doc) => doc.status === "queued" || doc.status === "processing") ? 2500 : false),
  });
  const docs = documents.data ?? [];
  const connected = documents.isSuccess;

  // Files uploaded together form one collection (each file is still indexed on its own). The API takes 10 files
  // per request, so later batches of a big upload are added to the collection the first batch created.
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const name = `Upload · ${new Date().toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`;
      const results = [];
      let collectionId: string | null = null;
      for (let i = 0; i < files.length; i += 10) {
        const result = await api.uploadDocuments(files.slice(i, i + 10), "library", name);
        collectionId ??= result.collection?.id ?? null;
        const ids = [...result.documents, ...result.duplicates].map((doc) => doc.id);
        if (i > 0 && ids.length) {
          if (collectionId) await api.addToCollection(collectionId, ids);
          else if (ids.length >= 2) collectionId = (await api.createCollection(name, ids)).id;
        }
        results.push(result);
      }
      return {
        rejected: results.flatMap((r) => r.rejected),
        duplicates: results.flatMap((r) => r.duplicates),
      };
    },
    onSuccess: (result) => {
      const parts: string[] = [];
      if (result.rejected.length) parts.push(`Not accepted: ${result.rejected.map((r) => `${r.filename} (${r.reason})`).join(", ")}`);
      if (result.duplicates.length) parts.push(`Already uploaded: ${result.duplicates.map((d) => d.filename).join(", ")}`);
      setNotice(parts.length ? parts.join(" · ") : null);
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      queryClient.invalidateQueries({ queryKey: ["collections"] });
    },
    onError: (error: Error) => setNotice(error.message),
  });

  function add(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    const bad = list.filter((file) => !ACCEPT.includes(file.name.slice(file.name.lastIndexOf(".")).toLowerCase()));
    const good = list.filter((file) => !bad.includes(file));
    setNotice(bad.length ? `Not supported: ${bad.map((file) => file.name).join(", ")}` : null);
    if (good.length) upload.mutate(good);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDrag(false);
    add(event.dataTransfer.files);
  }

  const collectionsQuery = useQuery({ queryKey: ["collections"], queryFn: api.listCollections });
  const collections = collectionsQuery.data ?? [];
  const scopedCollection = scope === "all" ? null : collections.find((c) => c.id === scope) ?? null;
  const scopeLabel = scopedCollection ? scopedCollection.name : "All documents";

  // A collection that was deleted or emptied away: fall back to all documents in a fresh chat.
  const scopeGone = scope !== "all" && collectionsQuery.isSuccess && !scopedCollection;
  useEffect(() => {
    if (!scopeGone) return;
    setScope("all");
    setMsgs([]);
    setConversationId(null);
  }, [scopeGone]);

  function changeScope(next: string) {
    if (next === scope) return;
    setScope(next);
    newChat();
  }

  function ask(event: FormEvent) {
    event.preventDefault();
    void askQuestion(q.trim());
  }

  async function askQuestion(text: string) {
    if (!text || asking) return;
    setQ("");
    setAsking(true);
    setMsgs((current) => [...current, { role: "user", text }, { role: "assistant", text: "", pending: true }]);
    const patchLast = (patch: (msg: Msg) => Msg) =>
      setMsgs((current) => {
        const last = current[current.length - 1];
        return last ? [...current.slice(0, -1), patch(last)] : current;
      });
    try {
      await api.streamChat(
        { question: text, conversation_id: conversationId, collection_id: scopedCollection?.id ?? null },
        {
          onStep: (step) => patchLast((msg) => ({ ...msg, step })),
          onMeta: (meta) => setConversationId(meta.conversation_id),
          onToken: (token) => patchLast((msg) => ({ ...msg, text: msg.text + token })),
          onDone: (done) => patchLast(() => ({ role: "assistant", text: done.answer, citations: done.citations, grounded: done.grounded, scope: scopeLabel })),
        },
      );
    } catch (error) {
      patchLast(() => ({ role: "system", text: (error as Error).message }));
    } finally {
      setAsking(false);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    }
  }

  // Reopen a saved chat with its messages and its own 'Search in' scope (no new chat is started).
  async function openConversation(target: Conversation) {
    setOpeningChat(true);
    try {
      const detail = await api.getConversation(target.id);
      const label = detail.collection_name ?? "All documents";
      const restored: Msg[] = detail.messages.map((m) =>
        m.role === "user"
          ? { role: "user", text: m.content }
          : { role: "assistant", text: m.content, citations: m.citations, grounded: m.citations.length > 0, scope: label },
      );
      if (detail.collection_deleted) {
        restored.push({ role: "system", text: `The collection “${detail.collection_name}” was deleted. New questions in this chat search all documents.` });
      }
      setScope(detail.collection_id ?? "all");
      setConversationId(detail.id);
      setMsgs(restored);
      setAskView("chat");
    } catch (error) {
      setMsgs([{ role: "system", text: (error as Error).message }]);
      setAskView("chat");
    } finally {
      setOpeningChat(false);
    }
  }

  function newChat() {
    setMsgs([]);
    setConversationId(null);
  }

  const readyCount = docs.filter((doc) => doc.status === "ready").length;
  const scopeReady = scopedCollection
    ? docs.filter((doc) => doc.status === "ready" && scopedCollection.document_ids.includes(doc.id)).length
    : readyCount;

  // Demo only: prepared questions for the current scope, and sample documents still waiting to be "uploaded".
  // Both depend on which documents are ready, so they re-read on every render that follows a documents refetch.
  const suggestions = demo ? demo.suggestions(scopedCollection?.id ?? null) : [];
  const pendingSamples = demo ? demo.pendingSamples() : [];
  const addSample = useMutation({
    mutationFn: (id: string) => demo!.addSample(id),
    onSuccess: () => {
      setNotice(null);
      guide?.completeStep("upload");
      queryClient.invalidateQueries({ queryKey: ["documents"] });
    },
  });

  const docsPanel = (
    <section className="flex min-h-0 flex-col gap-3">
      <div data-tour="upload" className="glass shrink-0 rounded-2xl bg-background/35 p-3">
        <div className="mb-2 flex items-center gap-2 px-1 text-xs font-medium">
          <CloudUpload className="h-4 w-4 text-primary" /> Upload Documents
          {upload.isPending && <Loader2 className="ml-auto h-3.5 w-3.5 animate-spin text-primary" />}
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
        {demo && pendingSamples.length > 0 && (
          <DemoHint id="upload" n={1} className="mt-2">Click a sample below to add it. It's processed like a real upload, then appears in Explore Documents.</DemoHint>
        )}
        {demo && pendingSamples.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-muted-foreground">Try the upload flow:</span>
            {pendingSamples.map((sample) => (
              <button
                key={sample.id}
                type="button"
                disabled={addSample.isPending}
                onClick={() => addSample.mutate(sample.id)}
                title={`Add sample document: ${sample.filename}`}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 phone:px-3 phone:py-2.5 text-[10px] transition-colors hover:bg-primary/20 disabled:opacity-50"
              >
                {addSample.isPending && addSample.variables === sample.id ? <Loader2 className="h-3 w-3 animate-spin text-primary" /> : <FilePlus2 className="h-3 w-3 text-primary" />}
                <span className="truncate">Add sample document: {sample.filename}</span>
              </button>
            ))}
          </div>
        )}
        {notice && <p className="mt-2 text-xs text-destructive">{notice}</p>}
      </div>

      <div data-tour="documents" className="glass flex min-h-0 flex-1 flex-col rounded-2xl bg-background/35 phone:flex-none">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
          <span className="flex items-center gap-2 text-xs font-medium"><Files className="h-3.5 w-3.5 text-chart-5" /> Explore Documents</span>
          <span className="font-mono text-[10px] text-muted-foreground">{docs.length} total</span>
        </div>
        <label className="relative m-3 block shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your documents" aria-label="Search documents" className="w-full rounded-full border border-input bg-background/30 py-2 pl-9 pr-3 text-xs outline-hidden backdrop-blur-md focus:border-primary/60" />
        </label>
        <DemoHint id="documents" n={2} className="mx-3 -mt-1 mb-2">Click ⋯ on a file to open the original, add it to a collection or delete it.</DemoHint>
        <DocumentList
          docs={docs}
          query={query}
          loadingText={documents.isError ? (documents.error as Error).message : documents.isLoading ? "Loading your documents…" : null}
          onNotice={setNotice}
        />
      </div>
    </section>
  );

  const askPanel = (
    <section className="glass flex min-h-0 flex-col rounded-2xl bg-background/35">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
        <span className="flex shrink-0 items-center gap-2 text-xs font-medium"><MessagesSquare className="h-4 w-4 text-primary" /> Ask AI</span>
        <label className="mx-2 flex min-w-0 flex-1 items-center justify-end gap-1.5 text-[10px] text-muted-foreground">
          <span className="shrink-0 max-sm:hidden">Search in</span>
          <select
            value={scopedCollection ? scope : "all"}
            onChange={(event) => changeScope(event.target.value)}
            disabled={asking}
            aria-label="Search in"
            title="Changing this starts a new chat"
            className="min-w-0 max-w-[13rem] truncate rounded-full border border-input bg-background/40 px-2.5 py-1 phone:py-1.5 text-[11px] text-foreground outline-hidden focus:border-primary/60"
          >
            <option value="all">All documents</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.document_ids.length})</option>
            ))}
          </select>
        </label>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setAskView((v) => (v === "history" ? "chat" : "history"))}
            disabled={asking}
            aria-pressed={askView === "history"}
            className={`inline-flex items-center gap-1 phone:py-2.5 text-[10px] transition-colors disabled:opacity-40 ${askView === "history" ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
          >
            {openingChat ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <History className="h-3.5 w-3.5" />} {askView === "history" ? "Back to chat" : "History"}
          </button>
          <button type="button" onClick={() => { newChat(); setAskView("chat"); }} disabled={asking || (msgs.length === 0 && askView === "chat")} className="inline-flex items-center gap-1 phone:py-2.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40">
            <MessageSquarePlus className="h-3.5 w-3.5" /> New chat
          </button>
        </div>
      </div>
      {askView === "history" ? (
        <ChatHistory
          activeId={conversationId}
          onOpen={openConversation}
          onDeleted={(id) => { if (id === conversationId) newChat(); }}
        />
      ) : (
      <>
      <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {msgs.length === 0 ? (
          <div className="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <div className="relative h-14 w-14 rounded-full border border-primary/20 bg-primary/10 shadow-[0_0_40px_-6px_var(--glow)]"><LogoMark className="absolute inset-3 h-8 w-8" /></div>
            <p className="text-sm">{scopedCollection ? `Ask a question about “${scopedCollection.name}”.` : "Ask a question about your uploaded documents."}</p>
            {demo ? (
              suggestions.length > 0 ? (
                <div className="flex w-full flex-col gap-1.5">
                  <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Try a sample question</p>
                  {suggestions.map((question) => (
                    <button
                      key={question}
                      type="button"
                      disabled={asking}
                      onClick={() => void askQuestion(question)}
                      className="rounded-xl border border-primary/25 bg-primary/5 px-3 py-1.5 phone:py-2.5 text-left text-xs leading-snug transition-colors hover:border-primary/50 hover:bg-primary/10 disabled:opacity-50"
                    >
                      {question}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-muted-foreground">Add a sample document to start asking.</p>
              )
            ) : (
              <p className="text-xs leading-relaxed text-muted-foreground">e.g. “Summarise the key obligations in the vendor contract.”</p>
            )}
          </div>
        ) : (
          msgs.map((msg, index) => (
            <div key={index} className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-sm ${msg.role === "user" ? "self-end border border-primary/20 bg-primary/15 text-foreground" : msg.role === "system" ? "self-start border border-destructive/30 bg-destructive/10 text-destructive" : "self-start border border-border bg-background/45"}`}>
              {msg.role === "system" && <Info className="mb-1 h-3.5 w-3.5" />}
              {msg.pending && !msg.text ? (
                <span className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  {msg.step ? STEP_LABEL[msg.step] : null}
                </span>
              ) : <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>}
              {msg.citations && msg.citations.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border pt-2">
                  {msg.citations.map((cite) => (
                    <button
                      key={cite.id}
                      type="button"
                      title={cite.snippet}
                      onClick={() => setOpenCite((current) => (current === `${index}:${cite.id}` ? null : `${index}:${cite.id}`))}
                      className="max-w-full cursor-default truncate rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-left font-mono text-[9px] text-primary phone:px-2 phone:py-2"
                    >
                      {cite.id} · {cite.filename} · p.{cite.page}
                    </button>
                  ))}
                  {/* Touch screens have no hover: tapping a citation shows its passage here. */}
                  {msg.citations.filter((cite) => openCite === `${index}:${cite.id}`).map((cite) => (
                    <p key={`passage-${cite.id}`} className="hidden w-full rounded-md border border-border bg-background/40 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground phone:block">
                      {cite.snippet}
                    </p>
                  ))}
                </div>
              )}
              {msg.role === "assistant" && !msg.pending && (
                <p className="mt-1.5 truncate font-mono text-[9px] text-muted-foreground">
                  {msg.grounded === false ? "No sources cited · " : ""}Searched: {msg.scope ?? "All documents"}
                </p>
              )}
            </div>
          ))
        )}
      </div>
      <DemoHint id="ask" n={3} className="mx-3 mb-2">Click a sample question or type your own. Answers cite the file and page: <span className="phone:hidden">hover</span><span className="hidden phone:inline">tap</span> a citation to read the passage.</DemoHint>
      <form onSubmit={ask} className="flex shrink-0 items-center gap-2 border-t border-border p-3">
        <input value={q} onChange={(event) => setQ(event.target.value)} maxLength={4000} placeholder={scopeReady ? (scopedCollection ? `Ask about “${scopedCollection.name}”…` : "Ask a question…") : scopedCollection ? "No processed documents in this collection yet" : "Upload a document to start asking"} aria-label="Question" className="min-w-0 flex-1 rounded-full border border-input bg-background/35 px-4 py-2.5 text-sm outline-hidden focus:border-primary/60" />
        <button type="submit" disabled={asking || !q.trim()} aria-label="Send question" className="glow-border flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 transition-colors hover:bg-primary/25 disabled:opacity-50">
          {asking ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <Send className="h-4 w-4 text-primary" />}
        </button>
      </form>
      <p className="shrink-0 px-4 pb-2.5 text-center text-[10px] text-muted-foreground">{AI_DISCLAIMER}</p>
      </>
      )}
    </section>
  );

  const rightSwitch = (
    <div className="hidden shrink-0 gap-1 lg:flex" role="tablist" aria-label="Assistant panels">
      {(["ask", "insights"] as const).map((item) => {
        const active = item === "insights" ? tab === "insights" : tab !== "insights";
        return (
          <button key={item} role="tab" aria-selected={active} onClick={() => setTab(item)} className={`flex flex-1 items-center justify-center gap-1.5 rounded-full border px-2 py-1.5 text-[11px] backdrop-blur-md transition-colors ${active ? "glow-border bg-primary/15" : "border-border bg-background/25 text-muted-foreground"}`}>
            {item === "ask" ? <MessagesSquare className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
            {item === "ask" ? "Ask AI" : "Insights & Reports"}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      {!demo && (
        <AiKeyDialog
          open={keyDialog.open}
          required={aiKeys === null}
          reason={keyDialog.reason}
          onOpenChange={(open) => setKeyDialog({ open })}
        />
      )}
      <ParticleBackground motion="calm" />
      <header className="relative z-10 grid h-16 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 border-b border-border bg-background/25 px-4 backdrop-blur-md sm:px-6">
        <Link to="/" className="phone:py-2 flex items-center gap-2.5" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="hidden font-display text-sm sm:inline">DocuMind <span className="text-primary">AI</span> <span className="ml-2 text-muted-foreground">{demo ? "Demo" : "Workspace"}</span></span>
        </Link>
        {demo ? (
          <div className="hidden min-w-0 items-center justify-center gap-2 text-[11px] text-muted-foreground md:flex">
            <span className="shrink-0 rounded-full border border-chart-5/40 bg-chart-5/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-chart-5">Demo</span>
            <span className="truncate">Sample documents · precomputed AI answers · no API key needed</span>
          </div>
        ) : (
          <div className="hidden items-center justify-center gap-2 text-[11px] text-muted-foreground md:flex">
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-primary" : documents.isError ? "bg-destructive" : "bg-chart-5"}`} />
            {connected ? "AI engine connected · answers cite their sources" : documents.isError ? "AI engine unreachable" : "Connecting to the AI engine…"}
          </div>
        )}
        <div className="flex items-center gap-3 sm:gap-4 phone:col-start-3">
          <Link to="/welcome" className="phone:py-2.5 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> <span className="max-sm:hidden">Back to</span> Welcome</Link>
          {demo ? (
            <Link
              data-tour="signup"
              to={user ? "/workspace" : "/auth"}
              className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 phone:py-2.5 text-xs font-medium transition-colors hover:bg-primary/20"
            >
              <UserPlus className="h-3.5 w-3.5 text-primary" />
              {user ? "Your workspace" : <><span className="max-sm:hidden">Sign up to use your own files</span><span className="sm:hidden">Sign up</span></>}
            </Link>
          ) : (
            user && <ProfileMenu user={user} theme={theme} onManageAiKey={() => setKeyDialog({ open: true })} />
          )}
        </div>
      </header>

      <div className="relative z-10 flex shrink-0 gap-2 px-3 pt-3 sm:px-4 lg:hidden" role="tablist" aria-label="Workspace panels">
        {(["docs", "ask", "insights"] as const).map((item) => (
          <button key={item} role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={`flex-1 rounded-full border px-2 py-2 phone:py-2.5 text-[11px] backdrop-blur-md transition-colors ${tab === item ? "glow-border bg-primary/15" : "border-border bg-background/25 text-muted-foreground"}`}>
            {item === "docs" ? "Documents" : item === "ask" ? "Ask AI" : "Insights"}
          </button>
        ))}
      </div>

      <main className="relative z-10 grid min-h-0 flex-1 gap-3 p-3 phone:grid-cols-1 sm:p-4 lg:grid-cols-[1fr_1.15fr]">
        <div className={`min-h-0 ${tab === "docs" ? "grid phone:block phone:overflow-y-auto" : "hidden"} lg:grid`}>{docsPanel}</div>
        <div className={`min-h-0 flex-col gap-2 ${tab === "ask" || tab === "insights" ? "flex" : "hidden"} lg:flex`}>
          {rightSwitch}
          <div data-tour="ask" className={`min-h-0 flex-1 ${tab === "insights" ? "hidden" : "grid phone:grid-cols-1"}`}>{askPanel}</div>
          <div data-tour="insights" className={`min-h-0 flex-1 ${tab === "insights" ? "grid phone:grid-cols-1" : "hidden"}`}><InsightsPanel docs={docs} /></div>
        </div>
      </main>
    </div>
  );
}
