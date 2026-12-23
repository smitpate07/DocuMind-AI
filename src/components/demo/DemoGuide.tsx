// Guidance for the public /demo: numbered inline hints in each panel and a step-by-step tour that highlights
// each area. Only DemoPage mounts DemoGuideProvider, so in the signed-in workspace useDemoGuide() is null and
// DemoHint renders nothing. Every visit starts fresh: the tour opens on its own and hidden tips come back, matching
// the demo data, which also resets on each visit.
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

export type DemoTourTarget = "upload" | "documents" | "ask" | "insights" | "signup";
export type DemoTourStep = {
  title: string;
  body: ReactNode;
  /** Element marked data-tour="<target>"; none centres the card on screen. */
  target?: DemoTourTarget;
  /** Panel to show first (on small screens only one panel is visible at a time). */
  tab?: "docs" | "ask" | "insights";
  insightsView?: "analyze" | "compare" | "reviews";
};

const DEMO_TOUR: DemoTourStep[] = [
  {
    title: "Welcome to the DocuMind demo",
    body: "Everything here runs on three sample documents with AI answers prepared in advance. Nothing is uploaded or saved, and reloading the page starts fresh. This tour takes about a minute.",
  },
  {
    target: "upload",
    tab: "docs",
    title: "1 · Add a document",
    body: "Click “Add sample document”. The file is processed like a real upload (a few seconds) and then appears in Explore Documents. Your own files can't be uploaded in the demo.",
  },
  {
    target: "documents",
    tab: "docs",
    title: "2 · Explore your documents",
    body: "Two sample contracts are grouped in a collection, and the sample you add appears here too. Search by name, or click ⋯ on a file to open the original, add it to a collection or delete it.",
  },
  {
    target: "ask",
    tab: "ask",
    title: "3 · Ask AI",
    body: (
      <>
        Click a sample question, or type your own (the demo answers its prepared questions). Answers cite the file and page: <span className="phone:hidden">hover</span><span className="hidden phone:inline">tap</span> a citation to see the passage. <span className="phone:hidden">“Search in”</span><span className="hidden phone:inline">The document menu</span> limits answers to one collection, and History reopens past chats.
      </>
    ),
  },
  {
    target: "insights",
    tab: "insights",
    insightsView: "analyze",
    title: "4 · Analyse a document",
    body: "Choose a document and click “Analyse document”. A few seconds later you get a summary, key points, figures, obligations and risks, sent to Reviews.",
  },
  {
    target: "insights",
    tab: "insights",
    insightsView: "compare",
    title: "5 · Compare documents",
    body: "Tick two documents and click Compare. Prepared pairs: the 2025 and 2026 Brightline agreements, or the 2026 agreement with the Halcyon data policy (add that sample first).",
  },
  {
    target: "insights",
    tab: "insights",
    insightsView: "reviews",
    title: "6 · Review and export",
    body: "Each analysis or comparison lands here. Open it, then Approve, Request changes or Reject. Approved results download as PDF or Word reports.",
  },
  {
    target: "signup",
    title: "Ready for your own files?",
    body: "Sign up and add your own AI key to do all of this with your documents.",
  },
];

type DemoGuide = {
  step: DemoTourStep | null;
  /** The visitor did what this step asked: move on, if the tour is still on it. */
  completeStep: (target: DemoTourTarget) => void;
  isHintHidden: (id: string) => boolean;
  hideHint: (id: string) => void;
};

const DemoGuideContext = createContext<DemoGuide | null>(null);

/** Null outside the demo. */
export function useDemoGuide() {
  return useContext(DemoGuideContext);
}

export function DemoGuideProvider({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState<number | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);

  // Every visit: start once the workspace has laid out, so the first highlight lands in the right place.
  useEffect(() => {
    const timer = setTimeout(() => setIndex(0), 700);
    return () => clearTimeout(timer);
  }, []);

  const close = useCallback(() => setIndex(null), []);

  const guide = useMemo<DemoGuide>(
    () => ({
      step: index === null ? null : DEMO_TOUR[index] ?? null,
      completeStep: (target) => setIndex((i) => (i !== null && DEMO_TOUR[i]?.target === target ? i + 1 : i)),
      isHintHidden: (id) => hidden.includes(id),
      hideHint: (id) => setHidden((current) => (current.includes(id) ? current : [...current, id])),
    }),
    [index, hidden],
  );

  return (
    <DemoGuideContext.Provider value={guide}>
      {children}
      <AnimatePresence>
        {index !== null && (
          <TourOverlay
            key="demo-tour"
            index={index}
            onBack={() => setIndex((i) => (i ? i - 1 : 0))}
            onNext={() => (index >= DEMO_TOUR.length - 1 ? close() : setIndex(index + 1))}
            onClose={close}
          />
        )}
      </AnimatePresence>
    </DemoGuideContext.Provider>
  );
}

