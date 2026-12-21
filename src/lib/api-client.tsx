// Which backend the workspace talks to. The signed-in workspace uses the real DocuMind API (default); the public
// /demo route swaps in an in-browser client backed by precomputed sample data (src/lib/demo/demo-client.ts).
// Components call useApi() instead of importing `api` directly, so the same UI runs in both modes.
import { createContext, useContext, type ReactNode } from "react";
import { api, streamChat } from "@/lib/documind-api";

/** Extra calls that exist only in demo mode (sample-question chips, the "Add sample document" button). */
export type DemoExtras = {
  /** Prepared questions that can be answered for this 'Search in' scope (null = all documents). */
  suggestions: (collectionId: string | null) => string[];
  /** Sample documents not yet in the workspace. */
  pendingSamples: () => { id: string; filename: string }[];
  /** "Upload" one sample document: it goes through queued -> processing -> ready like a real upload. */
  addSample: (id: string) => Promise<void>;
  /** Take added samples out again, so they are back in pendingSamples. */
  resetSamples: () => void;
  /** Link to the sample file's text, so visitors can check the answers against it. */
  sampleUrl: (documentId: string) => string | null;
};

export type DocuMindClient = typeof api & {
  streamChat: typeof streamChat;
  demo?: DemoExtras;
};

export const liveClient: DocuMindClient = { ...api, streamChat };

const ApiClientContext = createContext<DocuMindClient>(liveClient);

export function ApiClientProvider({ client, children }: { client: DocuMindClient; children: ReactNode }) {
  return <ApiClientContext.Provider value={client}>{children}</ApiClientContext.Provider>;
}

export function useApi(): DocuMindClient {
  return useContext(ApiClientContext);
}
