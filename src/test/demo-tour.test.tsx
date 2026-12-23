import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DemoGuideProvider } from "@/components/demo/DemoGuide";

// jsdom does no hit-testing, so these check what decides it: whether the overlay takes pointer events and
// whether a click shield is present.
describe("Demo tour", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    render(
      <DemoGuideProvider>
        <div data-tour="upload">
          <input aria-label="Question" />
        </div>
      </DemoGuideProvider>,
    );
    act(() => void vi.advanceTimersByTime(1000));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("blocks the page only on the welcome card", () => {
    expect(screen.getByTestId("tour-shield")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Start tour" }));

    expect(screen.getByText("1 · Add a document")).toBeInTheDocument();
    expect(screen.queryByTestId("tour-shield")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Demo tour" })).toHaveClass("pointer-events-none");
    expect(
      screen.getByRole("button", { name: "Next" }).closest(".pointer-events-auto"),
    ).not.toBeNull();
  });

  it("ignores arrow keys typed into a field, but still uses them elsewhere", () => {
    fireEvent.click(screen.getByRole("button", { name: "Start tour" }));

    fireEvent.keyDown(screen.getByLabelText("Question"), { key: "ArrowRight" });
    expect(screen.getByText("1 · Add a document")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByText("2 · Explore your documents")).toBeInTheDocument();
  });

  it("keeps the card on screen when the highlighted panel fills a phone screen", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 12, top: 134, right: 378, bottom: 834, width: 366, height: 700 } as DOMRect);

    fireEvent.click(screen.getByRole("button", { name: "Start tour" }));
    act(() => void vi.advanceTimersByTime(500));

    const card = screen.getByRole("button", { name: "Next" }).closest<HTMLElement>(".pointer-events-auto")!;
    expect(card.style.bottom).toBe("12px");
    vi.restoreAllMocks();
  });
});
