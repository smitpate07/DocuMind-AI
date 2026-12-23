import { Link } from "@tanstack/react-router";
import { Compass, Play } from "lucide-react";
import { LogoMark } from "./Logo";
import { useSignedInUser } from "@/hooks/use-signed-in-user";
import { ProfileMenu } from "./ProfileMenu";

/** Header for the info pages: logo (Home), Workspace, 'Continue exploring' (Welcome page sections), profile. */
export function SiteHeader({ showBrand = true }: { showBrand?: boolean }) {
  const user = useSignedInUser();

  return (
    <header className="relative z-40 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8 lg:px-12">
      {showBrand ? (
        <Link to="/" className="group flex items-center gap-2.5 phone:py-2" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="font-display text-sm font-medium tracking-wide text-foreground max-sm:hidden">
            DocuMind <span className="text-primary">AI</span>
          </span>
        </Link>
      ) : (
        <span />
      )}
      <div className="flex items-center gap-3 max-sm:gap-2">
        <Link
          to="/demo"
          className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-medium tracking-wide text-foreground transition-colors hover:bg-primary/20 sm:px-4 phone:py-2.5"
        >
          <Play className="h-3 w-3 text-primary max-sm:hidden" /> Try demo
        </Link>
        <Link
          to="/workspace"
          className="hidden rounded-full border border-border px-4 py-1.5 text-xs font-medium tracking-wide text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground sm:inline-flex"
        >
          Workspace
        </Link>
        <Link
          to="/welcome"
          className="glass group flex items-center gap-2 rounded-full py-1.5 pl-3 pr-4 text-xs font-medium uppercase tracking-[0.2em] text-foreground transition-colors hover:border-primary/40 max-sm:px-3 max-sm:normal-case max-sm:tracking-wide phone:py-2.5"
        >
          <Compass className="h-3.5 w-3.5 text-primary max-sm:hidden transition-transform group-hover:rotate-45" />
          <span className="max-sm:hidden">Continue exploring</span>
          <span className="sm:hidden">Explore</span>
        </Link>
        {user ? (
          <ProfileMenu user={user} showWorkspaceLink />
        ) : user === null ? (
          <Link
            to="/auth"
            className="rounded-full border border-primary/40 bg-primary/10 px-4 py-1.5 text-xs font-medium tracking-wide text-foreground transition-colors hover:bg-primary/20 max-sm:px-3 phone:py-2.5"
          >
            Sign in
          </Link>
        ) : null}
      </div>
    </header>
  );
}
