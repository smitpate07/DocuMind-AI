import { createClient } from "@supabase/supabase-js";

export const USERNAME_RE = /^[a-z0-9_]{3,30}$/;

export async function emailForUsername(username: string): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await (supabaseAdmin as any).from("profiles").select("id").eq("username", username).maybeSingle();
  if (!data) return null;
  const { data: u } = await supabaseAdmin.auth.admin.getUserById(data.id);
  return u.user?.email ?? null;
}

export async function passwordSignIn(email: string, password: string) {
  const client = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_PUBLISHABLE_KEY"]!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) return { error: error?.message ?? "Sign-in failed" } as const;
  return { access_token: data.session.access_token, refresh_token: data.session.refresh_token } as const;
}
