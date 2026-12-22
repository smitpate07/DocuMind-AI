// Typed client for the DocuMind AI backend (backend/ in this repo).
// The backend verifies the user's Supabase access token, so every call sends it as a bearer token.
import { supabase } from "@/integrations/supabase/client";
import { aiKeyHeaders, requestAiKey, type AiKeys } from "@/lib/ai-keys";

export const AI_DISCLAIMER = "DocuMind AI can make mistakes. Check important information against your documents.";

export const API_URL = ((import.meta.env["VITE_DOCUMIND_API_URL"] as string | undefined) || "http://localhost:8000").replace(/\/+$/, "");

export type DocStatus = "queued" | "processing" | "ready" | "failed";
export type ApiDocument = {
  id: string;
  filename: string;
  ext: string;
  size_bytes: number;
  status: DocStatus;
  error: string | null;
  page_count: number | null;
  chunk_count: number | null;
  /** library = workspace document (indexed for Ask AI); analysis = uploaded only for Analyze/Compare */
  purpose: "library" | "analysis";
  /** analysis-only uploads are deleted after this time */
  expires_at: string | null;
  created_at: string;
  updated_at: string;
};
/** A named group of workspace documents. Uploading 2+ files creates one; a document can be in several. */
export type Collection = { id: string; name: string; created_at: string; updated_at: string; document_ids: string[] };
export type UploadResult = {
  documents: ApiDocument[];
  job_ids: Record<string, string>;
  duplicates: ApiDocument[];
  rejected: { filename: string; reason: string }[];
  collection: Collection | null;
};
export type Citation = { id: string; document_id: string; filename: string; page: number; snippet: string };
export type Job = {
  id: string;
  kind: "ingest" | "analysis" | "compare";
  status: "queued" | "running" | "succeeded" | "failed";
  progress: number;
  document_id: string | null;
  review_id: string | null;
  error: string | null;
};
export type ReviewStatus = "pending" | "approved" | "rejected" | "changes_requested";
export type Review = {
  id: string;
  kind: "analysis" | "compare";
  title: string;
  document_ids: string[];
  status: ReviewStatus;
  content: Record<string, unknown>;
  reviewer_notes: string | null;
  revision_of: string | null;
  model: string;
  created_at: string;
  updated_at: string;
};

export type UsageDay = { date: string; uploads: number; questions: number; analyses: number };
export type UsageEvent = { kind: "upload" | "question" | "review" | "failure"; text: string; at: string };
export type Usage = {
  days: number;
  documents: { total: number; ready: number; processing: number; failed: number; pages: number; storage_bytes: number; analysis_uploads: number };
  chat: { questions: number; answers: number; cited_answers: number; conversations: number };
  analyses: {
    analyses: number;
    comparisons: number;
    reviews: Record<ReviewStatus, number>;
    reports: number;
  };
  daily: UsageDay[];
  recent: UsageEvent[];
};

/** A saved chat. collection_* = the 'Search in' scope it uses (null = all documents). */
export type Conversation = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  collection_id: string | null;
  collection_name: string | null;
  collection_deleted: boolean;
};
export type ConversationMessage = { id: string; role: "user" | "assistant"; content: string; citations: Citation[]; created_at: string };
export type ConversationDetail = Conversation & { messages: ConversationMessage[] };

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

const KEY_ERRORS = ["ai_key_required", "ai_key_rejected"];

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError(401, "Your session has expired. Please sign in again.");
  return { Authorization: `Bearer ${token}` };
}

async function toApiError(res: Response): Promise<ApiError> {
  let message = res.status === 429 ? "Too many requests. Please wait a moment." : `Request failed (${res.status})`;
  let code: string | undefined;
  try {
    const body = await res.json();
    if (typeof body.detail === "string") message = body.detail;
    else if (Array.isArray(body.detail)) message = body.detail.map((d: { msg?: string }) => d.msg).join("; ");
    if (typeof body.code === "string") code = body.code;
  } catch {
    /* not JSON */
  }
  // Missing or rejected AI key: open the key dialog so the user can fix it right away.
  if (code && KEY_ERRORS.includes(code)) requestAiKey(message);
  return new ApiError(res.status, message, code);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    // The user's own AI key (kept only in this browser) travels with the request; the server never stores it.
    res = await fetch(`${API_URL}/api${path}`, { ...init, headers: { ...(await authHeader()), ...aiKeyHeaders(), ...init.headers } });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, "Can't reach the DocuMind AI service. Check your connection and try again.");
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});

