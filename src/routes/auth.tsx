import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Loader2, MailCheck, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { LogoMark } from "@/components/site/Logo";
import { ParticleBackground } from "@/components/site/ParticleBackground";
import { pageHead } from "@/components/site/meta";
import { supabase } from "@/integrations/supabase/client";
import { useBackendStatus, type BackendStatus } from "@/hooks/use-backend-status";
import { isUsernameTaken, signInWithUsername } from "@/lib/auth.functions";

export const Route = createFileRoute("/auth")({
  head: () => pageHead("Sign in", "Sign in to the DocuMind AI Document Intelligence Workspace."),
  component: AuthPage,
});

const field =
  "w-full rounded-xl border border-input bg-background/40 px-4 py-[clamp(0.55rem,1.4vh,0.8rem)] text-sm text-foreground placeholder:text-muted-foreground/60 outline-hidden transition-colors focus:border-primary/60 focus:bg-background/60";

const signUpSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,30}$/, "Username: 3–30 letters, numbers or _"),
  email: z.string().trim().email("Please enter a valid email").max(255),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

function AuthPage() {
  const navigate = useNavigate();
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  // Last availability answer from the username field's blur check, reused on submit.
  const [checked, setChecked] = useState<{ username: string; taken: boolean } | null>(null);
  const backend = useBackendStatus();
  const usernameSignIn = useServerFn(signInWithUsername);
  const usernameTaken = useServerFn(isUsernameTaken);

  const goToWorkspace = () => navigate({ to: "/workspace", replace: true });

  useEffect(() => {
    // Fetch the workspace code now so it is ready the moment sign-in succeeds.
    void router.loadRouteChunk(router.routesById["/_authenticated/workspace"])?.catch(() => {});
    // getSession reads the stored session (no network round trip); /workspace re-checks it.
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: "/workspace", replace: true });
    });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session) navigate({ to: "/workspace", replace: true });
    });
    return () => data.subscription.unsubscribe();
  }, [navigate, router]);

  // On success the spinner keeps running until the workspace replaces this page.
  function fail(message: string) {
    setError(message);
    setBusy(false);
  }

  async function onSignIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const id = String(fd.get("identifier") ?? "").trim();
    const password = String(fd.get("password") ?? "");
    if (!id || !password) return setError("Enter your username or email and password");
    setBusy(true);
    setError(null);
    try {
      if (id.includes("@")) {
        const { error: err } = await supabase.auth.signInWithPassword({ email: id, password });
        if (err) return fail(err.message === "Email not confirmed" ? "Please confirm your email first" : "Invalid email or password");
      } else {
        const r = await usernameSignIn({ data: { username: id, password } });
        if ("error" in r) return fail(r.error);
        const { error: err } = await supabase.auth.setSession(r);
        if (err) return fail("Sign-in failed. Please try again.");
      }
      goToWorkspace();
    } catch {
      fail("Sign-in failed. Please check your connection and try again.");
    }
  }

  async function checkUsername(raw: string) {
    const username = raw.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(username) || checked?.username === username) return;
    try {
      const { taken } = await usernameTaken({ data: { username } });
      setChecked({ username, taken });
      if (taken) setError("That username is already taken");
      else setError((prev) => (prev === "That username is already taken" ? null : prev));
    } catch {
      /* submit checks again */
    }
  }

  async function onSignUp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = signUpSchema.safeParse({ username: fd.get("username"), email: fd.get("email"), password: fd.get("password") });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Please check the form");
    setBusy(true);
    setError(null);
    try {
      const taken = checked?.username === parsed.data.username
        ? checked.taken
        : (await usernameTaken({ data: { username: parsed.data.username } })).taken;
      if (taken) return fail("That username is already taken");
      const { data, error: err } = await supabase.auth.signUp({
        email: parsed.data.email,
        password: parsed.data.password,
        options: { emailRedirectTo: window.location.origin + "/auth", data: { username: parsed.data.username } },
      });
      if (err) return fail(err.message);
      if (data.session) return goToWorkspace();
      setSent(parsed.data.email);
      setBusy(false);
    } catch {
      fail("Sign-up failed. Please check your connection and try again.");
    }
  }

  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      <ParticleBackground />
      {/* Replaces the form the instant the user submits; on error it fades away and the form, still filled in, is back. */}
      <AnimatePresence>
        {busy && <AuthProgress label={mode === "signin" ? "Signing you in…" : "Creating your account…"} />}
      </AnimatePresence>
      <header className="relative z-10 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8 lg:px-12">
        <Link to="/" className="phone:py-2 flex items-center gap-2.5" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="font-display text-sm font-medium tracking-wide">DocuMind <span className="text-primary">AI</span></span>
        </Link>
        <Link to="/welcome" className="phone:py-2.5 group inline-flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-1" /> Back
        </Link>
      </header>

      <main className="relative z-10 grid min-h-0 flex-1 place-items-center px-5 pb-6 phone:items-start phone:overflow-y-auto">
        <div className="flex w-full max-w-md flex-col gap-3 phone:my-auto">
        <AnimatePresence>
          {(backend.status === "down" || backend.status === "degraded") && (
            <BackendNotice status={backend.status} onRetry={backend.retry} />
          )}
        </AnimatePresence>
        <motion.div
          initial={{ opacity: 0.001, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="glow-border w-full max-w-md rounded-3xl bg-background/45 p-[clamp(1.25rem,3.5vh,2rem)] backdrop-blur-xl"
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary">Workspace access</p>
          <h1 className="mt-2 font-display text-[clamp(1.4rem,3.6vh,2rem)] font-light tracking-tight">
            {mode === "signin" ? "Welcome back" : "Create your account"}
          </h1>

          {sent ? (
            <div className="mt-6 flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
              <MailCheck className="h-8 w-8 text-chart-5" />
              <p>We sent a confirmation link to <span className="text-foreground">{sent}</span>. Open it to finish creating your account.</p>
              <button type="button" className="text-primary hover:underline" onClick={() => { setSent(null); setMode("signin"); }}>Back to sign in</button>
            </div>
          ) : (
            <>
              <div role="tablist" className="mt-[clamp(0.75rem,2.5vh,1.5rem)] grid grid-cols-2 rounded-full border border-border bg-background/30 p-1 text-xs">
                {(["signin", "signup"] as const).map((m) => (
                  <button key={m} role="tab" type="button" aria-selected={mode === m} onClick={() => { setMode(m); setError(null); }}
                    className={`rounded-full py-2 phone:py-2.5 transition-colors ${mode === m ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                    {m === "signin" ? "Sign in" : "Sign up"}
                  </button>
                ))}
              </div>

              {mode === "signin" ? (
                <form onSubmit={onSignIn} className="mt-[clamp(0.75rem,2.2vh,1.25rem)] space-y-[clamp(0.5rem,1.5vh,0.85rem)]">
                  <label className="block text-xs text-muted-foreground">Username or email
                    <input name="identifier" autoComplete="username" className={`${field} mt-1.5`} placeholder="jane or jane@company.com" />
                  </label>
                  <label className="block text-xs text-muted-foreground">Password
                    <input name="password" type="password" autoComplete="current-password" className={`${field} mt-1.5`} placeholder="••••••••" />
                  </label>
                  <SubmitButton busy={busy} label="Sign in" />
                </form>
              ) : (
                <form onSubmit={onSignUp} className="mt-[clamp(0.75rem,2.2vh,1.25rem)] space-y-[clamp(0.45rem,1.3vh,0.75rem)]">
                  <label className="block text-xs text-muted-foreground">Username
                    <input name="username" autoComplete="username" onBlur={(e) => void checkUsername(e.currentTarget.value)} className={`${field} mt-1.5`} placeholder="jane_doe" />
                  </label>
                  <label className="block text-xs text-muted-foreground">Email
                    <input name="email" type="email" autoComplete="email" className={`${field} mt-1.5`} placeholder="jane@company.com" />
                  </label>
                  <label className="block text-xs text-muted-foreground">Password
                    <input name="password" type="password" autoComplete="new-password" className={`${field} mt-1.5`} placeholder="At least 8 characters" />
                  </label>
                  <SubmitButton busy={busy} label="Create account" />
                </form>
              )}

              {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}

              <p className="mt-[clamp(0.75rem,2vh,1.25rem)] text-center text-xs text-muted-foreground">
                Just looking? <Link to="/demo" className="text-primary hover:underline">Explore the demo</Link>, no account needed.
              </p>
            </>
          )}
        </motion.div>
        </div>
      </main>
    </div>
  );
}

function SubmitButton({ busy, label }: { busy: boolean; label: string }) {
  return (
    <button type="submit" disabled={busy}
      className="mt-1 flex w-full items-center justify-center gap-2 rounded-full bg-primary py-[clamp(0.6rem,1.5vh,0.8rem)] text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60">
      {busy && <Loader2 className="h-4 w-4 animate-spin" />} {label}
    </button>
  );
}

function AuthProgress({ label }: { label: string }) {
  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-background/90 backdrop-blur-xl"
    >
      <LogoMark className="h-12 w-12" />
      <Loader2 className="h-5 w-5 animate-spin text-primary" />
      <p className="font-display text-sm font-light tracking-wide text-muted-foreground">{label}</p>
    </motion.div>
  );
}

// Sign-in itself runs on Supabase, so it still works while the DocuMind backend is down; the workspace doesn't.
function BackendNotice({ status, onRetry }: { status: Exclude<BackendStatus, "checking" | "up">; onRetry: () => void }) {
  const down = status === "down";
  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.25 }}
      className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-xs leading-relaxed backdrop-blur-xl ${down ? "border-destructive/40 bg-destructive/10" : "border-chart-5/40 bg-chart-5/10"}`}
    >
      <TriangleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${down ? "text-destructive" : "text-chart-5"}`} />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">{down ? "The DocuMind backend is down" : "The DocuMind backend is having problems"}</p>
        <p className="mt-0.5 text-muted-foreground">
          {down
            ? "You can still sign in, but Ask AI and Insights & Reports won't work until it's back."
            : "You can still sign in, but some features may not work right now."}
        </p>
      </div>
      <button type="button" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground">
        <RotateCcw className="h-3 w-3" /> Retry
      </button>
    </motion.div>
  );
}
