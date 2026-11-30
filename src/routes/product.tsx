import { createFileRoute, Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Brain, FileSearch, Layers, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/product")({
  head: () => pageHead("Product", "Meet DocuMind AI, the document intelligence layer that reads, understands and answers."),
  component: Product,
});

const TABS = [
  {
    id: "overview",
    label: "Overview",
    icon: Layers,
    title: "One intelligence layer for every document.",
    body: "DocuMind AI reads contracts, reports, research and records the way an expert would — then makes everything inside them searchable and answerable in plain language.",
    stats: [["PDF · DOCX · TXT", "Formats"], ["Seconds", "Time to answer"], ["Cited", "Every response"]],
  },
  {
    id: "understanding",
    label: "Understanding",
    icon: Brain,
    title: "Context, not keywords.",
    body: "Models trained for long-form documents grasp structure, tables, clauses and intent, so answers reflect what a document actually means.",
    stats: [["Tables", "Parsed"], ["Sections", "Mapped"], ["Entities", "Linked"]],
  },
  {
    id: "retrieval",
    label: "Retrieval",
    icon: FileSearch,
    title: "Find the paragraph that matters.",
    body: "Semantic search spans your whole library and returns the exact passage, with the source a click away.",
    stats: [["Semantic", "Search"], ["Cross-doc", "Answers"], ["Source", "Linked"]],
  },
  {
    id: "trust",
    label: "Trust",
    icon: ShieldCheck,
    title: "Built for enterprise scrutiny.",
    body: "Every answer is grounded in your documents and traceable to its source, designed for teams with real compliance obligations.",
    stats: [["Grounded", "Answers"], ["Private", "By design"], ["Auditable", "Trail"]],
  },
] as const;

function Product() {
  const [active, setActive] = useState<string>(TABS[0].id);
  const tab = TABS.find((t) => t.id === active) ?? TABS[0];

  return (
    <PageFrame index="02" eyebrow="Product">
      <div className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-[3vh] lg:grid-cols-[1fr_1.15fr] lg:grid-rows-1 lg:items-center lg:gap-16">
        <div className="flex flex-col gap-[2.5vh]">
          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.1 }}
            className="font-display text-[clamp(1.8rem,6vh,4.5rem)] font-extralight leading-[1.02] tracking-tight"
          >
            Documents that <span className="text-gradient font-light">answer back.</span>
          </motion.h1>
          <p className="max-w-md text-[clamp(0.85rem,1.9vh,1.05rem)] leading-relaxed text-muted-foreground">
            DocuMind AI turns static files into a living knowledge base your whole team can question.
          </p>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Product capabilities">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={active === t.id}
                onClick={() => setActive(t.id)}
                className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs transition-all ${active === t.id ? "glow-border bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
              >
                <t.icon className="h-3.5 w-3.5 text-primary" /> {t.label}
              </button>
            ))}
          </div>
          <Link to="/features" className="group hidden w-fit items-center gap-2 text-sm text-primary sm:inline-flex">
            Explore features <ArrowUpRight className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </Link>
        </div>

        <div className="glass relative min-h-0 overflow-hidden rounded-3xl p-[clamp(1.25rem,4vh,3rem)]">
          <div aria-hidden="true" className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
          <AnimatePresence mode="wait">
            <motion.div
              key={tab.id}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.45 }}
              className="relative flex h-full flex-col justify-between gap-[3vh]"
            >
              <div className="flex flex-col gap-[2vh]">
                <tab.icon className="h-[clamp(1.5rem,4vh,2.25rem)] w-[clamp(1.5rem,4vh,2.25rem)] text-primary" strokeWidth={1.2} />
                <h2 className="font-display text-[clamp(1.2rem,3.6vh,2.25rem)] font-light leading-tight">{tab.title}</h2>
                <p className="max-w-lg text-[clamp(0.8rem,1.8vh,1rem)] leading-relaxed text-muted-foreground">{tab.body}</p>
              </div>
              <div className="grid grid-cols-3 gap-3 border-t border-border pt-[2.5vh]">
                {tab.stats.map(([v, l]) => (
                  <div key={l}>
                    <div className="font-display text-[clamp(0.85rem,2.2vh,1.25rem)] text-foreground">{v}</div>
                    <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{l}</div>
                  </div>
                ))}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </PageFrame>
  );
}
