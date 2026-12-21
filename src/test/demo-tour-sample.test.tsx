import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DemoGuideProvider } from "@/components/demo/DemoGuide";
import { WorkspaceView } from "@/components/workspace/WorkspaceView";
import { ApiClientProvider } from "@/lib/api-client";
import { createDemoClient } from "@/lib/demo/demo-client";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/hooks/use-signed-in-user", () => ({ useSignedInUser: () => null }));
vi.mock("@/components/site/ParticleBackground", () => ({ ParticleBackground: () => null }));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const slow = { timeout: 4000 };
const sampleButton = () => screen.findByRole("button", { name: /^Add sample document/ }, slow);

it("moves on once the sample is added, and offers it again after Back", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={createDemoClient()}>
        <DemoGuideProvider>
          <WorkspaceView />
        </DemoGuideProvider>
      </ApiClientProvider>
    </QueryClientProvider>,
  );
  await screen.findByText("2 total", {}, slow);
  fireEvent.click(await screen.findByRole("button", { name: "Start tour" }, slow));

  // Twice: the sample must be addable again after going back.
  for (let round = 0; round < 2; round++) {
    expect(screen.getByText("1 · Add a document")).toBeInTheDocument();
    fireEvent.click(await sampleButton());
    await screen.findByText("2 · Explore your documents", {}, slow);
    await screen.findByText("3 total", {}, slow);
    expect(screen.queryByRole("button", { name: /^Add sample document/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await sampleButton();
    await waitFor(() => expect(screen.getByText("2 total")).toBeInTheDocument(), slow);
  }
}, 20_000);
