// In-browser stand-in for the DocuMind API, used by the public /demo route. No network calls, no AI key, no cost:
// every AI result (answers, citations, analyses, comparisons) is precomputed in fixtures.json, generated from the
// sample files in public/demo/samples/ (see backend/scripts/build_demo_fixtures.py). State lives in memory for
// the tab; a reload starts the demo fresh. Visitors' own files are never read or uploaded.
import type { DemoExtras, DocuMindClient } from "@/lib/api-client";
import {
  ApiError,
  type ApiDocument,
  type Citation,
  type Collection,
  type Conversation,
  type ConversationDetail,
  type ConversationMessage,
  type Job,
  type Review,
  type StreamHandlers,
} from "@/lib/documind-api";
import fixtures from "./fixtures.json";

type FixtureDoc = (typeof fixtures.documents)[number];
type ChatEntry = (typeof fixtures.chats)[number];
type Content = Record<string, unknown>;

export const DEMO_UPLOAD_MESSAGE =
  "The demo uses sample documents only, so your file was not read or uploaded. Use “Add sample document”, or sign up and add your own AI key to work with your own files.";
const DEMO_UNAVAILABLE = "This isn't available in the demo. Sign up and add your own AI key to use it.";
const NO_EVIDENCE =
  "I couldn't find anything about this in your documents. Try rephrasing the question, or upload a document that covers it.";

// Timings that make the simulated pipeline feel like the real one without making visitors wait long.
const QUEUED_MS = 1200;
const INDEXING_MS = 4500;
const JOB_MS = { analysis: 3500, compare: 4500 } as const;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const latency = () => wait(120 + Math.random() * 180);
let counter = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;
const nowIso = () => new Date().toISOString();
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

// ------------------------------------------------------------------------------------------- question matching
const STOPWORDS = new Set(
  "a about all also an and any are as at be by can did do does for from get has have how i if in is it its just me my of on or our per please should so tell than that the their them then there these they this to us was we what whats when where which who why will with would you your".split(" "),
);

function tokens(text: string): Set<string> {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOPWORDS.has(w));
  return new Set(words.map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)));
}

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The prepared question that best matches what the visitor typed, or null if none is close enough.
 * Words no prepared question uses ("they", "tell") are ignored; rarer words count more (IDF), and words in the
 * question itself count more than extra keywords. `vocabulary` is every prepared question (also ones not
 * answerable right now), so a question about a document that isn't in the workspace doesn't fall through to a
 * weaker match.
 */
