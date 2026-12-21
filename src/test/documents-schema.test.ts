import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const documentsMigration = readFileSync(
  resolve(process.cwd(), "drizzle/migrations/0002_create_documents.sql"),
  "utf8",
);

describe("Documents table rules", () => {
  it("accepts only the workspace's PDF, DOCX, and TXT formats", () => {
    expect(documentsMigration).toContain("CHECK (file_type IN ('pdf', 'docx', 'txt'))");
  });

  it("limits signed-in users to documents they own", () => {
    expect(documentsMigration).toContain("ON public.documents FOR ALL TO authenticated");
    expect(documentsMigration).toContain("USING (user_id = (select auth.uid()))");
    expect(documentsMigration).toContain("WITH CHECK (user_id = (select auth.uid()))");
  });
});
