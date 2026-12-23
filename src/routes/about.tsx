import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowUpRight, Compass, Eye, Lock } from "lucide-react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/about")({
  head: () => pageHead("About", "The vision behind DocuMind AI: knowledge that is instantly accessible and always trustworthy."),
  component: About,
});

const PRINCIPLES = [
  { icon: Eye, title: "Clarity", text: "Answers should be as clear as the question — and always show where they came from." },
  { icon: Lock, title: "Trust", text: "Your documents remain yours. Intelligence should never come at the cost of privacy." },
  { icon: Compass, title: "Focus", text: "Less time searching, more time deciding. We remove friction between people and knowledge." },
];

function About() {
  return (
    <PageFrame index="06" eyebrow="About">
      <div className="grid h-full phone:h-auto grid-rows-[auto_minmax(0,1fr)] gap-[3vh] lg:grid-cols-[1.3fr_1fr] lg:grid-rows-1 lg:items-center lg:gap-16">
        <div className="flex flex-col gap-[3vh]">
          <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">Our vision</span>
          <motion.h1
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9 }}
            className="font-display text-[clamp(1.6rem,5.6vh,4rem)] font-extralight leading-[1.08] tracking-tight"
          >
            Every organisation already holds its best answers. <span className="text-gradient font-light">They're just buried in documents.</span>
          </motion.h1>
          <p className="max-w-xl text-[clamp(0.85rem,1.9vh,1.05rem)] leading-relaxed text-muted-foreground">
            DocuMind AI exists to unlock that knowledge — turning archives into an intelligence anyone on the team can use.
          </p>
          <Link to="/contact" className="phone:py-2.5 group inline-flex w-fit items-center gap-2 text-sm text-primary">
            Talk to us <ArrowUpRight className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </Link>
        </div>
        <div className="grid min-h-0 grid-cols-1 content-center gap-[1.6vh] max-lg:grid-cols-3 max-sm:grid-cols-1">
          {PRINCIPLES.map((p, i) => (
            <motion.div
              key={p.title}
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.3 + i * 0.12, duration: 0.6 }}
              className="glass group flex items-start gap-4 rounded-2xl p-[clamp(0.85rem,2.4vh,1.5rem)] transition-colors hover:border-primary/40"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
                <p.icon className="h-5 w-5 text-primary" strokeWidth={1.4} />
              </span>
              <div className="min-w-0">
                <div className="font-display text-[clamp(0.9rem,2.1vh,1.1rem)]">{p.title}</div>
                <p className="mt-1 text-[clamp(0.72rem,1.6vh,0.88rem)] leading-snug text-muted-foreground">{p.text}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </PageFrame>
  );
}