export function matchQuestion(question: string, entries: ChatEntry[], vocabulary: ChatEntry[] = fixtures.chats): ChatEntry | null {
  const exact = entries.find((e) => normalize(e.question) === normalize(question));
  if (exact) return exact;

  const termsOf = (e: ChatEntry) => ({ q: tokens(e.question), k: new Set(e.keywords.flatMap((k) => [...tokens(k)])) });
  const df = new Map<string, number>();
  for (const e of vocabulary) {
    const { q, k } = termsOf(e);
    for (const w of new Set([...q, ...k])) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const idf = (w: string) => Math.log(1 + vocabulary.length / (df.get(w) ?? vocabulary.length));

  // Words no prepared question knows ("cctv", "joke") count against a match at full weight: they usually mean
  // the visitor asked about something the samples can't answer, and a confident wrong answer is worse than none.
  const asked = [...tokens(question)];
  const known = asked.filter((w) => df.has(w));
  if (known.length === 0) return null;
  const unknownWeight = Math.log(1 + vocabulary.length);
  const total = asked.reduce((sum, w) => sum + (df.has(w) ? idf(w) : unknownWeight), 0);

  // Score against every prepared question, then answer only if the winner is one we can answer right now.
  let best: { entry: ChatEntry; score: number; hits: number } | null = null;
  for (const entry of vocabulary) {
    const { q, k } = termsOf(entry);
    const matched = known.filter((w) => q.has(w) || k.has(w));
    const score = matched.reduce((sum, w) => sum + idf(w) * (q.has(w) ? 1 : 0.8), 0);
    if (!best || score > best.score) best = { entry, score, hits: matched.length };
  }
  if (!best || best.score / total < 0.6 || (asked.length >= 3 && best.hits < 2)) return null;
  return entries.includes(best.entry) ? best.entry : null;
}

// ------------------------------------------------------------------------------------------------- the client
type DocState = { doc: ApiDocument; addedAt: number };
type JobState = {
  job: Job;
  startedAt: number;
  duration: number;
  /** Builds the review once the job "finishes". */
  finish?: () => Review;
};
type ConversationState = { conversation: Conversation; messages: ConversationMessage[] };

export function createDemoClient(): DocuMindClient {
  const fixtureById = new Map(fixtures.documents.map((d) => [d.id, d]));
  const docs = new Map<string, DocState>();
  let collections: Collection[] = [];
  let reviews: Review[] = [];
  const jobs = new Map<string, JobState>();
  const conversations = new Map<string, ConversationState>();

  function toDocument(fixture: FixtureDoc, status: ApiDocument["status"]): ApiDocument {
    const created = nowIso();
    return {
      id: fixture.id,
      filename: fixture.filename,
      ext: fixture.filename.slice(fixture.filename.lastIndexOf(".") + 1),
      size_bytes: fixture.size_bytes,
      status,
      error: null,
      page_count: status === "ready" ? fixture.page_count : null,
      chunk_count: status === "ready" ? fixture.chunk_count : null,
      purpose: "library",
      expires_at: null,
      created_at: created,
      updated_at: created,
    };
  }

  // Seed: the documents marked "initial" are already indexed; the rest wait behind "Add sample document".
  for (const fixture of fixtures.documents.filter((d) => d.initial)) {
    docs.set(fixture.id, { doc: toDocument(fixture, "ready"), addedAt: 0 });
  }
  collections = fixtures.collections.map((c) => ({ ...c, document_ids: [...c.document_ids], created_at: nowIso(), updated_at: nowIso() }));

  /** Current state of a document, advancing simulated indexing by elapsed time. */
  function current(state: DocState): ApiDocument {
    if (state.doc.status === "ready") return state.doc;
    const elapsed = Date.now() - state.addedAt;
    if (elapsed >= INDEXING_MS) {
      const fixture = fixtureById.get(state.doc.id)!;
      state.doc = { ...toDocument(fixture, "ready"), created_at: state.doc.created_at };
    } else if (elapsed >= QUEUED_MS && state.doc.status === "queued") {
      state.doc = { ...state.doc, status: "processing", updated_at: nowIso() };
    }
    return state.doc;
  }

  const readyIds = () => [...docs.values()].map(current).filter((d) => d.status === "ready").map((d) => d.id);
  const filename = (id: string) => fixtureById.get(id)?.filename ?? id;

  function requireReady(ids: string[]) {
    const ready = readyIds();
    if (!ids.every((id) => ready.includes(id))) throw new ApiError(400, "Some documents are missing or not ready yet");
  }

  function collection(id: string): Collection {
    const found = collections.find((c) => c.id === id);
    if (!found) throw new ApiError(404, "Collection not found");
    return found;
  }

  function touch(c: Collection) {
    c.updated_at = nowIso();
  }

  const dropEmptyCollections = () => {
    collections = collections.filter((c) => c.document_ids.length > 0);
  };

  function removeDocument(id: string) {
    docs.delete(id);
    collections.forEach((c) => (c.document_ids = c.document_ids.filter((d) => d !== id)));
    dropEmptyCollections();
  }

  /** Prepared questions answerable right now in this scope: all their documents are ready and in scope. */
  function answerable(collectionId: string | null): ChatEntry[] {
    const ready = readyIds();
    const inScope = collectionId ? collections.find((c) => c.id === collectionId)?.document_ids ?? [] : ready;
    return fixtures.chats.filter((e) => e.document_ids.every((id) => ready.includes(id) && inScope.includes(id)));
  }

  function startJob(kind: Job["kind"], documentId: string | null, finish?: () => Review): { job_id: string } {
    const id = newId("job");
    const duration = kind === "ingest" ? 800 : JOB_MS[kind];
    const job: Job = { id, kind, status: "queued", progress: 0, document_id: documentId, review_id: null, error: null };
    jobs.set(id, { job, startedAt: Date.now(), duration, ...(finish ? { finish } : {}) });
    return { job_id: id };
  }

  function makeReview(kind: Review["kind"], documentIds: string[], content: Content, focus: string | undefined, revisionOf: string | undefined): Review {
    const original = revisionOf ? reviews.find((r) => r.id === revisionOf) : undefined;
    const usedFocus = revisionOf ? (original?.content["focus"] as string | undefined) : focus?.trim() || undefined;
    const body: Content = usedFocus ? { focus: usedFocus, ...content } : { ...content };
    const title = String(content["title"] ?? (kind === "analysis" ? "Analysis" : "Comparison"));
    const at = nowIso();
    return {
      id: newId("review"),
      kind,
      title: revisionOf ? `${title} (revised)` : title,
      document_ids: documentIds,
      status: "pending",
      content: body,
      reviewer_notes: null,
      revision_of: revisionOf ?? null,
      model: fixtures.model,
      created_at: at,
      updated_at: at,
    };
  }

  function comparisonFor(ids: string[]) {
    return fixtures.comparisons.find((c) => sameSet(c.document_ids, ids));
  }

  function conversationState(id: string): ConversationState {
    const found = conversations.get(id);
    if (!found) throw new ApiError(404, "Conversation not found");
    return found;
  }

  function withCollectionInfo(c: Conversation): Conversation {
    if (!c.collection_id) return c;
    const live = collections.find((x) => x.id === c.collection_id);
    return { ...c, collection_name: live?.name ?? c.collection_name, collection_deleted: !live };
  }

  const demo: DemoExtras = {
    suggestions: (collectionId) => answerable(collectionId).slice(0, 4).map((e) => e.question),
    pendingSamples: () => fixtures.documents.filter((d) => !docs.has(d.id)).map((d) => ({ id: d.id, filename: d.filename })),
    async addSample(id) {
      const fixture = fixtureById.get(id);
      if (!fixture || docs.has(id)) return;
      await latency();
      docs.set(id, { doc: toDocument(fixture, "queued"), addedAt: Date.now() });
    },
    resetSamples() {
      fixtures.documents.filter((d) => !d.initial).forEach((d) => removeDocument(d.id));
    },
    sampleUrl: (documentId) => fixtureById.get(documentId)?.sample_path ?? null,
  };

  async function streamChat(
    body: { question: string; conversation_id?: string | null; document_ids?: string[] | null; collection_id?: string | null },
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    const aborted = () => {
      if (signal?.aborted) throw new DOMException("The request was aborted.", "AbortError");
    };
    await latency();
    aborted();

    // Conversation and scope, like the real API: an existing chat keeps its own scope.
    let state = body.conversation_id ? conversations.get(body.conversation_id) : undefined;
    if (!state) {
      const scoped = body.collection_id ? collection(body.collection_id) : null;
      const at = nowIso();
      state = {
        conversation: {
          id: newId("chat"),
          title: body.question.slice(0, 80),
          created_at: at,
          updated_at: at,
          collection_id: scoped?.id ?? null,
          collection_name: scoped?.name ?? null,
          collection_deleted: false,
        },
        messages: [],
      };
      conversations.set(state.conversation.id, state);
    }
    const scopeId = state.conversation.collection_id && collections.some((c) => c.id === state.conversation.collection_id)
      ? state.conversation.collection_id
      : null;
    state.messages.push({ id: newId("msg"), role: "user", content: body.question, citations: [], created_at: nowIso() });
    state.conversation.updated_at = nowIso();
    handlers.onMeta?.({ conversation_id: state.conversation.id });

    const inScope = scopeId ? collection(scopeId).document_ids.filter((id) => readyIds().includes(id)) : readyIds();
    const available = answerable(scopeId);
    const match = inScope.length ? matchQuestion(body.question, available) : null;

    let answer: string;
    let citations: Citation[] = [];
    if (!inScope.length) {
      answer = NO_EVIDENCE;
    } else if (match) {
      answer = match.answer;
      citations = match.citations.map((c, i) => ({ id: `S${i + 1}`, document_id: c.document_id, filename: filename(c.document_id), page: c.page, snippet: c.snippet }));
    } else {
      const examples = available.slice(0, 4).map((q) => `• ${q.question}`).join("\n");
      answer =
        "This demo can only answer a set of prepared questions about the sample documents, so it won't guess at this one." +
        (examples ? `\n\nTry one of these:\n${examples}` : "") +
        "\n\nSign up and add your own AI key to ask anything about your own files.";
    }

    // Stream it in small pieces, like the real model.
    await wait(350);
    for (let i = 0; i < answer.length; ) {
      aborted();
      const size = 2 + Math.floor(Math.random() * 6);
      handlers.onToken(answer.slice(i, i + size));
      i += size;
      await wait(14);
    }
    const message: ConversationMessage = { id: newId("msg"), role: "assistant", content: answer, citations, created_at: nowIso() };
    state.messages.push(message);
    state.conversation.updated_at = nowIso();
    handlers.onDone({ message_id: message.id, answer, citations, grounded: citations.length > 0 });
  }

  const client: DocuMindClient = {
    async listDocuments(purpose = "library") {
      await latency();
      if (purpose === "analysis") return [];
      return [...docs.values()].map(current).sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async uploadDocuments() {
      await latency();
      throw new ApiError(400, DEMO_UPLOAD_MESSAGE, "demo_upload");
    },
    async listCollections() {
      await latency();
      return collections.map((c) => ({ ...c, document_ids: c.document_ids.filter((id) => docs.has(id)) }));
    },
    async createCollection(name, documentIds) {
      await latency();
      const at = nowIso();
      const created: Collection = { id: newId("collection"), name: name.trim() || "Collection", created_at: at, updated_at: at, document_ids: documentIds.filter((id) => docs.has(id)) };
      collections.push(created);
      return created;
    },
    async renameCollection(id, name) {
      await latency();
      const c = collection(id);
      c.name = name.trim() || c.name;
      touch(c);
      return { ...c };
    },
    async deleteCollection(id, deleteDocuments) {
      await latency();
      const c = collection(id);
      if (deleteDocuments) {
        for (const docId of c.document_ids) docs.delete(docId);
        collections.forEach((other) => (other.document_ids = other.document_ids.filter((d) => !c.document_ids.includes(d))));
      }
      collections = collections.filter((x) => x.id !== id);
      dropEmptyCollections();
    },
    async addToCollection(id, documentIds) {
      await latency();
      const c = collection(id);
      c.document_ids = [...new Set([...c.document_ids, ...documentIds.filter((d) => docs.has(d))])];
      touch(c);
      return { ...c };
    },
    async removeFromCollection(id, documentId) {
      await latency();
      const c = collection(id);
      c.document_ids = c.document_ids.filter((d) => d !== documentId);
      touch(c);
      dropEmptyCollections();
    },
    async deleteDocument(id) {
      await latency();
      removeDocument(id);
    },
    async reprocessDocument(id) {
      await latency();
      return startJob("ingest", id);
    },
    async getJob(id) {
      await latency();
      const state = jobs.get(id);
      if (!state) throw new ApiError(404, "Job not found");
      if (state.job.status === "succeeded" || state.job.status === "failed") return { ...state.job };
      const elapsed = Date.now() - state.startedAt;
      if (elapsed >= state.duration) {
        const review = state.finish?.();
        if (review) reviews = [review, ...reviews];
        state.job = { ...state.job, status: "succeeded", progress: 100, review_id: review?.id ?? null };
      } else {
        const progress = Math.min(95, Math.max(10, Math.round((elapsed / state.duration) * 100)));
        state.job = { ...state.job, status: "running", progress };
      }
      return { ...state.job };
    },
    async analyze(documentId, focus, revisionOf) {
      await latency();
      requireReady([documentId]);
      const content = (fixtures.analyses as Record<string, Content>)[documentId];
      if (!content) throw new ApiError(400, "No sample analysis exists for this document.");
      return startJob("analysis", documentId, () => makeReview("analysis", [documentId], content, focus, revisionOf));
    },
    async compare(documentIds, focus, revisionOf) {
      await latency();
      requireReady(documentIds);
      const prepared = comparisonFor(documentIds);
      if (!prepared) {
        const options = fixtures.comparisons.map((c) => c.document_ids.map(filename).join(" + ")).join("; ");
        throw new ApiError(
          400,
          `The demo has prepared comparisons for: ${options}. Pick one of those, or sign up and add your own AI key to compare any documents.`,
        );
      }
      // Keep the D1/D2 labels in the order the prepared result uses.
      return startJob("compare", null, () => makeReview("compare", prepared.document_ids, prepared.content, focus, revisionOf));
    },
    async listReviews() {
      await latency();
      return reviews.map((r) => ({ ...r }));
    },
    async usage() {
      throw new ApiError(400, DEMO_UNAVAILABLE);
    },
    async checkAiKey() {
      throw new ApiError(400, DEMO_UNAVAILABLE);
    },
    async aiKeyStatus() {
      throw new ApiError(400, DEMO_UNAVAILABLE);
    },
    async reindexDocuments() {
      throw new ApiError(400, DEMO_UNAVAILABLE);
    },
    async listConversations(search) {
      await latency();
      const q = search?.trim().toLowerCase();
      return [...conversations.values()]
        .filter((s) => !q || s.conversation.title.toLowerCase().includes(q) || s.messages.some((m) => m.content.toLowerCase().includes(q)))
        .map((s) => withCollectionInfo(s.conversation))
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    },
    async getConversation(id): Promise<ConversationDetail> {
      await latency();
      const s = conversationState(id);
      return { ...withCollectionInfo(s.conversation), messages: s.messages.map((m) => ({ ...m })) };
    },
    async renameConversation(id, title) {
      await latency();
      const s = conversationState(id);
      s.conversation = { ...s.conversation, title: title.trim() || s.conversation.title, updated_at: nowIso() };
      return withCollectionInfo(s.conversation);
    },
    async deleteConversation(id) {
      await latency();
      conversations.delete(id);
    },
    async updateReview(id, body) {
      await latency();
      const index = reviews.findIndex((r) => r.id === id);
      const review = reviews[index];
      if (!review) throw new ApiError(404, "Review not found");
      const updated: Review = {
        ...review,
        ...(body.status ? { status: body.status } : {}),
        ...(body.reviewer_notes !== undefined ? { reviewer_notes: body.reviewer_notes || null } : {}),
        ...(body.content ? { content: body.content } : {}),
        updated_at: nowIso(),
      };
      reviews = reviews.map((r) => (r.id === id ? updated : r));
      return updated;
    },
    async deleteReview(id) {
      await latency();
      reviews = reviews.filter((r) => r.id !== id);
    },
    async downloadReport(id, format) {
      const review = reviews.find((r) => r.id === id);
      if (!review) throw new ApiError(404, "Review not found");
      // Pre-rendered by backend/scripts/build_demo_fixtures.py with the same renderer the real API uses.
      const name = reportName(review.kind, review.document_ids);
      const res = await fetch(`/demo/reports/${name}.${format}`).catch(() => null);
      if (!res?.ok) throw new ApiError(404, "This sample report isn't available yet.");
      const url = URL.createObjectURL(await res.blob());
      const link = Object.assign(document.createElement("a"), { href: url, download: `${name}.${format}` });
      link.click();
      URL.revokeObjectURL(url);
    },
    streamChat,
    demo,
  };
  return client;
}

/** File name (without extension) of a pre-rendered sample report in public/demo/reports/. */
export function reportName(kind: Review["kind"], documentIds: string[]): string {
  return `${kind}-${[...documentIds].sort().join("--")}`;
}
