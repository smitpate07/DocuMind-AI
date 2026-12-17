import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import heroAsset from "@/assets/documind_hero.jpg.asset.json";
import { ParticleField } from "@/components/site/ParticleField";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "DocuMind AI — Unlocking Document Intelligence" },
      { name: "description", content: "Turn every document into instant, trustworthy answers with DocuMind AI." },
      { property: "og:title", content: "DocuMind AI — Unlocking Document Intelligence" },
      { property: "og:description", content: "Turn every document into instant, trustworthy answers with DocuMind AI." },
      { property: "og:type", content: "website" },
      { property: "og:image", content: heroAsset.url },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: heroAsset.url },
    ],
  }),
  component: Home,
});

// Position of the "Get Started" button inside the 1920×1072 hero image.
const CTA = { left: 158 / 1920, top: 645 / 1072, width: 258 / 1920, height: 76 / 1072 };

function Home() {
  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden bg-background">
      {/* ambient light around the image */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute left-1/2 top-1/2 h-[80vmin] w-[80vmin] -translate-x-1/2 -translate-y-1/2 rounded-full bg-electric/10 blur-3xl [animation:drift_16s_ease-in-out_infinite]" />
        <div className="absolute right-[5%] top-[20%] h-[50vmin] w-[50vmin] rounded-full bg-accent/10 blur-3xl [animation:drift_20s_ease-in-out_infinite_reverse]" />
      </div>

      <div className="absolute inset-x-0 top-0 z-30">
        <header className="relative z-40 flex h-16 shrink-0 items-center justify-end gap-3 px-5 sm:px-8 lg:px-12">
          <Link
            to="/demo"
            className="rounded-full border border-primary/40 bg-primary/10 px-4 py-1.5 text-xs font-medium tracking-wide text-foreground transition-colors hover:bg-primary/20"
          >
            Try the demo
          </Link>
          <Link
            to="/workspace"
            className="hidden rounded-full border border-border px-4 py-1.5 text-xs font-medium tracking-wide text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground sm:inline-flex"
          >
            Workspace
          </Link>
        </header>
      </div>

      <main className="flex min-h-0 flex-1 items-center justify-center">
        <motion.div
          className="relative"
          style={{ width: "min(100vw, calc(100dvh * 1920 / 1072))", aspectRatio: "1920 / 1072" }}
          initial={{ scale: 1.03 }}
          animate={{ scale: 1 }}
          transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <img
            src={heroAsset.url}
            alt="DocuMind AI — Unlocking Document Intelligence. Documents flowing into a glowing AI brain."
            className="absolute inset-0 h-full w-full select-none object-contain"
            fetchPriority="high"
            draggable={false}
          />
          {/* soft edge blend into the page background */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 shadow-[inset_0_0_80px_40px_var(--background)]" />
          {/* drifting, twinkling particles */}
          <ParticleField />

          <Link
            to="/welcome"
            aria-label="Get Started"
            className="group absolute rounded-full outline-hidden transition-shadow duration-500 hover:shadow-[0_0_40px_4px_var(--glow)] focus-visible:ring-2 focus-visible:ring-ring"
            style={{
              left: `${CTA.left * 100}%`,
              top: `${CTA.top * 100}%`,
              width: `${CTA.width * 100}%`,
              height: `${CTA.height * 100}%`,
            }}
          >
            <span className="absolute inset-0 rounded-full bg-primary/0 transition-colors duration-500 group-hover:bg-primary/10" />
            <span className="absolute -inset-1 rounded-full border border-primary/0 transition-all duration-700 group-hover:-inset-2 group-hover:border-primary/40" />
          </Link>
        </motion.div>
      </main>
    </div>
  );
}
