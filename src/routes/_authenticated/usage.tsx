import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, ArrowLeft, FileCheck2, Files, Loader2, MessagesSquare, Sparkles, Upload } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { LogoMark } from "@/components/site/Logo";
import { ParticleBackground } from "@/components/site/ParticleBackground";
import { ProfileMenu } from "@/components/site/ProfileMenu";
import { pageHead } from "@/components/site/meta";
import { useSignedInUser } from "@/hooks/use-signed-in-user";
import { api, type UsageDay, type UsageEvent } from "@/lib/documind-api";
import { useWorkspaceTheme } from "@/lib/theme";

export const Route = createFileRoute("/_authenticated/usage")({
  head: () => pageHead("Usage", "Your DocuMind AI usage: documents, questions, analyses and recent activity."),
  component: UsagePage,
});

const RANGES = [7, 30, 90] as const;
const SERIES: { key: keyof Omit<UsageDay, "date">; title: string; unit: string }[] = [
  { key: "uploads", title: "Uploads", unit: "file" },
  { key: "questions", title: "Questions asked", unit: "question" },
  { key: "analyses", title: "Analyses & comparisons", unit: "result" },
];

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function StatTile({ icon, label, value, detail }: { icon: ReactNode; label: string; value: ReactNode; detail: ReactNode }) {
  return (
    <div className="glass flex min-w-0 flex-col gap-1 rounded-2xl bg-background/35 p-[clamp(0.7rem,1.8vh,1rem)]">
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">{icon} {label}</div>
      <div className="font-display text-[clamp(1.25rem,3.2vh,1.75rem)] font-light leading-tight">{value}</div>
      <div className="truncate text-[10px] text-muted-foreground">{detail}</div>
    </div>
  );
}

function ChartTooltip({ active, payload, unit }: TooltipProps<number, string> & { unit: string }) {
  const point = payload?.[0];
  if (!active || !point) return null;
  const day = (point.payload as UsageDay).date;
  return (
    <div className="rounded-lg border border-border bg-popover px-2.5 py-1.5 text-[11px] text-popover-foreground shadow-md">
      <div className="text-muted-foreground">{dayLabel(day)}</div>
      <div className="font-medium">{plural(Number(point.value ?? 0), unit)}</div>
    </div>
  );
}

/** One small chart per measure: single series, own scale (never a dual axis), brand colour via currentColor. */
function DailyChart({ data, series }: { data: UsageDay[]; series: (typeof SERIES)[number] }) {
  const total = data.reduce((sum, day) => sum + day[series.key], 0);
  return (
    <figure className="flex min-h-0 flex-1 flex-col phone:h-40 phone:flex-none">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2 text-[11px]">
        <span className="font-medium">{series.title}</span>
        <span className="font-mono text-[10px] text-muted-foreground">{total} total</span>
      </figcaption>
      <div className="min-h-0 flex-1 text-primary" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -28 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.12} />
            <XAxis dataKey="date" tickFormatter={dayLabel} tick={{ fontSize: 9, fill: "var(--color-muted-foreground)" }} axisLine={false} tickLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fontSize: 9, fill: "var(--color-muted-foreground)" }} axisLine={false} tickLine={false} width={40} />
            <Tooltip content={<ChartTooltip unit={series.unit} />} cursor={{ fill: "currentColor", fillOpacity: 0.08 }} />
            <Bar dataKey={series.key} fill="currentColor" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* Table view of the same data for screen readers. The wrapper does the hiding: browsers size a
          <table> (and draw its caption) from its content, so sr-only on the table itself leaks onto screen. */}
      <div className="sr-only">
        <table>
          <caption>{series.title} per day</caption>
          <thead><tr><th>Date</th><th>{series.title}</th></tr></thead>
          <tbody>{data.map((day) => <tr key={day.date}><td>{day.date}</td><td>{day[series.key]}</td></tr>)}</tbody>
        </table>
      </div>
    </figure>
  );
}

const EVENT_ICON: Record<UsageEvent["kind"], ReactNode> = {
  upload: <Upload className="h-3.5 w-3.5 text-primary" />,
  question: <MessagesSquare className="h-3.5 w-3.5 text-primary" />,
  review: <Sparkles className="h-3.5 w-3.5 text-primary" />,
  failure: <AlertTriangle className="h-3.5 w-3.5 text-destructive" />,
};

