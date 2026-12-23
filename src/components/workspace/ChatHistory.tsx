// Saved chats for the Ask AI panel: search, grouped by date, reopen, rename, delete.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FolderOpen, Library, Loader2, Pencil, Search, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useApi } from "@/lib/api-client";
import type { Conversation } from "@/lib/documind-api";

const GROUPS = ["Today", "Yesterday", "Previous 7 days", "Older"] as const;

function groupOf(iso: string): (typeof GROUPS)[number] {
  const day = new Date(iso);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((start.getTime() - new Date(day).setHours(0, 0, 0, 0)) / 86_400_000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays <= 7) return "Previous 7 days";
  return "Older";
}

function when(iso: string) {
  const date = new Date(iso);
  return groupOf(iso) === "Today" || groupOf(iso) === "Yesterday"
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function ChatHistory({
  activeId,
  onOpen,
  onDeleted,
}: {
  activeId: string | null;
  onOpen: (conversation: Conversation) => void;
  onDeleted: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const api = useApi();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const list = useQuery({ queryKey: ["conversations", debounced], queryFn: () => api.listConversations(debounced) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["conversations"] });

  const rename = useMutation({
    mutationFn: (args: { id: string; title: string }) => api.renameConversation(args.id, args.title),
    onSuccess: () => { setRenaming(null); return refresh(); },
    onError: (err: Error) => setError(err.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteConversation(id),
    onSuccess: (_, id) => { setConfirmingDelete(null); onDeleted(id); return refresh(); },
    onError: (err: Error) => setError(err.message),
  });

  const conversations = list.data ?? [];
  const grouped = GROUPS.map((label) => ({ label, items: conversations.filter((c) => groupOf(c.updated_at) === label) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <label className="relative m-3 block shrink-0">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          maxLength={200}
          placeholder="Search your chats"
          aria-label="Search chats"
          className="w-full rounded-full border border-input bg-background/30 py-2 pl-9 pr-3 text-xs outline-hidden backdrop-blur-md focus:border-primary/60"
        />
      </label>
      {error && (
        <p className="mx-3 mb-2 flex items-start justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
          {error}
          <button type="button" aria-label="Dismiss" onClick={() => setError(null)}><X className="h-3.5 w-3.5" /></button>
        </p>
      )}
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {list.isLoading && (
          <p className="flex items-center justify-center gap-2 py-6 text-[11px] text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> Loading…</p>
        )}
        {list.isError && <p className="px-3 py-6 text-center text-[11px] text-destructive">{(list.error as Error).message}</p>}
        {list.isSuccess && conversations.length === 0 && (
          <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
            {debounced ? "No chats match your search." : "Your chats will appear here after you ask a question."}
          </p>
        )}
        {grouped.map(({ label, items }) => (
          <section key={label} className="mb-2">
            <h3 className="px-2 pb-1 pt-2 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground">{label}</h3>
            <ul className="space-y-0.5">
              {items.map((c) => {
                const isRenaming = renaming?.id === c.id;
                const confirming = confirmingDelete === c.id;
                return (
                  <li key={c.id} className={`group flex items-center gap-1.5 rounded-xl px-2 py-1.5 hover:bg-primary/5 ${c.id === activeId ? "bg-primary/10" : ""}`}>
                    {isRenaming ? (
                      <form
                        className="flex min-w-0 flex-1 items-center gap-1"
                        onSubmit={(event) => { event.preventDefault(); if (renaming.title.trim()) rename.mutate(renaming); }}
                      >
                        <input
                          autoFocus
                          value={renaming.title}
                          maxLength={200}
                          onChange={(event) => setRenaming({ id: c.id, title: event.target.value })}
                          onKeyDown={(event) => event.key === "Escape" && setRenaming(null)}
                          aria-label="Chat title"
                          className="min-w-0 flex-1 rounded-md border border-input bg-background/40 px-2 py-1 text-xs outline-hidden focus:border-primary/60"
                        />
                        <button type="submit" aria-label="Save title" className="p-1 phone:p-2.5 text-primary"><Check className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label="Cancel" onClick={() => setRenaming(null)} className="p-1 phone:p-2.5 text-muted-foreground"><X className="h-3.5 w-3.5" /></button>
                      </form>
                    ) : (
                      <button type="button" onClick={() => onOpen(c)} className="min-w-0 flex-1 text-left">
                        <div className="truncate text-xs" title={c.title}>{c.title}</div>
                        <div className="flex items-center gap-1 truncate font-mono text-[9px] text-muted-foreground">
                          {c.collection_name ? <FolderOpen className="h-3 w-3 shrink-0" /> : <Library className="h-3 w-3 shrink-0" />}
                          <span className="truncate">
                            {c.collection_name ? `${c.collection_name}${c.collection_deleted ? " (deleted)" : ""}` : "All documents"}
                          </span>
                          <span className="shrink-0">· {when(c.updated_at)}</span>
                        </div>
                      </button>
                    )}
                    {!isRenaming && (
                      <div className="flex shrink-0 items-center">
                        {confirming ? (
                          <>
                            <button type="button" onClick={() => remove.mutate(c.id)} disabled={remove.isPending} className="rounded-md px-1.5 py-0.5 phone:px-3 phone:py-2.5 text-[10px] text-destructive hover:bg-destructive/10">
                              {remove.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : "Delete"}
                            </button>
                            <button type="button" aria-label="Keep chat" onClick={() => setConfirmingDelete(null)} className="p-1 phone:p-2.5 text-muted-foreground"><X className="h-3.5 w-3.5" /></button>
                          </>
                        ) : (
                          <>
                            <button type="button" aria-label={`Rename ${c.title}`} onClick={() => setRenaming({ id: c.id, title: c.title })} className="p-1 phone:p-2.5 text-muted-foreground opacity-60 transition-opacity hover:text-foreground group-hover:opacity-100">
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button type="button" aria-label={`Delete ${c.title}`} onClick={() => setConfirmingDelete(c.id)} className="p-1 phone:p-2.5 text-muted-foreground opacity-60 transition-opacity hover:text-destructive group-hover:opacity-100">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
