import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowLeft, ArrowRight, ArrowUpRight, Code2, House, Info, Mail, Network, Sparkles, Workflow } from "lucide-react";
import { LogoMark } from "@/components/site/Logo";
import { ParticleBackground } from "@/components/site/ParticleBackground";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/welcome")({
  head: () => pageHead("Welcome", "Enter the DocuMind AI Document Intelligence Workspace or explore the product."),
  component: Welcome,
});

const EXPLORE = [
  { to: "/", label: "Home", icon: House },
  { to: "/features", label: "Features", icon: Sparkles },
  { to: "/how-it-works", label: "How It Works", icon: Workflow },
  { to: "/architecture", label: "Technical Architecture", icon: Network },
  { to: "/docs", label: "API Docs", icon: Code2 },
  { to: "/about", label: "About", icon: Info },
  { to: "/contact", label: "Contact", icon: Mail },
] as const;

function Welcome() {
  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      <ParticleBackground />

      <motion.header
        className="relative z-10 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8 lg:px-12"
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.15 }}
      >
        <Link to="/" className="phone:py-2 flex items-center gap-2.5" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="font-display text-sm font-medium tracking-wide">DocuMind <span className="text-primary">AI</span></span>
        </Link>
        <Link to="/" className="phone:py-2.5 group inline-flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-1" />
          <span className="max-sm:hidden">Back to</span> Home
        </Link>
      </motion.header>

      <main className="relative z-10 grid min-h-0 flex-1 items-center phone:items-start phone:overflow-y-auto phone:overflow-x-hidden px-5 py-[clamp(0.75rem,3vh,2rem)] sm:px-8 lg:px-12">
        <div className="mx-auto phone:my-auto grid w-full max-w-7xl items-center gap-[clamp(1.25rem,5vh,4rem)] lg:grid-cols-[1.25fr_0.75fr]">
          <motion.section
            initial={{ opacity: 0, y: 28, filter: "blur(8px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ duration: 0.85, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="max-w-3xl"
          >
            <div className="mb-[clamp(0.75rem,2vh,1.25rem)] flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.3em] text-primary">
              <span className="h-px w-8 bg-primary" /> Your intelligence space
            </div>
            <h1 className="font-display text-[clamp(2.5rem,9vh,6.5rem)] phone:text-[clamp(2.25rem,13vw,4rem)] font-extralight leading-[0.95] tracking-[-0.055em]">
              DocuMind <span className="text-primary">AI</span>
            </h1>
            <p className="mt-[clamp(0.75rem,2.5vh,1.5rem)] font-display text-[clamp(1rem,2.8vh,1.75rem)] font-light tracking-tight text-foreground/90">
              Document Intelligence Workspace
            </p>
            <p className="mt-3 max-w-lg text-[clamp(0.75rem,1.8vh,0.95rem)] leading-relaxed text-muted-foreground">
              Bring your documents into focus. Upload, explore and prepare to ask better questions—all in one considered space.
            </p>
            <Link
              to="/workspace"
              className="glow-border group mt-[clamp(1.25rem,4vh,2.5rem)] inline-flex items-center gap-5 rounded-full bg-primary/15 py-[clamp(0.7rem,1.8vh,1rem)] pl-[clamp(1.25rem,3vw,2rem)] pr-2 text-sm font-medium backdrop-blur-md transition-all duration-500 hover:bg-primary/25"
            >
              Launch Workspace
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform duration-500 group-hover:rotate-45">
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </Link>
          </motion.section>

          <motion.nav
            aria-label="Explore DocuMind AI"
            className="flex flex-col"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.8, delay: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.28em] text-chart-5">Continue exploring</p>
            {EXPLORE.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="group flex items-center gap-4 border-b border-foreground/15 py-[clamp(0.4rem,1.35vh,0.85rem)] phone:py-3 backdrop-blur-[2px]"
              >
                <item.icon className="h-4 w-4 shrink-0 text-primary/80 transition-colors group-hover:text-primary" strokeWidth={1.5} aria-hidden="true" />
                <span className="font-display text-[clamp(0.9rem,2.3vh,1.3rem)] font-light transition-all duration-500 group-hover:translate-x-2 group-hover:text-primary">
                  {item.label}
                </span>
                <ArrowRight className="ml-auto h-4 w-4 -translate-x-2 text-chart-5 opacity-0 transition-all duration-500 group-hover:translate-x-0 group-hover:opacity-100" />
              </Link>
            ))}
          </motion.nav>
        </div>
      </main>

      <footer className="relative z-10 flex h-10 shrink-0 items-center justify-between px-5 font-mono text-[9px] uppercase tracking-[0.25em] text-muted-foreground sm:px-8 lg:px-12">
        <span>Unlocking document intelligence</span>
        <span className="max-sm:hidden">Understand more. Search less.</span>
      </footer>
    </div>
  );
}
