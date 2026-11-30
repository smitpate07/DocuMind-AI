import { createFileRoute, Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Cpu, MessageCircleQuestion, ScanSearch, Sparkles, Upload } from "lucide-react";
import { useState } from "react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/how-it-works")({
  head: () => pageHead("How It Works", "From upload to intelligent answers in five steps."),
  component: HowItWorks,
});

const STEPS = [
  { icon: Upload, title: "Upload Documents", text: "Drop in PDFs, Word files or plain text — one file or an entire archive." },
  { icon: Cpu, title: "AI Processes", text: "Layout, tables and text are parsed and broken into meaningful, indexed segments." },
  { icon: ScanSearch, title: "Extract & Understand", text: "Entities, facts and relationships are identified and linked across documents." },
  { icon: MessageCircleQuestion, title: "Ask Questions", text: "Ask anything in natural language, exactly as you would ask a colleague." },
  { icon: Sparkles, title: "Intelligent Answers", text: "Receive precise answers with citations pointing to the source passages." },
];

function HowItWorks() {
  const [step, setStep] = useState(0);
  const s = STEPS[step] ?? STEPS[0]!;
  const progress = step / (STEPS.length - 1);

  return (
    <PageFrame index="04" eyebrow="How It Works">
      <div className="flex h-full flex-col justify-between gap-[3vh]">
        <h1 className="font-display text-[clamp(1.6rem,5vh,3.5rem)] font-extralight leading-tight tracking-tight">
          From file to <span className="text-gradient font-light">insight</span>, in five moves.
        </h1>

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
                      className={`relative flex h-[clamp(2.75rem,9vh,5rem)] w-[clamp(2.75rem,9vh,5rem)] items-center justify-center rounded-full border bg-background transition-colors ${done ? "border-primary/70 text-primary shadow-[0_0_30px_-4px_var(--glow)]" : "border-border text-muted-foreground group-hover:border-primary/40"}`}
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

        <div className="glass grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-3xl p-[clamp(1rem,3.5vh,2.25rem)]">
          <AnimatePresence mode="wait">
            <motion.div key={step} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.35 }} className="min-w-0">
              <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary">Step {step + 1} of {STEPS.length}</span>
              <h2 className="mt-2 font-display text-[clamp(1.1rem,3vh,1.9rem)] font-light">{s.title}</h2>
              <p className="mt-1.5 max-w-xl text-[clamp(0.8rem,1.8vh,1rem)] text-muted-foreground">{s.text}</p>
            </motion.div>
          </AnimatePresence>
          <div className="flex shrink-0 items-center gap-2">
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