/** A numbered "click here, this happens" line inside a panel. Renders only in the demo, until dismissed. */
export function DemoHint({ id, n, children, className = "" }: { id: string; n: number; children: ReactNode; className?: string }) {
  const guide = useDemoGuide();
  if (!guide || guide.isHintHidden(id)) return null;
  return (
    <div className={`flex shrink-0 items-start gap-2 rounded-lg border border-chart-5/30 bg-chart-5/5 px-2 py-1.5 text-[10px] leading-snug text-muted-foreground ${className}`}>
      <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-chart-5/20 font-mono text-[9px] text-chart-5">{n}</span>
      <span className="min-w-0 flex-1">{children}</span>
      <button type="button" aria-label="Hide this tip" onClick={() => guide.hideHint(id)} className="shrink-0 text-muted-foreground/70 transition-colors hover:text-foreground phone:-m-2 phone:p-2.5">
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

const PAD = 6; // space between the highlighted element and its outline
const CARD_W = 320;
const GAP = 12;
const CARD_ROOM = 240; // height to keep free for the card
const PHONE = "(width < 640px), ((height < 500px) and (width < 1024px))"; // same as the phone: variant in styles.css

function TourOverlay({ index, onBack, onNext, onClose }: { index: number; onBack: () => void; onNext: () => void; onClose: () => void }) {
  const step = DEMO_TOUR[index]!;
  const last = index === DEMO_TOUR.length - 1;
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });

  // Measure the target after the panel switch for this step has rendered, and keep following it.
  useLayoutEffect(() => {
    if (!step.target) {
      setRect(null);
      return;
    }
    let frame = 0;
    const measure = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
      const r = el?.getBoundingClientRect();
      setRect(r && r.width > 0 && r.height > 0 ? r : null);
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    // On phones the panel scrolls, so the target can start out of view.
    const reveal = setTimeout(() => {
      if (window.matchMedia?.(PHONE).matches) document.querySelector(`[data-tour="${step.target}"]`)?.scrollIntoView?.({ block: "nearest" });
    }, 80);
    window.addEventListener("scroll", measure, true);
    frame = requestAnimationFrame(() => (frame = requestAnimationFrame(measure)));
    // The panel switch for this step renders in an effect after this one; measure again once it has.
    const settle = setTimeout(measure, 160);
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    // The panels stay usable during the tour, so the target can change size (e.g. once the sample is added).
    const target = document.querySelector(`[data-tour="${step.target}"]`);
    if (target) observer.observe(target);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      clearTimeout(reveal);
      window.removeEventListener("scroll", measure, true);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [step.target, index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Leave keys to whatever is using them: a menu or dialog that handled Escape, a field being typed in.
      if (e.defaultPrevented) return;
      if (e.key !== "Escape" && e.target instanceof Element && e.target.closest("input, textarea, select, [role=menu]")) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") onNext();
      else if (e.key === "ArrowLeft" && index > 0) onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, onBack, onNext, onClose]);

  // Card beside the target when it fits (wide panels), else below or above it; centred with no target.
  const cardW = Math.min(CARD_W, viewport.w - 24);
  let style: { left: number; top?: number; bottom?: number };
  if (!rect) {
    style = { left: (viewport.w - cardW) / 2, top: viewport.h * 0.32 };
  } else if (rect.right + GAP + cardW + 12 <= viewport.w && rect.height > 200) {
    style = { left: rect.right + GAP, top: Math.min(Math.max(rect.top, 12), viewport.h - 260) };
  } else if (rect.left - GAP - cardW >= 12 && rect.height > 200) {
    style = { left: rect.left - GAP - cardW, top: Math.min(Math.max(rect.top, 12), viewport.h - 260) };
  } else {
    const left = Math.min(Math.max(rect.left + rect.width / 2 - cardW / 2, 12), viewport.w - cardW - 12);
    if (rect.bottom + CARD_ROOM < viewport.h) style = { left, top: rect.bottom + GAP };
    else if (rect.top >= CARD_ROOM) style = { left, bottom: viewport.h - rect.top + GAP };
    // Target nearly fills the screen (phones): sit over its bottom edge rather than off the top of the screen.
    else style = { left, bottom: 12 };
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      // Below menus and dialogs (z-50), so ones opened from a highlighted panel are not dimmed or covered.
      className="pointer-events-none fixed inset-0 z-40"
      role="dialog"
      aria-modal={!step.target}
      aria-label="Demo tour"
    >
      {/* Click shield for the welcome card only: every other step asks the visitor to click in the page. */}
      {!step.target && <div data-testid="tour-shield" className="pointer-events-auto absolute inset-0" />}
      {rect ? (
        <motion.div
          className="pointer-events-none absolute rounded-2xl ring-2 ring-primary/80"
          initial={false}
          animate={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          style={{ boxShadow: "0 0 0 9999px rgba(3, 6, 15, 0.7), 0 0 40px -4px var(--glow)" }}
        />
      ) : (
        <div className="absolute inset-0 bg-[rgba(3,6,15,0.7)]" />
      )}
      <motion.div
        key={index}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="glow-border pointer-events-auto absolute rounded-2xl bg-background/95 p-4 shadow-2xl backdrop-blur-xl"
        style={{ ...style, width: cardW }}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-chart-5">
            {index === 0 ? "Demo tour" : `Step ${index} of ${DEMO_TOUR.length - 1}`}
          </p>
          <button type="button" onClick={onClose} aria-label="Close tour" className="text-muted-foreground transition-colors hover:text-foreground phone:-m-2.5 phone:p-2.5">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <h2 className="mt-1.5 font-display text-sm">{step.title}</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{step.body}</p>
        <div className="mt-3 flex items-center justify-between gap-2">
          <button type="button" onClick={onClose} className="phone:py-2.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground">
            {index === 0 ? "Skip" : "End tour"}
          </button>
          <div className="flex gap-2">
            {index > 0 && (
              <button type="button" onClick={onBack} className="rounded-full border border-border px-3 py-1 phone:px-4 phone:py-2.5 text-[11px] transition-colors hover:border-primary/40">
                Back
              </button>
            )}
            <button type="button" onClick={onNext} autoFocus className="rounded-full bg-primary px-3 py-1 phone:px-4 phone:py-2.5 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90">
              {index === 0 ? "Start tour" : last ? "Finish" : "Next"}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
