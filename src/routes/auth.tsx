import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { motion } from "framer-motion";
import { ArrowLeft, Loader2, MailCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { LogoMark } from "@/components/site/Logo";
import { ParticleBackground } from "@/components/site/ParticleBackground";
import { pageHead } from "@/components/site/meta";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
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
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const usernameSignIn = useServerFn(signInWithUsername);
  const usernameTaken = useServerFn(isUsernameTaken);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) navigate({ to: "/workspace", replace: true });
    });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session) navigate({ to: "/workspace", replace: true });
    });
    return () => data.subscription.unsubscribe();
  }, [navigate]);

  async function onSignIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const id = String(fd.get("identifier") ?? "").trim();
    const password = String(fd.get("password") ?? "");
    if (!id || !password) return setError("Enter your username or email and password");
    setBusy(true);
    setError(null);
    if (id.includes("@")) {
      const { error: err } = await supabase.auth.signInWithPassword({ email: id, password });
      if (err) setError(err.message === "Email not confirmed" ? "Please confirm your email first" : "Invalid email or password");
    } else {
      const r = await usernameSignIn({ data: { username: id, password } });
      if ("error" in r) setError(r.error);
      else await supabase.auth.setSession(r);
    }
    setBusy(false);
  }

  async function onSignUp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = signUpSchema.safeParse({ username: fd.get("username"), email: fd.get("email"), password: fd.get("password") });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Please check the form");
    setBusy(true);
    setError(null);
    const { taken } = await usernameTaken({ data: { username: parsed.data.username } });
    if (taken) {
      setBusy(false);
      return setError("That username is already taken");
    }
    const { data, error: err } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: { emailRedirectTo: window.location.origin + "/auth", data: { username: parsed.data.username } },
    });
    setBusy(false);
    if (err) return setError(err.message);
    if (!data.session) setSent(parsed.data.email);
  }

  async function onGoogle() {
    setError(null);
    const result = await lovable.auth.signInWithOAuth("google", { redirect_uri: window.location.origin + "/auth" });
    if (result.error) setError("Google sign-in didn't complete. Please try again.");
  }

  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      <ParticleBackground />
      <header className="relative z-10 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8 lg:px-12">
        <Link to="/" className="flex items-center gap-2.5" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="font-display text-sm font-medium tracking-wide">DocuMind <span className="text-primary">AI</span></span>
        </Link>
        <Link to="/welcome" className="group inline-flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-1" /> Back
        </Link>
      </header>

      <main className="relative z-10 grid min-h-0 flex-1 place-items-center px-5 pb-6">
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
                    className={`rounded-full py-2 transition-colors ${mode === m ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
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
                    <input name="username" autoComplete="username" className={`${field} mt-1.5`} placeholder="jane_doe" />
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

              <div className="my-[clamp(0.75rem,2vh,1.25rem)] flex items-center gap-3 text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
              </div>
              <button type="button" onClick={onGoogle}
                className="flex w-full items-center justify-center gap-[10px] rounded-full border border-[#8E918F] bg-[#131314] px-3 py-[10px] text-sm font-medium leading-5 text-[#E3E3E3] transition-opacity hover:opacity-90">
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>
                {mode === "signin" ? "Continue with Google" : "Sign up with Google"}
              </button>
              <p className="mt-[clamp(0.75rem,2vh,1.25rem)] text-center text-xs text-muted-foreground">
                Just looking? <Link to="/demo" className="text-primary hover:underline">Explore the demo</Link>, no account needed.
              </p>
            </>
          )}
        </motion.div>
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
