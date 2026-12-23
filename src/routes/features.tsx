import { createFileRoute, Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Check, FileText, GitCompareArrows, MessagesSquare } from "lucide-react";
import { useState } from "react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/features")({
  head: () => pageHead("Features", "Ask AI with cited answers, structured summaries, and side-by-side document comparison."),
  component: Features,
});

// One card per capability, describing what the product does today.
const FEATURES = [
  {
    icon: MessagesSquare,
    title: "Ask AI",
    tag: "RAG · Answer",
    text: "Ask questions in plain language and get answers written only from your documents, citing the file and page for every point.",
    points: ["Search by meaning and keywords", "All documents or one collection", "Chat history you can reopen"],
  },
  {
    icon: FileText,
    title: "Summary",
    tag: "Analyze · Summarize",
    text: "Turn a long document into a structured summary: key points, people and organisations, dates and figures, obligations and risks.",
    points: ["Workspace files or one-off uploads", "Your review before it's final", "Download as PDF or Word"],
  },
  {
    icon: GitCompareArrows,
    title: "Compare",
    tag: "Compare · Contrast",
    text: "Put 2 to 5 documents side by side to see what they share, how they differ aspect by aspect, and what only one of them covers.",
    points: ["Mix workspace files and uploads", "Optional focus, e.g. pricing", "Review, then PDF or Word report"],
  },
];

function Features() {
  const [i, setI] = useState(0);
  const f = FEATURES[i] ?? FEATURES[0]!;

  return (
    <PageFrame index="02" eyebrow="Features">
      <div className="grid h-full phone:h-auto grid-rows-[auto_minmax(0,1fr)] gap-[2.5vh] lg:grid-cols-[0.9fr_1.4fr] lg:grid-rows-1 lg:gap-10">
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
                <ul className="mt-[2vh] space-y-[1vh]">
                  {f.points.map((point) => (
                    <li key={point} className="flex items-center gap-2 text-[clamp(0.78rem,1.7vh,0.95rem)]">
                      <Check className="h-4 w-4 shrink-0 text-primary" /> {point}
                    </li>
                  ))}
                </ul>
                <Link to="/docs" className="mt-[2vh] inline-flex items-center gap-1.5 text-xs text-primary transition-colors hover:text-foreground">
                  For developers: API reference <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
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

        <div className="flex items-end justify-between gap-3 lg:hidden">
          <h1 className="font-display text-[clamp(1.5rem,4vh,2.2rem)] font-extralight">
            Three capabilities, <span className="text-gradient">one mind.</span>
          </h1>
          <Link to="/docs" className="inline-flex shrink-0 items-center gap-1 pb-1 phone:py-2.5 text-xs text-primary">API <ArrowUpRight className="h-3.5 w-3.5" /></Link>
        </div>

        <div className="grid min-h-0 grid-cols-1 gap-[clamp(0.5rem,1.4vh,1rem)] sm:grid-cols-3">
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
                className={`group relative flex min-h-0 flex-col justify-between overflow-hidden rounded-2xl border p-[clamp(0.75rem,2vh,1.25rem)] text-left transition-colors ${active ? "glow-border bg-primary/[0.07]" : "border-border bg-card hover:border-primary/30"}`}
              >
                {/* Large ringed icon fills the card's open space (same motif as the detail panel). */}
                <div className="flex min-h-0 flex-1 items-center justify-center py-2" aria-hidden="true">
                  <div className="relative aspect-square h-[clamp(4.5rem,18vh,9rem)] max-h-full">
                    <div className={`absolute inset-0 rounded-full border transition-colors ${active ? "border-primary/40" : "border-border group-hover:border-primary/30"}`} />
                    <div className={`absolute inset-[16%] rounded-full border transition-colors ${active ? "border-primary/50 [animation:drift_8s_ease-in-out_infinite]" : "border-border/70 group-hover:border-primary/30"}`} />
                    <div className={`absolute inset-[32%] flex items-center justify-center rounded-full transition-all ${active ? "bg-primary/15 shadow-[0_0_40px_6px_var(--glow)]" : "bg-primary/5 group-hover:bg-primary/10"}`}>
                      <item.icon className={`h-3/5 w-3/5 transition-colors ${active ? "text-primary" : "text-muted-foreground group-hover:text-primary"}`} strokeWidth={1.3} />
                    </div>
                  </div>
                </div>
                <div className="mt-2 shrink-0">
                  <div className="font-display text-[clamp(0.95rem,2.4vh,1.3rem)] leading-snug">{item.title}</div>
                  <p className={`mt-1 text-[clamp(0.7rem,1.5vh,0.85rem)] leading-snug text-muted-foreground ${active ? "" : "max-sm:line-clamp-2"}`}>{item.text}</p>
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
