<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules
- html/body are overflow-hidden; each route is a h-dvh flex column (PageFrame) — keeps the no-scroll requirement. Phones are the exception: there the page's <main> scrolls (`phone:` variant in src/styles.css, which never matches tablets or desktops).
- Home "Get Started" is a transparent Link positioned in % over the image's button (coords in src/routes/index.tsx) — image stays the real visual.
- Page transitions live in __root.tsx (motion.div keyed by pathname) — one place for all routes.
- Contact form inserts into public.contact_submissions (anon insert-only RLS) — owner reads in Cloud.
- Signed-in pages live under src/routes/_authenticated/ (client-only gate → /auth); /workspace is one of them.
- Username sign-in resolves email server-side (src/lib/auth.functions.ts) so emails never reach the browser; usernames live in public.profiles, filled by a signup trigger.
