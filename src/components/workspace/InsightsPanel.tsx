import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Download,
  FileSearch,
  FileText,
  GitCompareArrows,
  Loader2,
  NotebookPen,
  Paperclip,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DemoHint, useDemoGuide } from "@/components/demo/DemoGuide";
import { useApi } from "@/lib/api-client";
import { AI_DISCLAIMER, type ApiDocument, type Review, type ReviewStatus } from "@/lib/documind-api";

type View = "analyze" | "compare" | "reviews";
type ActiveJob = { id: string; kind: "analysis" | "compare" };

const STATUS_STYLE: Record<ReviewStatus, string> = {
  pending: "border-chart-5/30 bg-chart-5/10 text-chart-5",
  approved: "border-primary/30 bg-primary/10 text-primary",
  rejected: "border-destructive/30 bg-destructive/10 text-destructive",
  changes_requested: "border-border bg-background/40 text-muted-foreground",
};
const STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: "Needs review",
  approved: "Approved",
  rejected: "Rejected",
  changes_requested: "Changes requested",
};

function label(key: string) {
  const text = key.replace(/_/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function itemText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(itemText).join(", ");
  if (typeof value === "object")
    return Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0))
      .map(([k, v]) => `${label(k)}: ${itemText(v)}`)
      .join(" · ");
  return String(value);
}

