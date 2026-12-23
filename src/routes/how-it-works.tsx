import { createFileRoute, Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  ClipboardCheck,
  Columns2,
  Cpu,
  FileDown,
  FileSearch,
  GitCompareArrows,
  ListChecks,
  MessageCircleQuestion,
  ScanSearch,
  Sparkles,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/how-it-works")({
  head: () => pageHead("How It Works", "How DocuMind AI answers questions, analyses documents and compares them."),
  component: HowItWorks,
});

// Three workflows, each described as it actually works in the product.
const FLOWS = {
  ask: {
    label: "Ask AI",
    heading: <>From file to <span className="text-gradient font-light">cited answer</span>, in five moves.</>,
    steps: [
      { icon: Upload, title: "Upload Documents", text: "Add PDFs, Word files or plain text. Files uploaded together are grouped into a collection; each file is still handled on its own." },
      { icon: Cpu, title: "Index", text: "Text is read page by page and split into overlapping passages. Each passage gets a meaning vector and a keyword index, tagged with its file and page." },
      { icon: MessageCircleQuestion, title: "Ask Questions", text: "Ask in natural language, across all documents or within one collection. Follow-up questions are rewritten so they make sense on their own." },
      { icon: ScanSearch, title: "Find Passages", text: "Hybrid search ranks passages by meaning and by keywords, then merges both lists to pick the most relevant ones." },
      { icon: Sparkles, title: "Cited Answer", text: "The answer is written only from those passages, and every point cites the file and page. Answers without valid citations are flagged." },
    ],
  },
  analyze: {
    label: "Analyze",
    heading: <>From long document to <span className="text-gradient font-light">reviewed summary</span>.</>,
    steps: [
      { icon: FileSearch, title: "Choose a Document", text: "Pick a workspace document, or upload a file just for analysis: it is read but not indexed, and deleted automatically after 7 days." },
      { icon: BookOpenCheck, title: "Read in Full", text: "The whole text is read with page markers. Very long documents are first condensed section by section so nothing is skipped. Optionally add a focus, such as payment terms." },
      { icon: ListChecks, title: "Structured Analysis", text: "You get a summary, key points, people and organisations, dates and figures, obligations, risks and open questions, with page references." },
      { icon: ClipboardCheck, title: "Human Review", text: "Approve it, reject it, or request changes: the AI produces a revised version using your notes." },
      { icon: FileDown, title: "Report", text: "Approved analyses download as PDF or Word reports." },
    ],
  },
  compare: {
    label: "Compare",
    heading: <>Two to five documents, <span className="text-gradient font-light">side by side</span>.</>,
    steps: [
      { icon: Columns2, title: "Pick Documents", text: "Choose 2 to 5 documents: workspace documents, uploads for analysis, or a mix. Optionally add a focus, such as pricing or termination terms." },
      { icon: BookOpenCheck, title: "Read Side by Side", text: "Each document's text is read in full and labelled D1 to D5, so every finding can be traced to its source." },
      { icon: GitCompareArrows, title: "Compare", text: "You get an overview, what the documents share, the differences aspect by aspect, and points that only one document covers." },
      { icon: ClipboardCheck, title: "Human Review", text: "Approve, reject or request changes, exactly as with an analysis." },
      { icon: FileDown, title: "Report", text: "Approved comparisons download as PDF or Word reports." },
    ],
  },
} as const;
type FlowKey = keyof typeof FLOWS;

