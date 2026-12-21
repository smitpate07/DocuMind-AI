"""Publish Celery queue lengths to CloudWatch so ECS can scale workers on backlog, not CPU.

Enabled only when QUEUE_METRICS_ENABLED=true (set in the ECS task definitions). Each worker publishes the
same values every QUEUE_METRICS_INTERVAL_SECONDS; the scaling policy reads the Maximum statistic, so several
workers publishing at once is harmless. Best-effort: a failure is logged and retried on the next tick.
"""

import logging
import threading

from app.core.config import get_settings
from app.core.redis import get_redis

log = logging.getLogger(__name__)
NAMESPACE = "DocuMind/Queues"


def queue_lengths(queues: tuple[str, ...]) -> dict[str, int]:
    redis = get_redis()
    return {q: int(redis.llen(q)) for q in queues}


def publish_once(cloudwatch, queues: tuple[str, ...], environment: str) -> dict[str, int]:
    lengths = queue_lengths(queues)
    cloudwatch.put_metric_data(Namespace=NAMESPACE, MetricData=[
        {"MetricName": "QueueLength", "Unit": "Count", "Value": float(n),
         "Dimensions": [{"Name": "Environment", "Value": environment}, {"Name": "Queue", "Value": q}]}
        for q, n in lengths.items()
    ])
    return lengths


def start_publisher(queues: tuple[str, ...] = ("ingest", "llm")) -> threading.Thread | None:
    s = get_settings()
    if not s.queue_metrics_enabled:
        return None
    import boto3

    cloudwatch = boto3.client("cloudwatch", region_name=s.storage_region)
    stop = threading.Event()

    def loop() -> None:
        while not stop.wait(s.queue_metrics_interval_seconds):
            try:
                publish_once(cloudwatch, queues, s.metrics_environment or s.env)
            except Exception:
                log.warning("queue metric publish failed", exc_info=True)

    thread = threading.Thread(target=loop, name="queue-metrics", daemon=True)
    thread.start()
    log.info("publishing queue lengths to CloudWatch every %ss", s.queue_metrics_interval_seconds)
    return thread