function ReviewContent({ content }: { content: Record<string, unknown> }) {
  const sections = Object.entries(content).filter(
    ([key, value]) => !["title", "source_documents"].includes(key) && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0),
  );
  return (
    <div className="space-y-3">
      {sections.map(([key, value]) => (
        <section key={key}>
          <h4 className="mb-1 font-mono text-[9px] uppercase tracking-[0.16em] text-primary">{label(key)}</h4>
          {Array.isArray(value) ? (
            <ul className="space-y-1 text-[11px] leading-relaxed text-muted-foreground">
              {value.map((item, index) => (
                <li key={index} className="flex gap-1.5"><span className="text-primary">•</span><span>{itemText(item)}</span></li>
              ))}
            </ul>
          ) : typeof value === "object" ? (
            <ul className="space-y-1 text-[11px] leading-relaxed text-muted-foreground">
              {Object.entries(value as Record<string, unknown>).map(([k, v]) => (
                <li key={k}><span className="text-foreground">{k}:</span> {itemText(v)}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] leading-relaxed text-muted-foreground">{String(value)}</p>
          )}
        </section>
      ))}
    </div>
  );
}

export function InsightsPanel({ docs, onActivity }: { docs: ApiDocument[]; onActivity?: (text: string) => void }) {
  const queryClient = useQueryClient();
  const api = useApi();
  const ready = docs.filter((doc) => doc.status === "ready");
  const [view, setView] = useState<View>("analyze");
  // Demo tour: open the Insights tab the current step describes.
  const guide = useDemoGuide();
  const tourView = guide?.step?.insightsView;
  useEffect(() => {
    if (!tourView) return;
    setView(tourView);
    setOpenId(null);
  }, [tourView, guide?.step]);
  const [analyzeId, setAnalyzeId] = useState("");
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [focus, setFocus] = useState("");
  const [analyzeFocus, setAnalyzeFocus] = useState("");
  const [activeJob, setActiveJob] = useState<ActiveJob | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const analyzeInput = useRef<HTMLInputElement>(null);
  const compareInput = useRef<HTMLInputElement>(null);

  // Files uploaded only for Analyze/Compare: read but not indexed, not in the Documents list, auto-deleted.
  const uploads = useQuery({
    queryKey: ["documents", "analysis"],
    queryFn: () => api.listDocuments("analysis"),
    refetchInterval: (query) => (query.state.data?.some((doc) => doc.status === "queued" || doc.status === "processing") ? 2500 : false),
  });
  const uploaded = uploads.data ?? [];
  const byId = new Map([...ready, ...uploaded].map((doc) => [doc.id, doc]));
  const isReady = (id: string) => byId.get(id)?.status === "ready";
  const selectedCompare = compareIds.filter((id) => byId.has(id));
  const analyzeDoc = analyzeId ? byId.get(analyzeId) : undefined;

  const uploadForAnalysis = useMutation({
    mutationFn: (args: { files: File[]; target: "analyze" | "compare" }) => api.uploadDocuments(args.files, "analysis"),
    onMutate: () => setError(null),
    onSuccess: (result, args) => {
      const received = [...result.documents, ...result.duplicates];
      if (result.rejected.length) setError(`Not accepted: ${result.rejected.map((r) => `${r.filename} (${r.reason})`).join(", ")}`);
      if (!received.length) return;
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      // Select, then click: the uploaded file is pre-selected; the user starts the run once it's ready.
      if (args.target === "analyze") setAnalyzeId(received[0]!.id);
      else setCompareIds((ids) => [...new Set([...ids, ...received.map((doc) => doc.id)])].slice(0, 5));
      onActivity?.(`Uploaded ${received.length} file${received.length === 1 ? "" : "s"} for ${args.target === "analyze" ? "analysis" : "comparison"}`);
    },
    onError: (err: Error) => setError(err.message),
  });

  function pickFiles(target: "analyze" | "compare", files: FileList | null) {
    if (files?.length) uploadForAnalysis.mutate({ files: Array.from(files).slice(0, 5), target });
  }

  const reviews = useQuery({ queryKey: ["reviews"], queryFn: api.listReviews });
  const open = reviews.data?.find((review) => review.id === openId) ?? null;

  const job = useQuery({
    queryKey: ["job", activeJob?.id],
    queryFn: () => api.getJob(activeJob!.id),
    enabled: !!activeJob,
    refetchInterval: (query) => (["succeeded", "failed"].includes(query.state.data?.status ?? "") ? false : 2000),
  });

  useEffect(() => {
    const data = job.data;
    if (!activeJob || !data) return;
    if (data.status === "succeeded") {
      onActivity?.(activeJob.kind === "analysis" ? "Analysis ready for review" : "Comparison ready for review");
      setActiveJob(null);
      queryClient.invalidateQueries({ queryKey: ["reviews"] }).then(() => {
        setOpenId(data.review_id);
        setView("reviews");
      });
    } else if (data.status === "failed") {
      setError(data.error ?? "The job failed.");
      setActiveJob(null);
    }
  }, [job.data, activeJob, onActivity, queryClient]);

  useEffect(() => setNotes(open?.reviewer_notes ?? ""), [open?.id, open?.reviewer_notes]);

  const start = useMutation({
    mutationFn: async (args: { kind: "analysis" | "compare"; revisionOf?: string; ids?: string[] }) => {
      // A revision sends no focus: the server reuses the one the original result was made with.
      const result =
        args.kind === "analysis"
          ? await api.analyze(args.ids?.[0] ?? analyzeId, args.revisionOf ? undefined : analyzeFocus, args.revisionOf)
          : await api.compare(args.ids ?? selectedCompare, args.revisionOf ? undefined : focus, args.revisionOf);
      return { id: result.job_id, kind: args.kind };
    },
    onMutate: () => setError(null),
    onSuccess: (started) => {
      setActiveJob(started);
      onActivity?.(started.kind === "analysis" ? "Started an analysis" : "Started a comparison");
    },
    onError: (err: Error) => setError(err.message),
  });

  const update = useMutation({
    mutationFn: (args: { review: Review; status?: Exclude<ReviewStatus, "pending"> }) =>
      api.updateReview(args.review.id, { ...(args.status ? { status: args.status } : {}), reviewer_notes: notes }),
    onSuccess: (review) => {
      queryClient.invalidateQueries({ queryKey: ["reviews"] });
      onActivity?.(`${STATUS_LABEL[review.status]}: ${review.title}`);
    },
    onError: (err: Error) => setError(err.message),
  });

  // Delete an analysis-only upload (workspace documents are deleted from the Documents panel).
  const deleteUpload = useMutation({
    mutationFn: (doc: ApiDocument) => api.deleteDocument(doc.id),
    onMutate: () => setError(null),
    onSuccess: (_, doc) => {
      setCompareIds((ids) => ids.filter((id) => id !== doc.id));
      setAnalyzeId((id) => (id === doc.id ? "" : id));
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      onActivity?.(`Deleted ${doc.filename}`);
    },
    onError: (err: Error) => setError(err.message),
  });

  const deleteUploadButton = (doc: ApiDocument) => (
    <button
      type="button"
      aria-label={`Delete ${doc.filename}`}
      title="Delete this upload"
      disabled={deleteUpload.isPending && deleteUpload.variables?.id === doc.id}
      onClick={() => deleteUpload.mutate(doc)}
      className="shrink-0 rounded-md p-1 phone:p-2.5 text-muted-foreground transition-colors hover:text-destructive disabled:opacity-40"
    >
      {deleteUpload.isPending && deleteUpload.variables?.id === doc.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
    </button>
  );

  const remove = useMutation({
    mutationFn: (review: Review) => api.deleteReview(review.id),
    onSuccess: () => {
      setOpenId(null);
      queryClient.invalidateQueries({ queryKey: ["reviews"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const download = useMutation({
    mutationFn: (args: { id: string; format: "pdf" | "docx" }) => api.downloadReport(args.id, args.format),
    onError: (err: Error) => setError(err.message),
  });

  const busy = start.isPending || !!activeJob;
  const pendingCount = reviews.data?.filter((review) => review.status === "pending").length ?? 0;
  const tabs: { id: View; text: string; icon: typeof FileSearch }[] = [
    { id: "analyze", text: "Analyze", icon: FileSearch },
    { id: "compare", text: "Compare", icon: GitCompareArrows },
    { id: "reviews", text: pendingCount ? `Reviews · ${pendingCount}` : "Reviews", icon: NotebookPen },
  ];

  const selectClass = "w-full rounded-xl border border-input bg-background/35 px-3 py-2 text-xs outline-hidden focus:border-primary/60";
  const primaryButton = "glow-border inline-flex items-center justify-center gap-1.5 rounded-full bg-primary/15 px-4 py-2 phone:py-3 text-xs transition-colors hover:bg-primary/25 disabled:cursor-not-allowed disabled:opacity-50";
  const ghostButton = "inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1.5 phone:px-3 phone:py-2.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50";

  const uploadHint = (
    <p className="font-mono text-[9px] leading-relaxed text-muted-foreground">
      Uploaded here = used only for analysis: not added to Documents or Ask AI, deleted automatically after 7 days.
    </p>
  );

  const uploadButton = (target: "analyze" | "compare") => (
    <button
      type="button"
      disabled={uploadForAnalysis.isPending}
      onClick={() => (target === "analyze" ? analyzeInput : compareInput).current?.click()}
      className={ghostButton}
    >
      {uploadForAnalysis.isPending ? <Loader2 className="h-3 w-3 animate-spin text-primary" /> : <Paperclip className="h-3 w-3 text-primary" />}
      {target === "analyze" ? "Upload a file" : "Upload files"}
    </button>
  );

  const docStatus = (doc: ApiDocument) =>
    doc.status === "failed" ? (
      <span className="truncate text-[10px] text-destructive" title={doc.error ?? undefined}>{doc.error ?? "Could not read this file"}</span>
    ) : doc.status !== "ready" ? (
      <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin text-primary" /> Processing…</span>
    ) : null;

  const progress = activeJob && (
    <div className="flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-[11px]">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
      {activeJob.kind === "analysis" ? "Analysing" : "Comparing"}… {job.data?.progress ?? 0}%
    </div>
  );

  return (
    <section className="glass flex min-h-0 flex-col rounded-2xl bg-background/35">
      <div className="flex shrink-0 items-center gap-1 border-b border-border p-2" role="tablist" aria-label="Insights">
        {tabs.map(({ id, text, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={view === id}
            onClick={() => { setView(id); if (id !== "reviews") setOpenId(null); }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1.5 phone:py-2.5 text-[11px] transition-colors ${view === id ? "glow-border bg-primary/15" : "text-muted-foreground hover:text-foreground"}`}
          >
            <Icon className="h-3.5 w-3.5" /> {text}
          </button>
        ))}
      </div>

      <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {error && (
          <p className="flex items-start justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
            {error}
            <button type="button" aria-label="Dismiss" onClick={() => setError(null)}><X className="h-3.5 w-3.5" /></button>
          </p>
        )}

        {view === "analyze" && (
          <>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Get a structured summary, key points, figures, obligations and risks for one document. Results wait for your review before they become reports.
            </p>
            <DemoHint id="analyze" n={4}>Choose a document, then click “Analyse document”. The result appears in Reviews.</DemoHint>
            <select value={analyzeId} onChange={(event) => setAnalyzeId(event.target.value)} aria-label="Document to analyse" className={selectClass}>
              <option value="">{ready.length || uploaded.length ? "Choose a document…" : "No documents yet: upload one below"}</option>
              {ready.length > 0 && (
                <optgroup label="Workspace documents">
                  {ready.map((doc) => <option key={doc.id} value={doc.id}>{doc.filename}</option>)}
                </optgroup>
              )}
              {uploaded.length > 0 && (
                <optgroup label="Uploaded for analysis">
                  {uploaded.map((doc) => (
                    <option key={doc.id} value={doc.id} disabled={doc.status === "failed"}>
                      {doc.filename}{doc.status === "failed" ? " (unreadable)" : doc.status !== "ready" ? " (processing…)" : ""}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {analyzeDoc && docStatus(analyzeDoc)}
            <div className="flex items-center gap-2">
              {uploadButton("analyze")}
              <input ref={analyzeInput} type="file" accept=".pdf,.docx,.txt" className="hidden" onChange={(event) => { pickFiles("analyze", event.target.files); event.target.value = ""; }} />
            </div>
            {uploaded.length > 0 && (
              <div>
                <h3 className="mb-1 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground">Your uploads</h3>
                <ul className="space-y-0.5">
                  {uploaded.map((doc) => (
                    <li key={doc.id} className={`flex items-center gap-2 rounded-lg py-1 pl-2 pr-1 text-xs hover:bg-primary/5 ${doc.id === analyzeId ? "bg-primary/10" : ""}`}>
                      <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1 truncate" title={doc.filename}>{doc.filename}</span>
                      {docStatus(doc)}
                      {deleteUploadButton(doc)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {uploadHint}
            <input value={analyzeFocus} onChange={(event) => setAnalyzeFocus(event.target.value)} maxLength={1000} placeholder="Optional focus, e.g. payment terms and penalties" aria-label="Analysis focus" className={selectClass} />
            <button type="button" disabled={!analyzeId || busy || !isReady(analyzeId)} onClick={() => start.mutate({ kind: "analysis" })} className={primaryButton}>
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Analyse document
            </button>
            <p className="text-center text-[10px] text-muted-foreground">{AI_DISCLAIMER}</p>
            {progress}
          </>
        )}

        {view === "compare" && (
          <>
            <p className="text-[11px] leading-relaxed text-muted-foreground">Pick 2–5 documents to compare side by side: workspace documents, uploaded files, or both.</p>
            <DemoHint id="compare" n={5}>Prepared pairs: the 2025 + 2026 Brightline agreements, or the 2026 agreement + Halcyon data policy (add that sample first).</DemoHint>
            <ul className="space-y-1">
              {ready.length === 0 && uploaded.length === 0 && <li className="text-[11px] text-muted-foreground">No documents yet: upload files below.</li>}
              {[...ready, ...uploaded].map((doc) => {
                const checked = selectedCompare.includes(doc.id);
                return (
                  <li key={doc.id} className={`flex items-center gap-1 rounded-lg pr-1 hover:bg-primary/5 ${checked ? "bg-primary/10" : ""}`}>
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 py-1.5 phone:py-2.5 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={doc.status === "failed" || (!checked && selectedCompare.length >= 5)}
                        onChange={() => setCompareIds((ids) => (checked ? ids.filter((id) => id !== doc.id) : [...ids, doc.id]))}
                        className="accent-[var(--primary)]"
                      />
                      <span className="min-w-0 flex-1 truncate">{doc.filename}</span>
                      {doc.purpose === "analysis" && doc.status === "ready" && (
                        <span className="shrink-0 rounded-md border border-border px-1 py-0.5 font-mono text-[8px] uppercase text-muted-foreground">Uploaded</span>
                      )}
                      {docStatus(doc)}
                    </label>
                    {doc.purpose === "analysis" && deleteUploadButton(doc)}
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center gap-2">
              {uploadButton("compare")}
              <input ref={compareInput} type="file" multiple accept=".pdf,.docx,.txt" className="hidden" onChange={(event) => { pickFiles("compare", event.target.files); event.target.value = ""; }} />
            </div>
            {uploadHint}
            <input value={focus} onChange={(event) => setFocus(event.target.value)} maxLength={1000} placeholder="Optional focus, e.g. pricing and termination terms" aria-label="Comparison focus" className={selectClass} />
            {selectedCompare.some((id) => !isReady(id)) && (
              <p className="text-[10px] text-muted-foreground">Waiting for selected uploads to finish processing…</p>
            )}
            <button
              type="button"
              disabled={selectedCompare.length < 2 || busy || !selectedCompare.every(isReady)}
              onClick={() => start.mutate({ kind: "compare" })}
              className={primaryButton}
            >
              <GitCompareArrows className="h-3.5 w-3.5 text-primary" /> Compare {selectedCompare.length || ""} documents
            </button>
            <p className="text-center text-[10px] text-muted-foreground">{AI_DISCLAIMER}</p>
            {progress}
          </>
        )}

        {view === "reviews" && !open && (
          <>
            <DemoHint id="reviews" n={6}>Open a result to Approve, Request changes or Reject it. Approved results download as PDF or Word.</DemoHint>
            {progress}
            {reviews.isLoading && <p className="text-[11px] text-muted-foreground">Loading…</p>}
            {reviews.data?.length === 0 && (
              <p className="m-auto max-w-xs text-center text-[11px] leading-relaxed text-muted-foreground">
                Analyses and comparisons appear here for review. Approved ones can be downloaded as PDF or Word reports.
              </p>
            )}
            <ul className="space-y-1.5">
              {reviews.data?.map((review) => (
                <li key={review.id}>
                  <button type="button" onClick={() => setOpenId(review.id)} className="w-full rounded-xl border border-border bg-background/25 px-3 py-2 text-left transition-colors hover:border-primary/40">
                    <div className="truncate text-xs">{review.title}</div>
                    <div className="mt-1 flex items-center gap-2">
                      <span className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] ${STATUS_STYLE[review.status]}`}>{STATUS_LABEL[review.status]}</span>
                      <span className="font-mono text-[9px] text-muted-foreground">{review.kind === "analysis" ? "Analysis" : "Comparison"} · {new Date(review.created_at).toLocaleDateString()}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {view === "reviews" && open && (
          <>
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => setOpenId(null)} className={ghostButton}><ArrowLeft className="h-3 w-3" /> All reviews</button>
              <span className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] ${STATUS_STYLE[open.status]}`}>{STATUS_LABEL[open.status]}</span>
            </div>
            <h3 className="font-display text-sm">{open.title}</h3>
            <ReviewContent content={open.content} />
            <p className="font-mono text-[9px] text-muted-foreground">Generated by {open.model}. AI output can be wrong; check it against the source documents.</p>

            {open.status === "approved" ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={download.isPending} onClick={() => download.mutate({ id: open.id, format: "pdf" })} className={primaryButton}><Download className="h-3.5 w-3.5 text-primary" /> PDF</button>
                <button type="button" disabled={download.isPending} onClick={() => download.mutate({ id: open.id, format: "docx" })} className={primaryButton}><Download className="h-3.5 w-3.5 text-primary" /> Word</button>
              </div>
            ) : (
              <>
                <textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} rows={2} placeholder="Reviewer notes (used when you ask for a revision)" aria-label="Reviewer notes" className={`${selectClass} resize-none`} />
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" disabled={update.isPending} onClick={() => update.mutate({ review: open, status: "approved" })} className={ghostButton}><Check className="h-3 w-3 text-primary" /> Approve</button>
                  <button type="button" disabled={update.isPending} onClick={() => update.mutate({ review: open, status: "changes_requested" })} className={ghostButton}><NotebookPen className="h-3 w-3" /> Request changes</button>
                  <button type="button" disabled={update.isPending} onClick={() => update.mutate({ review: open, status: "rejected" })} className={ghostButton}><X className="h-3 w-3 text-destructive" /> Reject</button>
                  {open.status === "changes_requested" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => start.mutate({ kind: open.kind, revisionOf: open.id, ids: open.document_ids })}
                      className={ghostButton}
                    >
                      <RotateCcw className="h-3 w-3 text-primary" /> Generate revision
                    </button>
                  )}
                </div>
                {progress}
              </>
            )}
            <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(open)} className={`${ghostButton} self-start hover:text-destructive`}><Trash2 className="h-3 w-3" /> Delete</button>
          </>
        )}
      </div>
    </section>
  );
}
