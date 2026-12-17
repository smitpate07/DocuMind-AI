import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/components/site/meta";
import { WorkspaceView } from "@/components/workspace/WorkspaceView";

export const Route = createFileRoute("/_authenticated/workspace")({
  head: () => pageHead("Workspace", "Upload documents, explore your files and ask questions in the DocuMind AI Document Intelligence Workspace."),
  component: WorkspaceView,
});
