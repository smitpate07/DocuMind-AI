import { createFileRoute } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { BookOpenText, Brain, Cpu, FileText, MessagesSquare, ScanText, Search } from "lucide-react";
import { useState } from "react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/features")({
  head: () => pageHead("Features", "Processing, understanding, extraction, semantic search, summarization and question answering."),
  component: Features,
});

const FEATURES = [
  { icon: Cpu, title: "Intelligent Processing", text: "Ingests PDFs, Word files and text, normalising layout, tables and scanned pages into clean, structured content.", tag: "Ingest" },
  { icon: Brain, title: "Document Understanding", text: "Recognises sections, clauses, entities and intent, so the system knows what each part of a document is for.", tag: "Comprehend" },
  { icon: ScanText, title: "Information Extraction", text: "Pulls dates, amounts, parties and key terms into structured fields you can review and export.", tag: "Extract" },
  { icon: Search, title: "Semantic Search", text: "Search by meaning across your entire library and land on the exact passage, not just the file.", tag: "Find" },
  { icon: FileText, title: "Summarization", text: "Concise briefs of long documents, tuned for executives, analysts or legal reviewers.", tag: "Condense" },
  { icon: BookOpenText, title: "Knowledge Retrieval", text: "Connects related facts across many documents into one coherent, sourced view.", tag: "Connect" },
  { icon: MessagesSquare, title: "Contextual Q&A", text: "Ask follow-up questions in natural language and get answers grounded in citations.", tag: "Answer" },
];

function Features() {
  const [i, setI] = useState(0);
  const f = FEATURES[i] ?? FEATURES[0]!;

  return (
    <PageFrame index="03" eyebrow="Features">
      <div className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-[2.5vh] lg:grid-cols-[0.9fr_1.4fr] lg:grid-rows-1 lg:gap-10">
        <div className="glass relative hidden min-h-0 overflow-hidden rounded-3xl p-[clamp(1.25rem,4vh,2.75rem)] lg:flex lg:flex-col">
          <AnimatePresence mode="wait">
            <motion.div
              key={i}
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.4 }}
              className="flex h-full flex-col justify-between"
            >
              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary">{String(i + 1).padStart(2, "0")} / {f.tag}</span>
                <h1 className="mt-[2vh] font-display text-[clamp(1.6rem,4.6vh,3rem)] font-extralight leading-tight">{f.title}</h1>
                <p className="mt-[2vh] text-[clamp(0.85rem,1.9vh,1.05rem)] leading-relaxed text-muted-foreground">{f.text}</p>
              </div>
              <div className="relative mx-auto aspect-square w-[min(60%,28vh)]">
                <div className="absolute inset-0 rounded-full border border-primary/20" />
                <div className="absolute inset-[15%] rounded-full border border-primary/30 [animation:drift_8s_ease-in-out_infinite]" />
                <div className="absolute inset-[32%] flex items-center justify-center rounded-full bg-primary/10 shadow-[0_0_60px_10px_var(--glow)]">
                  <f.icon className="h-1/2 w-1/2 text-primary" strokeWidth={1.1} />
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>

        <h1 className="font-display text-[clamp(1.5rem,4vh,2.2rem)] font-extralight lg:hidden">
          Seven capabilities, <span className="text-gradient">one mind.</span>
        </h1>

        <div className="grid min-h-0 grid-cols-2 gap-[clamp(0.5rem,1.4vh,1rem)] sm:grid-cols-3 lg:grid-cols-4 lg:grid-rows-2">
          {FEATURES.map((item, idx) => {
            const active = idx === i;
            return (
              <motion.button
                key={item.title}
                type="button"
                onClick={() => setI(idx)}
                onMouseEnter={() => setI(idx)}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 + idx * 0.05, duration: 0.5 }}
                whileHover={{ y: -4 }}
                aria-pressed={active}
                className={`group relative flex min-h-0 flex-col justify-between overflow-hidden rounded-2xl border p-[clamp(0.75rem,2vh,1.25rem)] text-left transition-colors ${active ? "glow-border bg-primary/[0.07]" : "border-border bg-card hover:border-primary/30"} ${idx === 0 ? "lg:row-span-2" : ""}`}
              >
                <item.icon className={`h-[clamp(1.1rem,2.8vh,1.5rem)] w-[clamp(1.1rem,2.8vh,1.5rem)] transition-colors ${active ? "text-primary" : "text-muted-foreground group-hover:text-primary"}`} strokeWidth={1.4} />
                <div className="mt-2">
                  <div className="font-display text-[clamp(0.8rem,1.9vh,1rem)] leading-snug">{item.title}</div>
                  <p className={`mt-1 line-clamp-3 text-[clamp(0.68rem,1.45vh,0.8rem)] leading-snug text-muted-foreground lg:hidden ${active ? "" : "max-sm:hidden"}`}>{item.text}</p>
                  <div className="mt-1 hidden font-mono text-[10px] uppercase tracking-[0.2em] text-primary/70 lg:block">{item.tag}</div>
                </div>
              </motion.button>
            );
          })}
        </div>
      </div>
    </PageFrame>
  );
}
