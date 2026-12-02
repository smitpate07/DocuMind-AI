import { Link, useRouterState } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, X } from "lucide-react";
import { useEffect, useState } from "react";
import { LogoMark } from "./Logo";
import { NAV_ITEMS } from "./nav";
import { ParticleBackground } from "./ParticleBackground";

export function SiteHeader({ showBrand = true }: { showBrand?: boolean }) {
  const [open, setOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <header className="relative z-40 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8 lg:px-12">
        {showBrand ? (
          <Link to="/" className="group flex items-center gap-2.5" aria-label="DocuMind AI home">
            <LogoMark />
            <span className="font-display text-sm font-medium tracking-wide text-foreground">
              DocuMind <span className="text-primary">AI</span>
            </span>
          </Link>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-3">
          <Link
            to="/workspace"
            className="hidden rounded-full border border-border px-4 py-1.5 text-xs font-medium tracking-wide text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground sm:inline-flex"
          >
            Workspace
          </Link>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            className="glass group flex items-center gap-3 rounded-full py-1.5 pl-4 pr-1.5 text-xs font-medium uppercase tracking-[0.2em] text-foreground transition-colors hover:border-primary/40"
          >
            Menu
            <span className="flex h-7 w-7 flex-col items-center justify-center gap-1 rounded-full bg-primary/10">
              <span className="h-px w-3 bg-primary transition-all group-hover:w-3.5" />
              <span className="h-px w-3 bg-primary transition-all group-hover:w-2" />
            </span>
          </button>
        </div>
      </header>

      <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-50 isolate flex"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.35, delay: 0.1 } }}
            role="dialog"
            aria-modal="true"
            aria-label="Site navigation"
          >
            <motion.div
              className="absolute inset-0 overflow-hidden"
              initial={{ clipPath: "circle(0% at 95% 4%)" }}
              animate={{ clipPath: "circle(150% at 95% 4%)" }}
              exit={{ clipPath: "circle(0% at 95% 4%)" }}
              transition={{ duration: 0.7, ease: [0.76, 0, 0.24, 1] }}
            >
              <ParticleBackground />
            </motion.div>
            <div className="relative flex h-full w-full flex-col px-5 sm:px-8 lg:px-12">
              <div className="flex h-16 shrink-0 items-center justify-between">
                <Link to="/" className="flex items-center gap-2.5">
                  <LogoMark />
                  <span className="font-display text-sm font-medium">DocuMind <span className="text-primary">AI</span></span>
                </Link>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close menu"
                  className="glass flex h-10 w-10 items-center justify-center rounded-full transition-transform hover:rotate-90"
                >
                  <X className="h-4 w-4 text-primary" />
                </button>
              </div>
              <div className="grid min-h-0 flex-1 grid-cols-1 items-center gap-8 lg:grid-cols-[1.4fr_1fr]">
                <nav className="flex flex-col">
                  {NAV_ITEMS.map((item, i) => {
                    const active = pathname === item.to;
                    return (
                      <motion.div
                        key={item.to}
                        initial={{ opacity: 0, y: 30 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ delay: 0.25 + i * 0.06, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <Link
                          to={item.to}
                          className="group flex items-baseline gap-4 border-b border-border/60 py-[clamp(0.35rem,1.4vh,0.9rem)]"
                        >
                          <span className="font-mono text-[10px] text-primary/70">{item.index}</span>
                          <span
                            className={`font-display text-[clamp(1.6rem,5.2vh,3.6rem)] font-light leading-none tracking-tight transition-all duration-500 group-hover:translate-x-3 group-hover:text-primary ${active ? "text-primary" : "text-foreground"}`}
                          >
                            {item.label}
                          </span>
                          <ArrowUpRight className="ml-auto h-5 w-5 -translate-x-2 text-primary opacity-0 transition-all duration-500 group-hover:translate-x-0 group-hover:opacity-100" />
                        </Link>
                      </motion.div>
                    );
                  })}
                </nav>
                <motion.div
                  className="hidden flex-col gap-6 lg:flex"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { delay: 0.6 } }}
                  exit={{ opacity: 0 }}
                >
                  <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                    Document intelligence for teams who need answers, not archives.
                  </p>
                  <Link
                    to="/welcome"
                    className="glow-border inline-flex w-fit items-center gap-2 rounded-full px-6 py-3 text-sm text-foreground transition-colors hover:bg-primary/10"
                  >
                    Open the workspace <ArrowUpRight className="h-4 w-4 text-primary" />
                  </Link>
                </motion.div>
              </div>
              <div className="flex h-14 shrink-0 items-center justify-between font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                <span>© DocuMind AI</span>
                <span>Press Esc to close</span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
