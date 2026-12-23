import { createFileRoute } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ExternalLink, KeyRound, Radio, Server } from "lucide-react";
import { useState } from "react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";
import { API_URL } from "@/lib/documind-api";

export const Route = createFileRoute("/docs")({
  head: () => pageHead("API Docs", "The DocuMind AI REST API: documents, collections, cited chat, analysis, comparison, reviews, reports and usage."),
  component: ApiDocs,
});

type Method = "GET" | "POST" | "PUT" | "DELETE";
type Endpoint = { method: Method; path: string; text: string; params?: string };

// Mirrors backend/app/api (all under /api unless marked). Keep in sync when endpoints change.
const GROUPS: { name: string; blurb: string; endpoints: Endpoint[] }[] = [
  {
    name: "Documents",
    blurb: "Upload, list and manage files. Processing runs in the background; poll a document or its job for status.",
    endpoints: [
      { method: "POST", path: "/documents", params: "purpose=library|analysis, collection_name", text: "Upload up to 10 files (multipart field `files`, PDF/DOCX/TXT, 25 MB each). Returns 202 with the new documents, their job ids, duplicates, rejected files, and the collection created when 2+ files are uploaded together. `analysis` = only for Analyze/Compare: not indexed, not listed, deleted after 7 days." },
      { method: "GET", path: "/documents", params: "purpose=library|analysis|all", text: "List your documents (workspace documents by default)." },
      { method: "GET", path: "/documents/{id}", text: "One document with its status (queued, processing, ready, failed), page and chunk counts." },
      { method: "POST", path: "/documents/{id}/reprocess", text: "Process a document again, e.g. after a failure." },
      { method: "DELETE", path: "/documents/{id}", text: "Delete a document, its chunks and vectors, and its stored file. It is also removed from any collection." },
      { method: "GET", path: "/documents/{id}/pages/{page}", text: "Text of one page, used to show a citation in context." },
      { method: "POST", path: "/documents/reindex", text: "Re-index every workspace document that was indexed with a different AI provider than the key sent with this request (after switching provider)." },
    ],
  },
  {
    name: "Collections",
    blurb: "Named groups of workspace documents. A document can belong to several; empty collections are removed automatically.",
    endpoints: [
      { method: "GET", path: "/collections", text: "List your collections with their document ids." },
      { method: "POST", path: "/collections", text: "Create a collection: `{ name, document_ids }`." },
      { method: "PUT", path: "/collections/{id}", text: "Rename: `{ name }`." },
      { method: "DELETE", path: "/collections/{id}", params: "delete_documents=true|false", text: "Ungroup (default, files kept), or delete the collection and its documents everywhere." },
      { method: "POST", path: "/collections/{id}/documents", text: "Add documents: `{ document_ids }`." },
      { method: "DELETE", path: "/collections/{id}/documents/{document_id}", text: "Remove one document from this collection (the document is kept)." },
    ],
  },
  {
    name: "Ask AI",
    blurb: "Questions answered only from your documents, with citations. A new chat can be limited to one collection; a continued chat keeps its scope.",
    endpoints: [
      { method: "POST", path: "/chat", text: "Ask: `{ question, conversation_id?, collection_id?, top_k? }`. Returns the answer, its citations (file, page, snippet), `grounded`, and the conversation id." },
      { method: "POST", path: "/chat/stream", text: "Same request, streamed as Server-Sent Events: `meta` (conversation id, sources), `token` (text), then `done` (final answer and citations) or `error`." },
    ],
  },
  {
    name: "Chat history",
    blurb: "Saved conversations, newest activity first.",
    endpoints: [
      { method: "GET", path: "/conversations", params: "q=<search>", text: "List chats with their scope (collection name, or deleted). `q` searches titles and message text." },
      { method: "GET", path: "/conversations/{id}", text: "One chat with all its messages and citations." },
      { method: "PUT", path: "/conversations/{id}", text: "Rename: `{ title }`." },
      { method: "DELETE", path: "/conversations/{id}", text: "Delete a chat and its messages." },
    ],
  },
  {
    name: "Analyze & Compare",
    blurb: "Long-running AI work runs as background jobs. Start one, poll the job, then open the review it produced.",
    endpoints: [
      { method: "POST", path: "/analyze", text: "Analyse one ready document: `{ document_id, focus?, revision_of? }` (no focus = the standard analysis). Returns 202 with a job id." },
      { method: "POST", path: "/compare", text: "Compare 2–5 ready documents: `{ document_ids, focus?, revision_of? }`. Returns 202 with a job id." },
      { method: "GET", path: "/jobs/{id}", text: "Job status and progress (queued, running, succeeded, failed). On success, `review_id` points to the result." },
      { method: "GET", path: "/jobs", params: "limit=1–100", text: "Your recent jobs." },
    ],
  },
  {
    name: "Reviews & reports",
    blurb: "Every analysis or comparison waits for human review. Approved reviews are your reports.",
    endpoints: [
      { method: "GET", path: "/reviews", params: "status=pending|approved|rejected|changes_requested", text: "List reviews." },
      { method: "GET", path: "/reviews/{id}", text: "One review with its full structured content." },
      { method: "PUT", path: "/reviews/{id}", text: "Review it: `{ status?, reviewer_notes?, content? }`. Approved reviews can no longer be edited." },
      { method: "DELETE", path: "/reviews/{id}", text: "Delete a review." },
      { method: "GET", path: "/reports", text: "List approved reviews (reports)." },
      { method: "GET", path: "/reports/{id}/download", params: "format=pdf|docx", text: "Download an approved report as PDF or Word." },
    ],
  },
  {
    name: "Your AI key",
    blurb: "DocuMind runs on each user's own Gemini or OpenAI key. Send it with every AI request in headers: `X-AI-Provider` (gemini | openai) and `X-AI-Key`. The server uses it in memory only and never stores it.",
    endpoints: [
      { method: "POST", path: "/ai-keys/check", text: "Test a key with one small call to the provider: `{ provider, api_key }`. Nothing is stored. A rejected key returns 400 with code `ai_key_rejected`; a missing key on any AI request returns 428 with code `ai_key_required`." },
      { method: "GET", path: "/ai-keys/status", text: "Which embedding model the key in the headers indexes with, and how many of your documents need re-indexing for it." },
    ],
  },
  {
    name: "Settings & usage",
    blurb: "Per-user preferences and your usage summary.",
    endpoints: [
      { method: "GET", path: "/instructions", text: "Your extra guidance for each workflow (chat, analysis, compare)." },
      { method: "PUT", path: "/instructions/{workflow}", text: "Set guidance: `{ text }`. Added to the built-in rules; it cannot override them (e.g. citations stay mandatory)." },
      { method: "GET", path: "/usage", params: "days=7–90", text: "Documents, questions, analyses and reports, daily activity and recent events." },
    ],
  },
  {
    name: "Health",
    blurb: "Operational endpoints at the API server's root (not under /api), no sign-in needed. Click one to open it.",
    endpoints: [
      { method: "GET", path: "/healthz", text: "Liveness: the process is up." },
      { method: "GET", path: "/readyz", text: "Readiness: database, Redis and storage are reachable (503 if not)." },
      { method: "GET", path: "/metrics", text: "Prometheus metrics." },
    ],
  },
];

