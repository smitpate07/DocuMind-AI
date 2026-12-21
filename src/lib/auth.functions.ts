import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { emailForUsername, passwordSignIn } from "./auth.server";

// Signs in by username without ever revealing the account's email to the browser.
export const signInWithUsername = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ username: z.string().trim().toLowerCase().min(1).max(30), password: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data }) => {
    const email = await emailForUsername(data.username);
    if (!email) return { error: "Invalid username or password" } as const;
    const r = await passwordSignIn(email, data.password);
    if ("error" in r) return { error: r.error === "Email not confirmed" ? "Please confirm your email first" : "Invalid username or password" } as const;
    return r;
  });

export const isUsernameTaken = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ username: z.string().trim().toLowerCase().max(30) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await (supabaseAdmin as any).from("profiles").select("id").eq("username", data.username).maybeSingle();
    return { taken: !!row };
  });
