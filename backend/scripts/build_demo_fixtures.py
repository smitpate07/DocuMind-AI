"""Build the public demo's precomputed AI results from the sample documents, using the real prompts and parser.

The /demo page (src/lib/demo/) answers from src/lib/demo/fixtures.json and serves reports from
public/demo/reports/. This script regenerates both, so the demo shows genuine model output:

  * analyses       ANALYSIS_SYSTEM on each sample document
  * comparisons    COMPARE_SYSTEM on each document set listed in the fixtures
  * chat answers   CHAT_SYSTEM on each prepared question, with that question's documents as SOURCES
  * reports        PDF and DOCX for every analysis and comparison (same renderer as the API)

The questions, keywords, collections and comparison sets in fixtures.json are kept: edit them there, then rerun.
Retrieval is skipped on purpose: the samples are small, so every chunk of the relevant documents is a source.

Usage (from backend/, with the backend virtualenv active):

    # Full rebuild: a few model calls on YOUR key, once. The key is read from the environment, never from argv.
    DEMO_AI_KEY=... python scripts/build_demo_fixtures.py --provider gemini      # or openai | groq
    #   groq also needs DEMO_HF_TOKEN=... (not used here, but required to build the key set)

    # Reports only: re-render PDF/DOCX from the current fixtures. No AI key, no model calls.
    python scripts/build_demo_fixtures.py --reports-only
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

BACKEND = Path(__file__).resolve().parents[1]
REPO = BACKEND.parent
sys.path.insert(0, str(BACKEND))

from app.core.config import get_settings  # noqa: E402
from app.llm import prompts  # noqa: E402
from app.rag.chunking import chunk_pages  # noqa: E402
from app.rag.parsing import Page, parse  # noqa: E402

FIXTURES = REPO / "src" / "lib" / "demo" / "fixtures.json"
PUBLIC = REPO / "public"
REPORTS = PUBLIC / "demo" / "reports"
_CITE = re.compile(r"\[S(\d+)\]")
_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)


def report_name(kind: str, document_ids: list[str]) -> str:
    """Must match reportName() in src/lib/demo/demo-client.ts."""
    return f"{kind}-{'--'.join(sorted(document_ids))}"


def parse_json(raw: str) -> dict:
    text = _FENCE.sub("", raw.strip()).strip()
    start, end = text.find("{"), text.rfind("}")
    data = json.loads(text[start:end + 1])
    if not isinstance(data, dict):
        raise ValueError("model output is not a JSON object")
    return data


def complete_json(model, system: str, content: str) -> dict:
    last: Exception | None = None
    for _ in range(2):
        try:
            return parse_json(model.complete(system, [{"role": "user", "content": content}], json_mode=True))
        except ValueError as exc:
            last = exc
    raise RuntimeError("The model returned unreadable JSON twice") from last


def pages_text(pages: list[Page]) -> str:
    return "\n\n".join(f"[Page {p.number}]\n{p.text}" for p in pages)


def load_documents(fixtures: dict) -> dict[str, dict]:
    """Parse each sample exactly like an upload, so page numbers match what the real app would cite."""
    s = get_settings()
    out = {}
    for doc in fixtures["documents"]:
        data = (PUBLIC / doc["sample_path"].lstrip("/")).read_bytes()
        pages = parse(doc["filename"].rsplit(".", 1)[1], data)
        chunks = chunk_pages(pages, s.chunk_size, s.chunk_overlap)
        doc.update(size_bytes=len(data), page_count=len(pages), chunk_count=len(chunks))
        out[doc["id"]] = {"meta": doc, "pages": pages, "chunks": chunks}
    return out


def build_chat(model, entry: dict, docs: dict[str, dict]) -> None:
    """Answer one prepared question; keep only citations the answer uses, renumbered S1..Sn in order of use."""
    sources = [(doc_id, c) for doc_id in entry["document_ids"] for c in docs[doc_id]["chunks"]]
    blocks = [f"[S{i}] {docs[d]['meta']['filename']}, page {c.page}\n{c.content}"
              for i, (d, c) in enumerate(sources, start=1)]
    prompt = "SOURCES:\n\n" + "\n\n".join(blocks) + f"\n\nQUESTION: {entry['question']}"
    raw = model.complete(prompts.CHAT_SYSTEM, [{"role": "user", "content": prompt}])

    order: list[int] = []

    def renumber(match: re.Match) -> str:
        n = int(match.group(1))
        if not 1 <= n <= len(sources):
            return ""  # the model cited a source that doesn't exist: drop it, as the API does
        if n not in order:
            order.append(n)
        return f"[S{order.index(n) + 1}]"

    entry["answer"] = _CITE.sub(renumber, raw).strip()
    entry["citations"] = [{"document_id": sources[n - 1][0], "page": sources[n - 1][1].page,
                           "snippet": sources[n - 1][1].content[:300]} for n in order]


def build_all(fixtures: dict, provider: str) -> None:
    from app.llm.keys import parse as parse_keys
    from app.llm.providers import chat_model_for

    api_key = os.environ.get("DEMO_AI_KEY")
    if not api_key:
        sys.exit("Set DEMO_AI_KEY in the environment (it is never accepted as an argument).")
    model = chat_model_for(parse_keys(provider, api_key, os.environ.get("DEMO_HF_TOKEN")))
    docs = load_documents(fixtures)

    for doc_id, doc in docs.items():
        print(f"analysis    {doc['meta']['filename']}")
        content = complete_json(model, prompts.ANALYSIS_SYSTEM,
                                f"DOCUMENT: {doc['meta']['filename']}\n\n{pages_text(doc['pages'])}")
        content["source_documents"] = [{"label": "D1", "id": doc_id, "filename": doc["meta"]["filename"]}]
        fixtures["analyses"][doc_id] = content

    for comparison in fixtures["comparisons"]:
        ids = comparison["document_ids"]
        print(f"comparison  {' + '.join(docs[i]['meta']['filename'] for i in ids)}")
        sections = [f"=== D{n}: {docs[i]['meta']['filename']} ===\n{pages_text(docs[i]['pages'])}"
                    for n, i in enumerate(ids, start=1)]
        content = complete_json(model, prompts.COMPARE_SYSTEM, "\n\n".join(sections))
        content["source_documents"] = [{"label": f"D{n}", "id": i, "filename": docs[i]["meta"]["filename"]}
                                       for n, i in enumerate(ids, start=1)]
        comparison["content"] = content

    for entry in fixtures["chats"]:
        print(f"chat        {entry['question']}")
        build_chat(model, entry, docs)

    fixtures["model"] = f"{model.name} · precomputed sample output"


def build_reports(fixtures: dict) -> None:
    from app.services.reports import to_docx, to_pdf

    REPORTS.mkdir(parents=True, exist_ok=True)
    items = [("analysis", [doc_id], content) for doc_id, content in fixtures["analyses"].items()]
    items += [("compare", c["document_ids"], c["content"]) for c in fixtures["comparisons"]]
    for kind, ids, content in items:
        review = SimpleNamespace(title=str(content.get("title") or kind.title()), kind=kind, content=content,
                                 status="approved", model=fixtures["model"], reviewer_notes=None,
                                 updated_at=datetime.now(UTC))
        name = report_name(kind, ids)
        (REPORTS / f"{name}.pdf").write_bytes(to_pdf(review))
        (REPORTS / f"{name}.docx").write_bytes(to_docx(review))
        print(f"report      {name}.pdf / .docx")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--provider", choices=["gemini", "openai", "groq"], help="rebuild everything with this provider")
    group.add_argument("--reports-only", action="store_true", help="only re-render reports from current fixtures")
    args = parser.parse_args()

    fixtures = json.loads(FIXTURES.read_text(encoding="utf-8"))
    if args.provider:
        build_all(fixtures, args.provider)
        FIXTURES.write_text(json.dumps(fixtures, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        print(f"wrote       {FIXTURES.relative_to(REPO)}")
    build_reports(fixtures)


if __name__ == "__main__":
    main()
