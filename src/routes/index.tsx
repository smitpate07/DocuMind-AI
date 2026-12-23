import { createFileRoute, Link } from "@tanstack/react-router";
import { motion, type MotionStyle } from "framer-motion";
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

// Official brand marks (Simple Icons paths) — lucide's brand icons are deprecated.
const SOCIAL_LINKS = [
  {
    label: "GitHub",
    hint: "Source code",
    ariaLabel: "GitHub: Source code",
    brand: "#e6edf3",
    href: "https://github.com/smitpate07/DocuMind-AI",
    path: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
  },
  {
    label: "LinkedIn",
    hint: "Let's Connect",
    ariaLabel: "LinkedIn: Let's Connect",
    // LinkedIn blue, lifted slightly so it reads on the dark background
    brand: "#3d8fe6",
    href: "https://www.linkedin.com/in/whosmit",
    path: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.125 2.062 2.062 0 0 1 0 4.125zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z",
  },
];

function Home() {
  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden bg-background">
      {/* ambient light around the image */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute left-1/2 top-1/2 h-[80vmin] w-[80vmin] -translate-x-1/2 -translate-y-1/2 rounded-full bg-electric/10 blur-3xl [animation:drift_16s_ease-in-out_infinite]" />
        <div className="absolute right-[5%] top-[20%] h-[50vmin] w-[50vmin] rounded-full bg-accent/10 blur-3xl [animation:drift_20s_ease-in-out_infinite_reverse]" />
      </div>

      <div className="absolute inset-x-0 top-0 z-30 phone:hidden">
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

      {/* Phones: the same artwork without its drawn-in text and button, which are real ones here. */}
      <section className="hidden min-h-0 flex-1 overflow-y-auto px-6 pb-20 pt-4 phone:flex">
        <div className="m-auto flex w-full max-w-3xl flex-col items-center gap-4 landscape:flex-row landscape:gap-8">
          <div className="relative aspect-square w-[min(100%,44dvh)] shrink-0 landscape:w-[min(42vw,72dvh)]">
            {/* 98%: a square crop starting just right of the text in the image. */}
            <img src={heroAsset.url} alt="" className="absolute inset-0 h-full w-full select-none object-cover object-[98%_50%]" draggable={false} />
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 shadow-[inset_0_0_36px_18px_var(--background)]" />
          </div>
          <div className="flex w-full max-w-sm flex-col gap-3 text-center landscape:text-left">
            <h1 className="font-display text-[clamp(2.25rem,11vw,3.25rem)] font-light leading-none tracking-tight">
              DocuMind <span className="text-primary">AI</span>
            </h1>
            <p className="text-base text-muted-foreground">Unlocking Document Intelligence.</p>
            <Link to="/welcome" className="glow-border mt-3 rounded-full bg-primary/15 px-6 py-3.5 text-center text-base font-medium text-foreground active:bg-primary/25">
              Get Started
            </Link>
            <Link to="/demo" className="rounded-full border border-border px-6 py-3.5 text-center text-base text-foreground active:bg-primary/10">
              Try the demo
            </Link>
          </div>
        </div>
      </section>

      <main className="flex min-h-0 flex-1 items-center justify-center phone:hidden">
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

      {/* bottom-left: mirrors the Lovable badge in the bottom-right corner */}
      <nav
        aria-label="Social links"
        className="absolute bottom-4 left-5 z-30 flex items-center gap-2.5 sm:left-8 lg:left-12"
      >
        {SOCIAL_LINKS.map(({ label, hint, ariaLabel, brand, href, path }, i) => (
          <motion.a
            key={label}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={ariaLabel}
            style={{ "--brand": brand } as MotionStyle}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.9 + i * 0.12, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            className="group relative inline-flex h-10 items-center gap-2.5 overflow-hidden rounded-full border border-white/10 bg-background/50 pl-1.5 pr-4 shadow-[0_0_18px_-8px_var(--glow)] backdrop-blur-md transition-[transform,border-color,box-shadow] duration-300 hover:-translate-y-0.5 hover:border-[color-mix(in_oklab,var(--brand)_55%,transparent)] hover:shadow-[0_6px_28px_-6px_color-mix(in_oklab,var(--brand)_60%,transparent)] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:pr-1.5"
          >
            {/* light sweep on hover */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-linear-to-r from-transparent via-white/15 to-transparent opacity-0 transition-all duration-700 ease-out group-hover:left-full group-hover:opacity-100"
            />
            {/* brand-tinted icon badge */}
            <span className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--brand)_16%,transparent)] text-(--brand) ring-1 ring-[color-mix(in_oklab,var(--brand)_30%,transparent)] transition-colors duration-300 group-hover:bg-(--brand) group-hover:text-background">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5 fill-current">
                <path d={path} />
              </svg>
            </span>
            <span className="relative flex flex-col leading-none max-sm:hidden">
              <span className="text-[13px] font-medium tracking-wide text-foreground">{label}</span>
              <span className="mt-1 text-[10px] uppercase tracking-[0.14em] text-muted-foreground transition-colors group-hover:text-(--brand)">
                {hint}
              </span>
            </span>
          </motion.a>
        ))}
      </nav>
    </div>
  );
}
