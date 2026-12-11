import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from prometheus_fastapi_instrumentator import Instrumentator
from sqlalchemy import text

from app.api import chat, collections, documents, workflows
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.redis import get_redis
from app.core.tls import use_system_trust_store
from app.db.models import EMBEDDING_DIM
from app.db.session import get_engine
from app.llm.providers import ProviderError
from app.storage import get_storage

use_system_trust_store()
settings = get_settings()
configure_logging(settings.log_level)
log = logging.getLogger("documind.api")

if settings.embedding_dimensions != EMBEDDING_DIM:
    raise RuntimeError(f"EMBEDDING_DIMENSIONS={settings.embedding_dimensions} but the database column is "
                       f"vector({EMBEDDING_DIM}); add a migration before changing it")

app = FastAPI(title="DocuMind AI API", version="0.1.0",
              docs_url="/docs" if settings.env != "prod" else None, redoc_url=None)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins,
                   allow_origin_regex=settings.cors_origin_regex, allow_credentials=False,
                   allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
                   allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
                   expose_headers=["Content-Disposition", "X-Request-ID", "Retry-After"], max_age=600)


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    if request.url.path not in ("/healthz", "/readyz", "/metrics"):
        log.info("request", extra={"request_id": request_id, "path": request.url.path,
                                   "status": response.status_code,
                                   "duration_ms": round((time.perf_counter() - start) * 1000, 1)})
    return response


@app.exception_handler(ProviderError)
async def provider_error(_: Request, exc: ProviderError):
    return JSONResponse({"detail": str(exc)}, status_code=503)


@app.get("/healthz", include_in_schema=False)
def healthz():
    """Liveness: the process is up. Never checks dependencies (that would cascade restarts)."""
    return {"status": "ok"}


@app.get("/readyz", include_in_schema=False)
def readyz():
    """Readiness: dependencies reachable, so the load balancer may send traffic."""
    def db_check() -> None:
        with get_engine().connect() as conn:
            conn.execute(text("SELECT 1"))

    checks = {}
    for name, check in (("database", db_check),
                        ("redis", lambda: get_redis().ping()),
                        ("storage", lambda: get_storage().ping())):
        try:
            check()
            checks[name] = "ok"
        except Exception as exc:  # noqa: BLE001
            checks[name] = f"error: {exc.__class__.__name__}"
    ok = all(v == "ok" for v in checks.values())
    return JSONResponse({"status": "ok" if ok else "degraded", "checks": checks}, status_code=200 if ok else 503)


for router in (documents.router, collections.router, chat.router, workflows.router):
    app.include_router(router, prefix=settings.api_prefix)

Instrumentator(excluded_handlers=["/healthz", "/readyz", "/metrics"]).instrument(app).expose(
    app, include_in_schema=False)
