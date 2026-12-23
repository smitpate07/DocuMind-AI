import { createFileRoute } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { PageFrame } from "@/components/site/PageFrame";
import { pageHead } from "@/components/site/meta";
// Same file the README embeds, so the site and the docs never drift apart.
import diagram from "../../docs/images/launch-workspace-flow.svg";

export const Route = createFileRoute("/architecture")({
  head: () => pageHead("Technical Architecture", "How DocuMind AI works end to end: from launching the workspace to a cited answer, and the AWS services behind it."),
  component: Architecture,
});

function Architecture() {
  return (
    <PageFrame index="04" eyebrow="Technical Architecture">
      <div className="flex h-full flex-col gap-[1.6vh] phone:h-auto phone:gap-4">
        <div className="flex shrink-0 items-end justify-between gap-4">
          <h1 className="font-display text-[clamp(1.2rem,3.6vh,2.25rem)] font-extralight leading-tight tracking-tight">
            From click to <span className="text-gradient font-light">cited answer.</span>
          </h1>
          <a href={diagram} target="_blank" rel="noreferrer" className="phone:py-2.5 group inline-flex shrink-0 items-center gap-1.5 text-xs text-primary">
            Open full size <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </a>
        </div>
        {/* Fits the space on larger screens; on phones it keeps a readable width and pans sideways inside the frame. */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          tabIndex={0}
          role="region"
          aria-label="Architecture diagram"
          className="thin-scroll min-h-0 flex-1 overflow-x-auto overflow-y-hidden rounded-2xl phone:flex-none"
        >
          <img
            src={diagram}
            width={1280}
            height={670}
            alt="Technical architecture: click, sign-in check (Supabase), API (FastAPI), background jobs (Redis, Celery), store and search (Postgres, S3), then an AI answer (Gemini, OpenAI) streamed back with citations. The backend runs on AWS behind CloudFront and a load balancer, on ECS Fargate, and is deployed by GitHub Actions."
            className="h-full w-full object-contain max-md:w-auto max-md:min-w-[760px] phone:h-auto phone:w-[760px] phone:max-w-none"
          />
        </motion.div>
      </div>
    </PageFrame>
  );
}