export const api = {
  listDocuments: (purpose: "library" | "analysis" | "all" = "library") => request<ApiDocument[]>(`/documents?purpose=${purpose}`),
  uploadDocuments: (files: File[], purpose: "library" | "analysis" = "library", collectionName?: string) => {
    const form = new FormData();
    files.forEach((file) => form.append("files", file));
    const name = collectionName ? `&collection_name=${encodeURIComponent(collectionName)}` : "";
    return request<UploadResult>(`/documents?purpose=${purpose}${name}`, { method: "POST", body: form });
  },
  listCollections: () => request<Collection[]>("/collections"),
  createCollection: (name: string, documentIds: string[]) =>
    request<Collection>("/collections", { method: "POST", ...json({ name, document_ids: documentIds }) }),
  renameCollection: (id: string, name: string) => request<Collection>(`/collections/${id}`, { method: "PUT", ...json({ name }) }),
  deleteCollection: (id: string, deleteDocuments: boolean) =>
    request<void>(`/collections/${id}?delete_documents=${deleteDocuments}`, { method: "DELETE" }),
  addToCollection: (id: string, documentIds: string[]) =>
    request<Collection>(`/collections/${id}/documents`, { method: "POST", ...json({ document_ids: documentIds }) }),
  removeFromCollection: (id: string, documentId: string) =>
    request<void>(`/collections/${id}/documents/${documentId}`, { method: "DELETE" }),
  deleteDocument: (id: string) => request<void>(`/documents/${id}`, { method: "DELETE" }),
  reprocessDocument: (id: string) => request<{ job_id: string }>(`/documents/${id}/reprocess`, { method: "POST" }),
  getJob: (id: string) => request<Job>(`/jobs/${id}`),
  analyze: (documentId: string, focus?: string, revisionOf?: string) =>
    request<{ job_id: string }>("/analyze", {
      method: "POST",
      ...json({ document_id: documentId, focus: focus?.trim() || null, revision_of: revisionOf ?? null }),
    }),
  compare: (documentIds: string[], focus?: string, revisionOf?: string) =>
    request<{ job_id: string }>("/compare", {
      method: "POST",
      ...json({ document_ids: documentIds, focus: focus || null, revision_of: revisionOf ?? null }),
    }),
  listReviews: () => request<Review[]>("/reviews"),
  usage: (days = 30) => request<Usage>(`/usage?days=${days}`),
  /** Test a key with one small call to the provider. The key is not stored by the server. */
  checkAiKey: (keys: AiKeys) =>
    request<{ ok: boolean; provider: string; embedding_model: string }>("/ai-keys/check", {
      method: "POST",
      ...json({ provider: keys.provider, api_key: keys.apiKey }),
    }),
  aiKeyStatus: () => request<{ embedding_model: string; reindex_needed: number }>("/ai-keys/status"),
  reindexDocuments: () => request<{ queued: number }>("/documents/reindex", { method: "POST" }),
  listConversations: (search?: string) =>
    request<Conversation[]>(`/conversations${search?.trim() ? `?q=${encodeURIComponent(search.trim())}` : ""}`),
  getConversation: (id: string) => request<ConversationDetail>(`/conversations/${id}`),
  renameConversation: (id: string, title: string) =>
    request<Conversation>(`/conversations/${id}`, { method: "PUT", ...json({ title }) }),
  deleteConversation: (id: string) => request<void>(`/conversations/${id}`, { method: "DELETE" }),
  updateReview: (id: string, body: { status?: Exclude<ReviewStatus, "pending">; reviewer_notes?: string; content?: Record<string, unknown> }) =>
    request<Review>(`/reviews/${id}`, { method: "PUT", ...json(body) }),
  deleteReview: (id: string) => request<void>(`/reviews/${id}`, { method: "DELETE" }),
  async downloadReport(id: string, format: "pdf" | "docx") {
    const res = await fetch(`${API_URL}/api/reports/${id}/download?format=${format}`, { headers: await authHeader() });
    if (!res.ok) throw await toApiError(res);
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `report.${format}`;
    const url = URL.createObjectURL(await res.blob());
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    link.click();
    URL.revokeObjectURL(url);
  },
};

/** Steps of the Ask AI workflow (LangGraph) reported before the answer starts. */
export type ChatStep = "rewriting" | "searching" | "grading" | "refining";

export type StreamHandlers = {
  onStep?: (step: ChatStep) => void;
  onMeta?: (data: { conversation_id: string }) => void;
  onToken: (text: string) => void;
  onDone: (data: { message_id: string; answer: string; citations: Citation[]; grounded: boolean }) => void;
};

/** POST /chat/stream and parse its Server-Sent Events (step, meta, token, done, error). */
export async function streamChat(
  body: { question: string; conversation_id?: string | null; document_ids?: string[] | null; collection_id?: string | null },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/chat/stream`, {
      method: "POST",
      signal: signal ?? null,
      headers: { ...(await authHeader()), ...aiKeyHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof ApiError || (error as Error).name === "AbortError") throw error;
    throw new ApiError(0, "Can't reach the DocuMind AI service. Check your connection and try again.");
  }
  if (!res.ok || !res.body) throw await toApiError(res);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let boundary: number;
    while ((boundary = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const raw = /^data: (.+)$/m.exec(block)?.[1];
      if (!event || !raw) continue;
      const data = JSON.parse(raw);
      if (event === "step") handlers.onStep?.(data.step);
      else if (event === "meta") handlers.onMeta?.(data);
      else if (event === "token") handlers.onToken(data.text);
      else if (event === "done") handlers.onDone(data);
      else if (event === "error") {
        if (data.code === "ai_key") requestAiKey(data.message);
        throw new ApiError(503, data.message, data.code);
      }
    }
  }
}