const METHOD_STYLE: Record<Method, string> = {
  GET: "border-primary/30 bg-primary/10 text-primary",
  POST: "border-success/30 bg-success/10 text-success",
  PUT: "border-chart-5/30 bg-chart-5/10 text-chart-5",
  DELETE: "border-destructive/30 bg-destructive/10 text-destructive",
};

function Code({ text }: { text: string }) {
  // `backticks` -> inline code
  return (
    <>
      {text.split(/(`[^`]+`)/).map((part, i) =>
        part.startsWith("`") ? (
          <code key={i} className="rounded bg-primary/10 px-1 font-mono text-[0.92em] text-foreground">{part.slice(1, -1)}</code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function ApiDocs() {
  const [active, setActive] = useState(0);
  const group = GROUPS[active] ?? GROUPS[0]!;
  const isHealth = group.name === "Health";

  return (
    <PageFrame index="05" eyebrow="API Docs">
      <div className="grid h-full phone:h-auto grid-rows-[auto_auto_minmax(0,1fr)] gap-[2vh] lg:grid-cols-[0.85fr_1.6fr] lg:grid-rows-1 lg:gap-8">
        <div className="flex min-h-0 flex-col gap-[2vh]">
          <div>
            <h1 className="font-display text-[clamp(1.5rem,4.4vh,2.8rem)] font-extralight leading-tight">
              The <span className="text-gradient font-light">DocuMind AI</span> API
            </h1>
            <p className="mt-[1vh] text-[clamp(0.78rem,1.7vh,0.95rem)] leading-relaxed text-muted-foreground">
              The REST endpoints the workspace uses. JSON in and out, one request per action.
            </p>
          </div>
          <ul className="space-y-[1.2vh] text-[clamp(0.72rem,1.5vh,0.85rem)]">
            <li className="flex gap-2.5">
              <Server className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0">
                Base URL <code className="break-all rounded bg-primary/10 px-1 font-mono">{API_URL}/api</code>. The API is its own server, separate from
                this website: send requests to the full URLs below, not to this site's address (that returns 404).
              </span>
            </li>
            <li className="flex gap-2.5">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>Send <code className="rounded bg-primary/10 px-1 font-mono">Authorization: Bearer &lt;Supabase access token&gt;</code>, plus your own AI key headers on AI requests (see "Your AI key"). You only ever see your own data.</span>
            </li>
            <li className="flex gap-2.5">
              <Radio className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>Errors return <code className="rounded bg-primary/10 px-1 font-mono">{"{ detail }"}</code>; limits return 429 with <code className="rounded bg-primary/10 px-1 font-mono">Retry-After</code>.</span>
            </li>
          </ul>
          <div className="hidden flex-wrap gap-1.5 lg:flex" role="tablist" aria-label="API sections">
            {GROUPS.map((g, i) => (
              <button
                key={g.name}
                role="tab"
                aria-selected={i === active}
                onClick={() => setActive(i)}
                className={`rounded-full border px-3 py-1.5 text-[11px] transition-colors ${i === active ? "glow-border bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"}`}
              >
                {g.name}
              </button>
            ))}
          </div>
          <p className="mt-auto hidden font-mono text-[10px] leading-relaxed text-muted-foreground lg:block">
            Interactive docs (try requests in the browser) are served by the API at{" "}
            <a href={`${API_URL}/docs`} target="_blank" rel="noreferrer" className="text-primary hover:underline">{API_URL}/docs</a> in development; they are turned off in production.
          </p>
        </div>

        <select
          value={active}
          onChange={(event) => setActive(Number(event.target.value))}
          aria-label="API section"
          className="w-full rounded-full border border-input bg-background/35 px-4 py-2 text-xs outline-hidden focus:border-primary/60 lg:hidden"
        >
          {GROUPS.map((g, i) => <option key={g.name} value={i}>{g.name}</option>)}
        </select>

        <section className="glass flex min-h-0 flex-col rounded-3xl" aria-label={`${group.name} endpoints`}>
          <AnimatePresence mode="wait">
            <motion.div
              key={active}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="shrink-0 border-b border-border p-[clamp(0.9rem,2.4vh,1.5rem)]">
                <h2 className="font-display text-[clamp(1rem,2.6vh,1.5rem)] font-light">{group.name}</h2>
                <p className="mt-1 text-[clamp(0.72rem,1.5vh,0.85rem)] text-muted-foreground">{group.blurb}</p>
              </div>
              <ul className="thin-scroll min-h-0 flex-1 divide-y divide-border overflow-y-auto">
                {group.endpoints.map((e) => {
                  // Full URL on the API server. Health endpoints need no sign-in, so they open directly.
                  const url = `${API_URL}${isHealth ? "" : "/api"}${e.path}`;
                  return (
                  <li key={`${e.method} ${e.path}`} className="px-[clamp(0.9rem,2.4vh,1.5rem)] py-[clamp(0.6rem,1.6vh,0.9rem)]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`w-14 shrink-0 rounded-md border py-0.5 text-center font-mono text-[10px] font-medium ${METHOD_STYLE[e.method]}`}>{e.method}</span>
                      {isHealth ? (
                        <a href={url} target="_blank" rel="noreferrer" title="Open on the API server" className="inline-flex min-w-0 items-center gap-1 break-all font-mono text-[clamp(0.72rem,1.55vh,0.85rem)] text-foreground hover:text-primary">
                          {url} <ExternalLink className="h-3 w-3 shrink-0 text-primary" />
                        </a>
                      ) : (
                        <code className="break-all font-mono text-[clamp(0.72rem,1.55vh,0.85rem)] text-foreground">{url}</code>
                      )}
                      {e.params && <code className="break-all font-mono text-[10px] text-muted-foreground">?{e.params}</code>}
                    </div>
                    <p className="mt-1.5 text-[clamp(0.7rem,1.45vh,0.82rem)] leading-relaxed text-muted-foreground"><Code text={e.text} /></p>
                  </li>
                  );
                })}
              </ul>
            </motion.div>
          </AnimatePresence>
        </section>
      </div>
    </PageFrame>
  );
}
