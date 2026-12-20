// Public demo: the real workspace UI with sample documents and precomputed AI results. No sign-in, no API key,
// no backend calls, so it costs nothing per visitor. See src/lib/demo/demo-client.ts.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { pageHead } from "@/components/site/meta";
import { DemoGuideProvider } from "@/components/demo/DemoGuide";
import { WorkspaceView } from "@/components/workspace/WorkspaceView";
import { ApiClientProvider } from "@/lib/api-client";
import { createDemoClient } from "@/lib/demo/demo-client";

export const Route = createFileRoute("/demo")({
  ssr: false,
  head: () => pageHead("Live demo", "Try the DocuMind AI workspace with sample documents. No account or API key needed."),
  component: DemoPage,
});

function DemoPage() {
  // A fresh demo per visit, with its own query cache, so demo data never mixes with a signed-in workspace.
  const [client] = useState(createDemoClient);
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
  return (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={client}>
        <DemoGuideProvider>
          <WorkspaceView />
        </DemoGuideProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  );
}
