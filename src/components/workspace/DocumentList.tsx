// Workspace documents grouped by collection. Files uploaded together form a collection automatically; a document
// can be in several collections (it appears under each). Each file is still indexed and cited on its own.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  Loader2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
  Ungroup,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useApi } from "@/lib/api-client";
import type { ApiDocument, Collection } from "@/lib/documind-api";

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function statusText(doc: ApiDocument) {
  if (doc.status === "ready") return `Ready${doc.page_count ? ` · ${doc.page_count} page${doc.page_count === 1 ? "" : "s"}` : ""}`;
  if (doc.status === "failed") return doc.error ?? "Processing failed";
  return doc.status === "queued" ? "Queued…" : "Processing…";
}

const newCollectionName = () =>
  `Collection · ${new Date().toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`;

export function DocumentList({
  docs,
  query,
  loadingText,
  onNotice,
}: {
  docs: ApiDocument[];
  query: string;
  loadingText: string | null;
  onNotice: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const api = useApi();
  // Demo only: link each sample document to its text so visitors can check the answers against it.
  const sampleUrl = (id: string) => api.demo?.sampleUrl(id) ?? null;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Collection | null>(null);

  const collectionsQuery = useQuery({ queryKey: ["collections"], queryFn: api.listCollections });
  const collections = collectionsQuery.data ?? [];
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["collections"] }),
    queryClient.invalidateQueries({ queryKey: ["documents"] }),
  ]);
  const fail = (error: Error) => onNotice(error.message);

  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const matches = (doc: ApiDocument) => doc.filename.toLowerCase().includes(query.toLowerCase());
  const grouped = new Set(collections.flatMap((c) => c.document_ids));
  const groups = collections
    .map((c) => ({ collection: c, docs: c.document_ids.map((id) => byId.get(id)).filter((d): d is ApiDocument => !!d) }))
    .map((g) => ({ ...g, shown: g.docs.filter(matches) }))
    .filter((g) => !query || g.shown.length > 0 || g.collection.name.toLowerCase().includes(query.toLowerCase()));
  const others = docs.filter((doc) => !grouped.has(doc.id) && matches(doc));

  const removeDoc = useMutation({ mutationFn: (doc: ApiDocument) => api.deleteDocument(doc.id), onSuccess: refresh, onError: fail });
  const retry = useMutation({ mutationFn: (doc: ApiDocument) => api.reprocessDocument(doc.id), onSuccess: refresh, onError: fail });
  const rename = useMutation({
    mutationFn: (args: { id: string; name: string }) => api.renameCollection(args.id, args.name),
    onSuccess: () => { setRenaming(null); return refresh(); },
    onError: fail,
  });
  const ungroupOrDelete = useMutation({
    mutationFn: (args: { id: string; deleteDocuments: boolean }) => api.deleteCollection(args.id, args.deleteDocuments),
    onSuccess: () => { setConfirmDelete(null); return refresh(); },
    onError: fail,
  });
  const addTo = useMutation({
    mutationFn: async (args: { collectionId: string | null; doc: ApiDocument }) =>
      args.collectionId
        ? api.addToCollection(args.collectionId, [args.doc.id])
        : api.createCollection(newCollectionName(), [args.doc.id]),
    onSuccess: refresh,
    onError: fail,
  });
  const removeFrom = useMutation({
    mutationFn: (args: { collectionId: string; doc: ApiDocument }) => api.removeFromCollection(args.collectionId, args.doc.id),
    onSuccess: refresh,
    onError: fail,
  });

  const docRow = (doc: ApiDocument, inCollection?: Collection) => {
    const memberOf = collections.filter((c) => c.document_ids.includes(doc.id));
    const canAdd = collections.filter((c) => !c.document_ids.includes(doc.id));
    return (
      <motion.li key={`${inCollection?.id ?? "other"}-${doc.id}`} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2 hover:bg-primary/5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
          {doc.status === "failed" ? <AlertTriangle className="h-4 w-4 text-destructive" />
            : doc.status === "ready" ? <FileText className="h-4 w-4 text-primary" />
            : <Loader2 className="h-4 w-4 animate-spin text-primary" />}
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm" title={doc.filename}>{doc.filename}</div>
          <div className={`truncate font-mono text-[10px] ${doc.status === "failed" ? "text-destructive" : "text-muted-foreground"}`} title={statusText(doc)}>
            {doc.ext.toUpperCase()} · {formatSize(doc.size_bytes)} · {statusText(doc)}
            {memberOf.length > 1 && ` · in ${memberOf.length} collections`}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {doc.status === "failed" && (
            <button type="button" aria-label={`Retry ${doc.filename}`} onClick={() => retry.mutate(doc)} className="p-0.5 phone:p-2.5 text-muted-foreground transition-colors hover:text-primary">
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={`Collections for ${doc.filename}`} className="rounded-md p-0.5 phone:p-2.5 text-muted-foreground outline-hidden transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <MoreHorizontal className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="text-[10px] font-normal uppercase tracking-[0.16em] text-muted-foreground">Add to collection</DropdownMenuLabel>
              {canAdd.map((c) => (
                <DropdownMenuItem key={c.id} onSelect={() => addTo.mutate({ collectionId: c.id, doc })} className="cursor-pointer">
                  <FolderPlus className="h-4 w-4" /> <span className="truncate">{c.name}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={() => addTo.mutate({ collectionId: null, doc })} className="cursor-pointer">
                <FolderPlus className="h-4 w-4" /> New collection
              </DropdownMenuItem>
              {inCollection && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => removeFrom.mutate({ collectionId: inCollection.id, doc })} className="cursor-pointer">
                    <FolderMinus className="h-4 w-4" /> <span className="truncate">Remove from “{inCollection.name}”</span>
                  </DropdownMenuItem>
                </>
              )}
              {sampleUrl(doc.id) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild className="cursor-pointer">
                    <a href={sampleUrl(doc.id)!} target="_blank" rel="noreferrer">
                      <ExternalLink className="h-4 w-4" /> View sample text
                    </a>
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => removeDoc.mutate(doc)} className="cursor-pointer text-destructive focus:text-destructive">
                <Trash2 className="h-4 w-4" /> Delete document
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </motion.li>
    );
  };

  const empty = groups.length === 0 && others.length === 0;

  return (
    <>
      <ul className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {empty && (
          <li className="flex h-full min-h-16 items-center justify-center px-4 text-center text-xs leading-relaxed text-muted-foreground">
            {loadingText ?? (docs.length ? "No documents match your search." : "No documents yet. Upload files to start exploring. Files uploaded together are grouped into a collection.")}
          </li>
        )}
        {groups.map(({ collection, docs: members, shown }) => {
          const open = !collapsed[collection.id] || !!query;
          const isRenaming = renaming?.id === collection.id;
          return (
            <li key={collection.id} className="mb-1">
              <div className="flex items-center gap-1.5 rounded-lg px-1.5 py-1.5 hover:bg-primary/5">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={`${open ? "Collapse" : "Expand"} ${collection.name}`}
                  onClick={() => setCollapsed((state) => ({ ...state, [collection.id]: open }))}
                  className="flex shrink-0 items-center gap-1 phone:py-2.5 text-muted-foreground"
                >
                  <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
                  <FolderOpen className="h-4 w-4 text-primary" />
                </button>
                {isRenaming ? (
                  <form
                    className="flex min-w-0 flex-1 items-center gap-1"
                    onSubmit={(event) => { event.preventDefault(); if (renaming.name.trim()) rename.mutate(renaming); }}
                  >
                    <input
                      autoFocus
                      value={renaming.name}
                      maxLength={200}
                      onChange={(event) => setRenaming({ id: collection.id, name: event.target.value })}
                      onKeyDown={(event) => event.key === "Escape" && setRenaming(null)}
                      aria-label="Collection name"
                      className="min-w-0 flex-1 rounded-md border border-input bg-background/40 px-2 py-0.5 text-xs outline-hidden focus:border-primary/60"
                    />
                    <button type="submit" aria-label="Save name" className="p-0.5 phone:p-2.5 text-primary"><Check className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label="Cancel" onClick={() => setRenaming(null)} className="p-0.5 phone:p-2.5 text-muted-foreground"><X className="h-3.5 w-3.5" /></button>
                  </form>
                ) : (
                  <button type="button" onClick={() => setCollapsed((state) => ({ ...state, [collection.id]: open }))} className="min-w-0 flex-1 truncate phone:py-2.5 text-left text-xs font-medium" title={collection.name}>
                    {collection.name}
                  </button>
                )}
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{members.length}</span>
                <DropdownMenu>
                  <DropdownMenuTrigger aria-label={`Actions for ${collection.name}`} className="rounded-md p-0.5 phone:p-2.5 text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                    <MoreHorizontal className="h-4 w-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuItem onSelect={() => setRenaming({ id: collection.id, name: collection.name })} className="cursor-pointer">
                      <Pencil className="h-4 w-4" /> Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => ungroupOrDelete.mutate({ id: collection.id, deleteDocuments: false })} className="cursor-pointer">
                      <Ungroup className="h-4 w-4" /> Ungroup (keep files)
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setConfirmDelete(collection)} className="cursor-pointer text-destructive focus:text-destructive">
                      <Trash2 className="h-4 w-4" /> Delete collection and its files
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {open && (
                <ul className="ml-4 border-l border-border pl-1">
                  <AnimatePresence initial={false}>{shown.map((doc) => docRow(doc, collection))}</AnimatePresence>
                </ul>
              )}
            </li>
          );
        })}
        {others.length > 0 && (
          <li>
            {groups.length > 0 && (
              <div className="px-2 pb-1 pt-2 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground">Other documents</div>
            )}
            <ul>
              <AnimatePresence initial={false}>{others.map((doc) => docRow(doc))}</AnimatePresence>
            </ul>
          </li>
        )}
      </ul>

      <AlertDialog open={!!confirmDelete} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{confirmDelete?.name}” and its files?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete && `${confirmDelete.document_ids.length} document${confirmDelete.document_ids.length === 1 ? "" : "s"} will be permanently deleted, including from any other collection they are in, and can no longer be used by Ask AI. To keep the files, choose Ungroup instead.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => confirmDelete && ungroupOrDelete.mutate({ id: confirmDelete.id, deleteDocuments: true })}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete collection and files
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
