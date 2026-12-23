import { createFileRoute } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowRight, CheckCircle2, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";

export const Route = createFileRoute("/contact")({
  head: () => pageHead("Contact", "Get in touch with the DocuMind AI team."),
  component: Contact,
});

const schema = z.object({
  name: z.string().trim().min(1, "Please enter your name").max(120),
  email: z.string().trim().email("Please enter a valid email").max(255),
  company: z.string().trim().max(160).optional(),
  message: z.string().trim().min(1, "Please add a message").max(4000),
});

const field =
  "w-full rounded-xl border border-input bg-background/40 px-4 py-[clamp(0.5rem,1.4vh,0.8rem)] text-sm text-foreground placeholder:text-muted-foreground/60 outline-hidden transition-colors focus:border-primary/60 focus:bg-background/60";

function Contact() {
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = schema.safeParse({
      name: fd.get("name"),
      email: fd.get("email"),
      company: fd.get("company") || undefined,
      message: fd.get("message"),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the form");
      return;
    }
    setError(null);
    setStatus("sending");
    const { error: dbError } = await supabase.from("contact_submissions").insert({
      name: parsed.data.name,
      email: parsed.data.email,
      company: parsed.data.company ?? null,
      message: parsed.data.message,
    });
    if (dbError) {
      setStatus("idle");
      setError("Your message couldn't be sent. Please try again.");
      return;
    }
    setStatus("sent");
  }

  return (
    <PageFrame index="07" eyebrow="Contact">
      <div className="grid h-full phone:h-auto grid-rows-[auto_minmax(0,1fr)] gap-[2.5vh] lg:grid-cols-[1fr_1.1fr] lg:grid-rows-1 lg:items-center lg:gap-16">
        <div className="flex flex-col gap-[2.5vh]">
          <h1 className="font-display text-[clamp(1.6rem,6vh,4.25rem)] font-extralight leading-[1.04] tracking-tight">
            Let's unlock <span className="text-gradient font-light">your documents.</span>
          </h1>
          <p className="max-w-md text-[clamp(0.8rem,1.9vh,1.05rem)] leading-relaxed text-muted-foreground max-sm:hidden">
            Tell us about your team and the documents you work with. We'll get back to you to explore what DocuMind AI can do.
          </p>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.15 }}
          className="glass min-h-0 rounded-3xl p-[clamp(1rem,3.5vh,2.5rem)]"
        >
          {status === "sent" ? (
            <div className="flex h-full min-h-[30vh] flex-col items-center justify-center gap-4 text-center">
              <CheckCircle2 className="h-12 w-12 text-success" strokeWidth={1.2} />
              <h2 className="font-display text-2xl font-light">Message received</h2>
              <p className="max-w-xs text-sm text-muted-foreground">Thank you — our team will be in touch.</p>
              <button type="button" onClick={() => setStatus("idle")} className="mt-2 text-sm text-primary hover:underline">Send another message</button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="flex flex-col gap-[clamp(0.6rem,1.8vh,1rem)]" noValidate>
              <div className="grid grid-cols-1 gap-[clamp(0.6rem,1.8vh,1rem)] sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">Name<input name="name" className={field} placeholder="Jane Cooper" maxLength={120} autoComplete="name" /></label>
                <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">Work email<input name="email" type="email" className={field} placeholder="jane@company.com" maxLength={255} autoComplete="email" /></label>
              </div>
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">Company<input name="company" className={field} placeholder="Optional" maxLength={160} autoComplete="organization" /></label>
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">Message<textarea name="message" rows={4} className={`${field} resize-none [field-sizing:fixed] h-[clamp(4.5rem,14vh,9rem)]`} placeholder="What would you like to achieve?" maxLength={4000} /></label>
              {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
              <button
                type="submit"
                disabled={status === "sending"}
                className="glow-border group mt-1 inline-flex items-center justify-center gap-2 rounded-full bg-primary/10 px-6 py-[clamp(0.6rem,1.6vh,0.85rem)] text-sm text-foreground transition-colors hover:bg-primary/20 disabled:opacity-60"
              >
                {status === "sending" ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Send message <ArrowRight className="h-4 w-4 text-primary transition-transform group-hover:translate-x-1" /></>}
              </button>
            </form>
          )}
        </motion.div>
      </div>
    </PageFrame>
  );
}
