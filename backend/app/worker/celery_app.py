"""Celery application. Two queues so slow LLM jobs never starve ingestion; each scales independently on ECS."""

import logging

from celery import Celery
from celery.signals import setup_logging, worker_ready

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.tls import use_system_trust_store

QUEUE_INGEST = "ingest"
QUEUE_LLM = "llm"

use_system_trust_store()
settings = get_settings()
celery_app = Celery("documind", broker=settings.celery_broker_url, backend=settings.celery_result_backend,
                    include=["app.worker.tasks"])
celery_app.conf.update(
    task_default_queue=QUEUE_INGEST,
    task_routes={"documind.ingest_document": {"queue": QUEUE_INGEST},
                 "documind.run_analysis": {"queue": QUEUE_LLM},
                 "documind.run_compare": {"queue": QUEUE_LLM}},
    task_acks_late=True,  # a crashed worker's task is redelivered...
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,  # ...and long tasks don't hoard messages
    task_time_limit=1800,
    task_soft_time_limit=1700,
    # Must exceed the longest task, or Redis redelivers it while still running.
    broker_transport_options={"visibility_timeout": 3600},
    result_expires=3600,
    task_serializer="json",
    accept_content=["json"],
    broker_connection_retry_on_startup=True,
    worker_send_task_events=True,
    task_send_sent_event=True,
    task_always_eager=settings.celery_task_always_eager,
    task_eager_propagates=False,
)


@setup_logging.connect
def _logging(**_: object) -> None:
    configure_logging(settings.log_level)


@worker_ready.connect
def _announce_tracking(**_: object) -> None:
    from app.worker import tracking

    log = logging.getLogger("documind.worker")
    from app.core.config import active_profile

    log.info("settings profile: %s (env=%s, storage=%s, llm=%s)", active_profile(), settings.env,
             settings.storage_backend, settings.llm_provider)
    from app.worker.queue_metrics import start_publisher

    start_publisher()
    if tracking.enabled():
        log.info("processing trace ON: writing task attempts to Supabase table processing_runs")
    else:
        log.warning("processing trace OFF: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to record task "
                    "attempts in Supabase")