function UsagePage() {
  const theme = useWorkspaceTheme();
  const user = useSignedInUser();
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const usage = useQuery({ queryKey: ["usage", days], queryFn: () => api.usage(days) });
  const u = usage.data;
  const citedShare = u && u.chat.answers ? Math.round((u.chat.cited_answers / u.chat.answers) * 100) : null;

  return (
    <div className="relative isolate flex h-dvh w-full flex-col overflow-hidden">
      <ParticleBackground motion="calm" />
      <header className="relative z-10 grid h-16 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 border-b border-border bg-background/25 px-4 backdrop-blur-md sm:px-6">
        <Link to="/" className="flex items-center gap-2.5" aria-label="DocuMind AI home">
          <LogoMark />
          <span className="hidden font-display text-sm sm:inline">DocuMind <span className="text-primary">AI</span> <span className="ml-2 text-muted-foreground">Usage</span></span>
        </Link>
        <span />
        <div className="flex items-center gap-4">
          <Link to="/workspace" className="phone:py-2.5 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> <span className="max-sm:hidden">Back to</span> Workspace
          </Link>
          {user && <ProfileMenu user={user} theme={theme} />}
        </div>
      </header>

      <main className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4 phone:overflow-y-auto phone:pb-20">
        {usage.isLoading && (
          <div className="m-auto flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Loading your usage…</div>
        )}
        {usage.isError && (
          <div className="m-auto max-w-sm text-center text-sm text-destructive">{(usage.error as Error).message}</div>
        )}
        {u && (
          <>
            <section aria-label="Totals" className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile
                icon={<Files className="h-3.5 w-3.5 text-primary" />}
                label="Documents"
                value={<>{u.documents.ready}<span className="text-sm text-muted-foreground">/{u.documents.total} ready</span></>}
                detail={`${plural(u.documents.pages, "page")} · ${formatBytes(u.documents.storage_bytes)}${u.documents.processing ? ` · ${u.documents.processing} processing` : ""}${u.documents.failed ? ` · ${u.documents.failed} failed` : ""}${u.documents.analysis_uploads ? ` · ${u.documents.analysis_uploads} analysis-only` : ""}`}
              />
              <StatTile
                icon={<MessagesSquare className="h-3.5 w-3.5 text-primary" />}
                label="Questions"
                value={u.chat.questions}
                detail={`${plural(u.chat.conversations, "conversation")}${citedShare !== null ? ` · ${citedShare}% answers cited` : ""}`}
              />
              <StatTile
                icon={<Sparkles className="h-3.5 w-3.5 text-primary" />}
                label="Analyses"
                value={u.analyses.analyses + u.analyses.comparisons}
                detail={`${u.analyses.analyses} ${u.analyses.analyses === 1 ? "analysis" : "analyses"} · ${plural(u.analyses.comparisons, "comparison")}`}
              />
              <StatTile
                icon={<FileCheck2 className="h-3.5 w-3.5 text-primary" />}
                label="Reports"
                value={u.analyses.reports}
                detail={`${u.analyses.reviews.pending} awaiting review · ${u.analyses.reviews.changes_requested} changes requested · ${u.analyses.reviews.rejected} rejected`}
              />
            </section>

            <div className="grid min-h-0 flex-1 gap-3 phone:flex-none lg:grid-cols-[1.6fr_1fr]">
              <section aria-label="Daily activity" className="glass flex min-h-0 flex-col rounded-2xl bg-background/35 p-3">
                <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
                  <h1 className="font-display text-sm">Activity</h1>
                  <div className="flex gap-1" role="radiogroup" aria-label="Time range">
                    {RANGES.map((range) => (
                      <button
                        key={range}
                        role="radio"
                        aria-checked={days === range}
                        onClick={() => setDays(range)}
                        className={`rounded-full border px-2.5 py-1 phone:px-3 phone:py-2 text-[10px] transition-colors ${days === range ? "glow-border bg-primary/15" : "border-border text-muted-foreground hover:text-foreground"}`}
                      >
                        {range} days
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-3">
                  {SERIES.map((series) => <DailyChart key={series.key} data={u.daily} series={series} />)}
                </div>
                <p className="mt-1 shrink-0 font-mono text-[9px] text-muted-foreground">Days in UTC · <span className="phone:hidden">hover</span><span className="hidden phone:inline">tap</span> a bar for its value</p>
              </section>

              <section aria-label="Recent activity" className="glass flex min-h-0 flex-col rounded-2xl bg-background/35">
                <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3 text-xs font-medium">
                  <Activity className="h-3.5 w-3.5 text-primary" /> Recent activity
                </div>
                {u.recent.length === 0 ? (
                  <p className="m-auto max-w-xs px-4 text-center text-[11px] leading-relaxed text-muted-foreground">
                    Your uploads, questions and analyses will appear here.
                  </p>
                ) : (
                  <ul className="thin-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
                    {u.recent.map((event, index) => (
                      <li key={index} className="flex items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-primary/5">
                        <span className="mt-0.5 shrink-0">{EVENT_ICON[event.kind]}</span>
                        <div className="min-w-0">
                          <div className="truncate text-[11px]" title={event.text}>{event.text}</div>
                          <time className="font-mono text-[9px] text-muted-foreground" dateTime={event.at}>
                            {new Date(event.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                          </time>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
