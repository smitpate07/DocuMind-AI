import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoClient, matchQuestion, reportName } from "@/lib/demo/demo-client";
import fixtures from "@/lib/demo/fixtures.json";
import type { Citation } from "@/lib/documind-api";

// The demo client simulates latency, indexing and streaming with timers; fake timers keep the tests instant.
async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

async function ask(client: ReturnType<typeof createDemoClient>, question: string, collectionId: string | null = null) {
  let streamed = "";
  let done: { answer: string; citations: Citation[]; grounded: boolean } | undefined;
  await settle(
    client.streamChat(
      { question, collection_id: collectionId },
      { onToken: (t) => (streamed += t), onDone: (d) => (done = d) },
    ),
  );
  return { streamed, done: done! };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("demo fixtures", () => {
  const ids = new Set(fixtures.documents.map((d) => d.id));

  it("only cite documents that exist", () => {
    for (const chat of fixtures.chats) {
      for (const c of chat.citations) expect(ids.has(c.document_id), `${chat.question} cites ${c.document_id}`).toBe(true);
      expect(chat.document_ids.every((id) => ids.has(id))).toBe(true);
    }
  });

  it("use every citation marker they reference", () => {
    for (const chat of fixtures.chats) {
      const markers = new Set([...chat.answer.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1])));
      for (const n of markers) expect(n, chat.question).toBeLessThanOrEqual(chat.citations.length);
    }
  });

  it("have an analysis for every sample document", () => {
    for (const id of ids) expect(fixtures.analyses).toHaveProperty(id);
  });
});

describe("matchQuestion", () => {
  it("matches prepared questions exactly, ignoring case and punctuation", () => {
    const q = fixtures.chats[0]!.question;
    expect(matchQuestion(q.toUpperCase().replace("?", ""), fixtures.chats)?.question).toBe(q);
  });

  it.each([
    ["how fast do they have to tell us about a breach", "How quickly must Brightline report a data breach?"],
    ["how much do we pay per month", "What are the payment terms in the amended agreement?"],
    ["what's the uptime guarantee", "Compare the uptime SLA and service credits in both versions."],
    ["can we cancel the contract early", "Can Halcyon terminate early, and what would it cost?"],
    ["what happens to our data after termination", "What happens to our data when the contract ends?"],
    ["is there a liability cap", "What is the liability cap in each version?"],
    ["does the new contract comply with our policy", "Does the amended agreement meet our data handling policy's vendor requirements?"],
    ["is the old contract compliant", "Which clauses in the 2025 agreement don't comply with the data handling policy?"],
    ["who is the DPO", "Who owns the data handling policy and when is it next reviewed?"],
  ])("matches the reworded question %j", (asked, expected) => {
    expect(matchQuestion(asked, fixtures.chats)?.question).toBe(expected);
  });

  // A confident wrong answer is worse than the "try one of these" fallback.
  it.each(["what is the weather in Paris tomorrow", "tell me a joke", "how long do we keep CCTV footage", "who signed the agreement", "where is our data stored"])(
    "returns null instead of guessing for %j",
    (asked) => {
      expect(matchQuestion(asked, fixtures.chats)).toBeNull();
    },
  );
});

describe("demo client", () => {
  it("starts with the initial sample documents indexed and grouped", async () => {
    const client = createDemoClient();
    const docs = await settle(client.listDocuments());
    expect(docs.map((d) => d.status)).toEqual(["ready", "ready"]);
    const collections = await settle(client.listCollections());
    expect(collections[0]?.document_ids).toHaveLength(2);
  });

  it("never accepts the visitor's own files", async () => {
    const client = createDemoClient();
    const upload = client.uploadDocuments([new File(["secret"], "mine.txt")]);
    const assertion = expect(upload).rejects.toThrow(/sample documents only/);
    await vi.runAllTimersAsync();
    await assertion;
  });

  it("simulates indexing when a sample document is added", async () => {
    const client = createDemoClient();
    const [pending] = client.demo!.pendingSamples();
    await settle(client.demo!.addSample(pending!.id));
    expect((await settle(client.listDocuments())).find((d) => d.id === pending!.id)?.status).toBe("queued");
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await settle(client.listDocuments())).find((d) => d.id === pending!.id)?.status).toBe("ready");
    expect(client.demo!.pendingSamples()).toHaveLength(0);
  });

  it("answers a prepared question with streamed text and citations", async () => {
    const client = createDemoClient();
    const { streamed, done } = await ask(client, "What are the payment terms in the amended agreement?");
    expect(streamed).toBe(done.answer);
    expect(done.grounded).toBe(true);
    expect(done.citations[0]).toMatchObject({ id: "S1", filename: "brightline-msa-2026-amended.txt", page: 1 });
    expect(await settle(client.listConversations())).toHaveLength(1);
  });

  it("does not answer questions about documents that are not in the workspace yet", async () => {
    const client = createDemoClient();
    const { done } = await ask(client, "How long do we have to keep shipment records?");
    expect(done.grounded).toBe(false);
    expect(done.answer).toMatch(/prepared questions/);
  });

  it("only suggests questions answerable in the chosen scope", async () => {
    const client = createDemoClient();
    const all = client.demo!.suggestions(null);
    expect(all.length).toBeGreaterThan(0);
    expect(client.demo!.suggestions("does-not-exist")).toEqual([]);
  });

  it("runs an analysis job that produces a pending review", async () => {
    const client = createDemoClient();
    const { job_id } = await settle(client.analyze("demo-doc-msa-2025", "payment terms"));
    expect((await settle(client.getJob(job_id))).status).toBe("running");
    await vi.advanceTimersByTimeAsync(10_000);
    const job = await settle(client.getJob(job_id));
    expect(job.status).toBe("succeeded");
    const [review] = await settle(client.listReviews());
    expect(review).toMatchObject({ id: job.review_id, status: "pending", kind: "analysis" });
    expect(review!.content["focus"]).toBe("payment terms");
  });

  it("explains which comparisons exist when there is no prepared one", async () => {
    const client = createDemoClient();
    const { job_id } = await settle(client.compare(["demo-doc-msa-2026", "demo-doc-msa-2025"]));
    expect(job_id).toBeTruthy();

    const policy = "demo-doc-policy";
    await settle(client.demo!.addSample(policy));
    await vi.advanceTimersByTimeAsync(10_000);
    const missing = client.compare(["demo-doc-msa-2025", policy]);
    const assertion = expect(missing).rejects.toThrow(/prepared comparisons/);
    await vi.runAllTimersAsync();
    await assertion;
  });

  it("names reports independently of document order", () => {
    expect(reportName("compare", ["b", "a"])).toBe(reportName("compare", ["a", "b"]));
  });
});
