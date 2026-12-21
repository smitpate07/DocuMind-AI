"""The website's API Docs page (src/routes/docs.tsx) must list exactly the endpoints this API serves."""

import re
from pathlib import Path

from app.core.config import get_settings
from app.main import app

DOCS_PAGE = Path(__file__).resolve().parents[2] / "src" / "routes" / "docs.tsx"
ROOT_ENDPOINTS = {("GET", "/healthz"), ("GET", "/readyz"), ("GET", "/metrics")}  # not in the OpenAPI schema


def _normalize(endpoints: set[tuple[str, str]]) -> set[tuple[str, str]]:
    return {(method, re.sub(r"\{\w+\}", "{}", path)) for method, path in endpoints}


def _documented() -> set[tuple[str, str]]:
    source = DOCS_PAGE.read_text(encoding="utf-8")
    prefix = get_settings().api_prefix
    found = set()
    for group in re.finditer(r'name: "([^"]+)",.*?endpoints: \[(.*?)\n    \],', source, re.S):
        root = group.group(1) == "Health"
        for method, path in re.findall(r'method: "(\w+)", path: "([^"]+)"', group.group(2)):
            found.add((method, path if root else prefix + path))
    return found


def _served() -> set[tuple[str, str]]:
    schema = {(method.upper(), path) for path, ops in app.openapi()["paths"].items() for method in ops}
    root = {(m, p) for m, p in ROOT_ENDPOINTS if any(getattr(r, "path", None) == p for r in app.routes)}
    return schema | root


def test_docs_page_lists_every_served_endpoint_and_nothing_else():
    documented, served = _normalize(_documented()), _normalize(_served())
    assert len(documented) > 30  # the page was parsed
    assert documented - served == set(), "documented on the website but not served by the API"
    assert served - documented == set(), "served by the API but missing from the website's API Docs page"
