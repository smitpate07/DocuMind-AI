import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Ambient } from "./Ambient";
import { SiteHeader } from "./SiteHeader";

export function PageFrame({ eyebrow, index, children }: { eyebrow: string; index: string; children: ReactNode }) {
  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      <Ambient />
      <SiteHeader />
      <div className="flex shrink-0 items-center justify-between px-5 pb-2 sm:px-8 lg:px-12">
        <Link to="/" className="group inline-flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-1" /> Home
        </Link>
        <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
          {index} — {eyebrow}
        </span>
      </div>
      <main className="min-h-0 flex-1 px-5 pb-5 sm:px-8 lg:px-12 lg:pb-8">{children}</main>
    </div>
  );
}
