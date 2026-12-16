import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from prometheus_fastapi_instrumentator import Instrumentator
from sqlalchemy import text

from app.api import ai_keys, analysis, chat, collections, documents, instructions, jobs, reviews, usage
from app.core.config import active_profile, get_settings
from app.core.logging import configure_logging
from app.core.redis import get_redis
from app.core.tls import use_system_trust_store
from app.db.models import EMBEDDING_DIM
from app.db.session import get_engine
from app.llm.keys import AIKeyRejected, AIKeyRequired
from app.llm.providers import ProviderError
from app.storage import get_storage

use_system_trust_store()
settings = get_settings()
configure_logging(settings.log_level)
log = logging.getLogger("documind.api")
log.info("settings profile: %s (env=%s, storage=%s, ai keys=%s)", active_profile(), settings.env,
         settings.storage_backend, settings.ai_keys_mode)
if settings.ai_keys_mode == "user" and not (settings.job_key_secret and len(settings.job_key_secret) >= 32):
    raise RuntimeError("AI_KEYS_MODE=user needs JOB_KEY_SECRET (32+ random characters) to protect keys in jobs")

if settings.embedding_dimensions != EMBEDDING_DIM:
    raise RuntimeError(f"EMBEDDING_DIMENSIONS={settings.embedding_dimensions} but the database column is "
                       f"vector({EMBEDDING_DIM}); add a migration before changing it")

app = FastAPI(title="DocuMind AI API", version="0.1.0",
              docs_url="/docs" if settings.env != "prod" else None, redoc_url=None)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins,
                   allow_origin_regex=settings.cors_origin_regex, allow_credentials=False,
                   allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
                   allow_headers=["Authorization", "Content-Type", "X-Request-ID",
                                  "X-AI-Provider", "X-AI-Key", "X-HF-Token"],
                   expose_headers=["Content-Disposition", "X-Request-ID", "Retry-After"], max_age=600)


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Robots-Tag"] = "noindex, nofollow"  # keep the API out of search engines
    if request.url.path not in ("/healthz", "/readyz", "/metrics"):
        log.info("request", extra={"request_id": request_id, "path": request.url.path,
                                   "status": response.status_code,
                                   "duration_ms": round((time.perf_counter() - start) * 1000, 1)})
    return response


@app.exception_handler(AIKeyRequired)
async def ai_key_required(_: Request, exc: AIKeyRequired):
    return JSONResponse({"detail": str(exc), "code": "ai_key_required"}, status_code=428)


@app.exception_handler(AIKeyRejected)
async def ai_key_rejected(_: Request, exc: AIKeyRejected):
    return JSONResponse({"detail": str(exc), "code": "ai_key_rejected"}, status_code=400)


@app.exception_handler(ProviderError)
async def provider_error(_: Request, exc: ProviderError):
    return JSONResponse({"detail": str(exc)}, status_code=503)


@app.get("/robots.txt", include_in_schema=False)
def robots():
    return PlainTextResponse("User-agent: *\nDisallow: /\n")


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


for router in (documents.router, collections.router, chat.router, jobs.router, analysis.router,
               reviews.router, instructions.router, usage.router, ai_keys.router):
    app.include_router(router, prefix=settings.api_prefix)

Instrumentator(excluded_handlers=["/healthz", "/readyz", "/metrics"]).instrument(app).expose(
    app, include_in_schema=False)