function HowItWorks() {
  const [flow, setFlow] = useState<FlowKey>("ask");
  const [step, setStep] = useState(0);
  const STEPS = FLOWS[flow].steps;
  const s = STEPS[step] ?? STEPS[0]!;
  const progress = step / (STEPS.length - 1);

  return (
    <PageFrame index="03" eyebrow="How It Works">
      <div className="flex h-full flex-col justify-between gap-[3vh] phone:h-auto phone:gap-8">
        <div className="flex flex-col gap-[1.6vh]">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Workflow">
            {(Object.keys(FLOWS) as FlowKey[]).map((key) => (
              <button
                key={key}
                role="tab"
                aria-selected={flow === key}
                onClick={() => { setFlow(key); setStep(0); }}
                className={`rounded-full border px-4 py-1.5 text-xs transition-colors phone:py-2.5 ${flow === key ? "glow-border bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"}`}
              >
                {FLOWS[key].label}
              </button>
            ))}
          </div>
          <h1 className="font-display text-[clamp(1.6rem,5vh,3.5rem)] font-extralight leading-tight tracking-tight">{FLOWS[flow].heading}</h1>
        </div>

        <div className="relative">
          <svg className="absolute left-[10%] right-[10%] top-1/2 h-2 w-[80%] -translate-y-1/2 overflow-visible" preserveAspectRatio="none" viewBox="0 0 100 2" aria-hidden="true">
            <line x1="0" y1="1" x2="100" y2="1" stroke="var(--border)" strokeWidth="0.3" vectorEffect="non-scaling-stroke" />
            <line x1="0" y1="1" x2="100" y2="1" stroke="var(--primary)" strokeOpacity="0.5" strokeWidth="1" strokeDasharray="4 6" vectorEffect="non-scaling-stroke" className="[animation:dash_1.5s_linear_infinite]" />
            <motion.line x1="0" y1="1" x2="100" y2="1" stroke="var(--primary)" strokeWidth="2" vectorEffect="non-scaling-stroke" initial={false} animate={{ pathLength: progress }} transition={{ duration: 0.6 }} />
          </svg>
          <ol className="relative grid grid-cols-5">
            {STEPS.map((st, i) => {
              const done = i <= step;
              return (
                <li key={st.title} className="flex justify-center">
                  <button type="button" onClick={() => setStep(i)} className="group flex flex-col items-center gap-3" aria-current={i === step ? "step" : undefined}>
                    <motion.span
                      animate={{ scale: i === step ? 1.12 : 1 }}
                      className={`relative flex h-[clamp(2.75rem,9vh,5rem)] w-[clamp(2.75rem,9vh,5rem)] phone:h-13 phone:w-13 items-center justify-center rounded-full border bg-background transition-colors ${done ? "border-primary/70 text-primary shadow-[0_0_30px_-4px_var(--glow)]" : "border-border text-muted-foreground group-hover:border-primary/40"}`}
                    >
                      <st.icon className="h-[40%] w-[40%]" strokeWidth={1.4} />
                      {i === step && <span className="absolute inset-0 animate-ping rounded-full border border-primary/40" />}
                    </motion.span>
                    <span className={`hidden max-w-28 text-center text-[clamp(0.7rem,1.6vh,0.85rem)] sm:block ${done ? "text-foreground" : "text-muted-foreground"}`}>{st.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="glass grid grid-cols-[minmax(0,1fr)_auto] max-sm:grid-cols-1 items-center gap-4 rounded-3xl p-[clamp(1rem,3.5vh,2.25rem)]">
          <AnimatePresence mode="wait">
            <motion.div key={`${flow}-${step}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.35 }} className="min-w-0">
              <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary">Step {step + 1} of {STEPS.length}</span>
              <h2 className="mt-2 font-display text-[clamp(1.1rem,3vh,1.9rem)] font-light">{s.title}</h2>
              <p className="mt-1.5 max-w-xl text-[clamp(0.8rem,1.8vh,1rem)] text-muted-foreground">{s.text}</p>
            </motion.div>
          </AnimatePresence>
          <div className="flex shrink-0 items-center gap-2 max-sm:justify-between">
            <button type="button" aria-label="Previous step" disabled={step === 0} onClick={() => setStep((v) => Math.max(0, v - 1))} className="flex h-11 w-11 items-center justify-center rounded-full border border-border transition-colors hover:border-primary/50 disabled:opacity-30">
              <ArrowLeft className="h-4 w-4" />
            </button>
            {step < STEPS.length - 1 ? (
              <button type="button" aria-label="Next step" onClick={() => setStep((v) => Math.min(STEPS.length - 1, v + 1))} className="glow-border flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 transition-colors hover:bg-primary/20">
                <ArrowRight className="h-4 w-4 text-primary" />
              </button>
            ) : (
              <Link to="/workspace" className="glow-border rounded-full bg-primary/10 px-5 py-3 text-sm text-foreground hover:bg-primary/20">Try it</Link>
            )}
          </div>
        </div>
      </div>
    </PageFrame>
  );
}
